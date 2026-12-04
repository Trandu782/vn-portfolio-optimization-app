"""Minimal AWS SigV4 client for Cloudflare R2 (zero ``boto3`` dependency).

Only implements the S3-compatible operations needed for snapshot distribution:
conditional JSON reads (``If-None-Match`` / ``304 Not Modified``), streaming
object downloads, file/JSON uploads, prefix listing, and object deletion.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import xml.etree.ElementTree as ET
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, quote, urlsplit

import httpx

_EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()
_UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD"


class R2Error(RuntimeError):
    """Raised on Cloudflare R2 HTTP or protocol failures."""


class R2NotFoundError(R2Error):
    """Raised when the requested R2 object key does not exist (HTTP 404)."""


@dataclass(frozen=True)
class R2Object:
    """Metadata for one object returned by ``ListObjectsV2``."""

    key: str
    size: int
    etag: str | None = None
    last_modified: str | None = None


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _signing_key(
    secret_access_key: str, date_stamp: str, region: str, service: str
) -> bytes:
    k_date = _hmac_sha256(f"AWS4{secret_access_key}".encode(), date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, service)
    return _hmac_sha256(k_service, "aws4_request")


def _canonical_query(raw_query: str) -> str:
    if not raw_query:
        return ""
    pairs = parse_qsl(raw_query, keep_blank_values=True)
    encoded = sorted(
        (quote(key, safe="~"), quote(value, safe="~")) for key, value in pairs
    )
    return "&".join(f"{key}={value}" for key, value in encoded)


def sign_s3_request(
    *,
    method: str,
    url: str,
    access_key_id: str,
    secret_access_key: str,
    headers: Mapping[str, str] | None = None,
    payload_hash: str = _UNSIGNED_PAYLOAD,
    region: str = "auto",
    service: str = "s3",
    now: datetime | None = None,
) -> dict[str, str]:
    """Return request headers signed with AWS Signature Version 4."""
    ts = (now or datetime.now(UTC)).astimezone(UTC)
    amz_date = ts.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = ts.strftime("%Y%m%d")

    parsed = urlsplit(url)
    host = parsed.netloc
    canonical_uri = quote(parsed.path or "/", safe="/~")
    canonical_qs = _canonical_query(parsed.query)

    merged: dict[str, str] = {}
    if headers:
        for name, value in headers.items():
            lowered = name.strip().lower()
            if lowered and value is not None:
                merged[lowered] = " ".join(str(value).strip().split())
    merged["host"] = host
    merged["x-amz-date"] = amz_date
    merged["x-amz-content-sha256"] = payload_hash

    sorted_names = sorted(merged)
    canonical_headers = "".join(f"{name}:{merged[name]}\n" for name in sorted_names)
    signed_headers = ";".join(sorted_names)

    canonical_request = "\n".join(
        [
            method.upper(),
            canonical_uri,
            canonical_qs,
            canonical_headers,
            signed_headers,
            payload_hash,
        ]
    )
    credential_scope = f"{date_stamp}/{region}/{service}/aws4_request"
    string_to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            amz_date,
            credential_scope,
            hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
        ]
    )
    key = _signing_key(secret_access_key, date_stamp, region, service)
    signature = hmac.new(key, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    result = dict(merged)
    result["Authorization"] = (
        f"AWS4-HMAC-SHA256 Credential={access_key_id}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )
    return result


class R2Client:
    """S3-compatible HTTP client for a single Cloudflare R2 bucket."""

    def __init__(
        self,
        *,
        endpoint_url: str,
        bucket: str,
        access_key_id: str,
        secret_access_key: str,
        region: str = "auto",
        timeout_seconds: float = 30.0,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._endpoint = endpoint_url.strip().rstrip("/")
        self._bucket = bucket.strip().strip("/")
        self._access_key_id = access_key_id.strip()
        self._secret_access_key = secret_access_key.strip()
        self._region = region
        self._owns_client = http_client is None
        self._client = http_client or httpx.Client(
            timeout=httpx.Timeout(timeout_seconds, connect=10.0),
            follow_redirects=False,
        )

    def __enter__(self) -> R2Client:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def close(self) -> None:
        """Close the underlying ``httpx.Client`` if owned by this instance."""
        if self._owns_client:
            self._client.close()

    def _object_url(self, key: str) -> str:
        clean_key = key.lstrip("/")
        encoded_key = quote(clean_key, safe="/~-._")
        return f"{self._endpoint}/{self._bucket}/{encoded_key}"

    def _bucket_url(self) -> str:
        return f"{self._endpoint}/{self._bucket}"

    def _sign(
        self,
        method: str,
        url: str,
        *,
        headers: Mapping[str, str] | None = None,
        payload_hash: str = _UNSIGNED_PAYLOAD,
    ) -> dict[str, str]:
        return sign_s3_request(
            method=method,
            url=url,
            access_key_id=self._access_key_id,
            secret_access_key=self._secret_access_key,
            headers=headers,
            payload_hash=payload_hash,
            region=self._region,
        )

    def get_json(
        self, key: str, *, etag: str | None = None
    ) -> tuple[dict[str, Any] | None, str | None]:
        """Fetch a JSON object, returning ``(None, etag)`` on ``304 Not Modified``."""
        url = self._object_url(key)
        extra = {"If-None-Match": etag} if etag else None
        headers = self._sign("GET", url, headers=extra, payload_hash=_EMPTY_SHA256)
        response = self._client.get(url, headers=headers)
        if response.status_code == 304:
            return None, etag
        if response.status_code == 404:
            raise R2NotFoundError(f"R2 object not found: {key}")
        if response.status_code >= 400:
            raise R2Error(f"R2 GET {key} failed with HTTP {response.status_code}")
        payload = response.json()
        if not isinstance(payload, dict):
            raise R2Error(f"R2 JSON object {key} must be a JSON object")
        return payload, response.headers.get("etag")

    @contextmanager
    def stream_download(self, key: str) -> Iterator[httpx.Response]:
        """Yield a streaming HTTP response for ``key``."""
        url = self._object_url(key)
        headers = self._sign("GET", url, payload_hash=_EMPTY_SHA256)
        with self._client.stream("GET", url, headers=headers) as response:
            if response.status_code == 404:
                raise R2NotFoundError(f"R2 object not found: {key}")
            if response.status_code >= 400:
                raise R2Error(f"R2 GET {key} failed with HTTP {response.status_code}")
            yield response

    def put_file(
        self,
        key: str,
        path: Path,
        *,
        content_type: str = "application/octet-stream",
    ) -> str | None:
        """Stream-upload ``path`` to ``key`` and return the ETag."""
        url = self._object_url(key)
        size = path.stat().st_size
        headers = self._sign(
            "PUT",
            url,
            headers={
                "Content-Type": content_type,
                "Content-Length": str(size),
            },
            payload_hash=_UNSIGNED_PAYLOAD,
        )
        with path.open("rb") as handle:
            response = self._client.put(url, headers=headers, content=handle)
        if response.status_code >= 400:
            raise R2Error(f"R2 PUT {key} failed with HTTP {response.status_code}")
        etag = response.headers.get("etag")
        return str(etag) if etag is not None else None

    def put_json(self, key: str, payload: Mapping[str, Any]) -> str | None:
        """Upload a JSON object to ``key`` and return the ETag."""
        body = json.dumps(payload, indent=2, sort_keys=True).encode("utf-8")
        digest = hashlib.sha256(body).hexdigest()
        url = self._object_url(key)
        headers = self._sign(
            "PUT",
            url,
            headers={
                "Content-Type": "application/json",
                "Content-Length": str(len(body)),
            },
            payload_hash=digest,
        )
        response = self._client.put(url, headers=headers, content=body)
        if response.status_code >= 400:
            raise R2Error(f"R2 PUT {key} failed with HTTP {response.status_code}")
        etag = response.headers.get("etag")
        return str(etag) if etag is not None else None

    def list_objects(self, prefix: str = "") -> list[R2Object]:
        """List all objects under ``prefix`` using S3 ListObjectsV2 pagination."""
        results: list[R2Object] = []
        token: str | None = None
        base = self._bucket_url()
        while True:
            params: list[tuple[str, str]] = [("list-type", "2")]
            if prefix:
                params.append(("prefix", prefix))
            if token:
                params.append(("continuation-token", token))
            query = "&".join(
                f"{quote(k, safe='~')}={quote(v, safe='~')}" for k, v in params
            )
            url = f"{base}?{query}"
            headers = self._sign("GET", url, payload_hash=_EMPTY_SHA256)
            response = self._client.get(url, headers=headers)
            if response.status_code >= 400:
                raise R2Error(f"R2 ListObjectsV2 failed with HTTP {response.status_code}")
            root = ET.fromstring(response.text)
            ns = ""
            if root.tag.startswith("{"):
                ns = root.tag.split("}", 1)[0] + "}"
            for elem in root.findall(f"{ns}Contents"):
                key_text = elem.findtext(f"{ns}Key") or ""
                size_text = elem.findtext(f"{ns}Size") or "0"
                etag_text = elem.findtext(f"{ns}ETag")
                last_mod = elem.findtext(f"{ns}LastModified")
                if key_text:
                    results.append(
                        R2Object(
                            key=key_text,
                            size=int(size_text),
                            etag=etag_text,
                            last_modified=last_mod,
                        )
                    )
            is_truncated = (root.findtext(f"{ns}IsTruncated") or "").lower() == "true"
            token = root.findtext(f"{ns}NextContinuationToken") if is_truncated else None
            if not token:
                break
        return results

    def delete_object(self, key: str) -> None:
        """Delete ``key`` from the bucket."""
        url = self._object_url(key)
        headers = self._sign("DELETE", url, payload_hash=_EMPTY_SHA256)
        response = self._client.delete(url, headers=headers)
        if response.status_code >= 400 and response.status_code != 404:
            raise R2Error(f"R2 DELETE {key} failed with HTTP {response.status_code}")


__all__ = ["R2Client", "R2Error", "R2NotFoundError", "R2Object", "sign_s3_request"]
