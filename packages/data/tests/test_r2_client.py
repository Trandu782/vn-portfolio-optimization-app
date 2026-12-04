"""Unit tests for the minimal SigV4 Cloudflare R2 HTTP client."""

from __future__ import annotations

import hashlib
import hmac
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest

from data.db.r2_client import R2Client, R2Error, R2NotFoundError, sign_s3_request


def test_sign_s3_request_produces_expected_aws_sigv4_signature() -> None:
    """Verify SigV4 canonical request and signature derivation against manual computation."""
    now = datetime(2026, 12, 4, 13, 0, 0, tzinfo=UTC)
    headers = sign_s3_request(
        method="GET",
        url="https://acct123.r2.cloudflarestorage.com/vnopt-db/manifest.json?list-type=2&prefix=snapshots%2F",
        access_key_id="AKIDEXAMPLE",
        secret_access_key="SECRETEXAMPLE",
        headers={"If-None-Match": '"etag-1"'},
        payload_hash="UNSIGNED-PAYLOAD",
        region="auto",
        service="s3",
        now=now,
    )

    assert headers["x-amz-date"] == "20261204T130000Z"
    assert headers["x-amz-content-sha256"] == "UNSIGNED-PAYLOAD"
    assert headers["host"] == "acct123.r2.cloudflarestorage.com"
    assert headers["if-none-match"] == '"etag-1"'

    # Independently verify canonical request + HMAC signature
    canonical_headers = (
        "host:acct123.r2.cloudflarestorage.com\n"
        'if-none-match:"etag-1"\n'
        "x-amz-content-sha256:UNSIGNED-PAYLOAD\n"
        "x-amz-date:20261204T130000Z\n"
    )
    signed_headers = "host;if-none-match;x-amz-content-sha256;x-amz-date"
    canonical_request = (
        "GET\n"
        "/vnopt-db/manifest.json\n"
        "list-type=2&prefix=snapshots%2F\n"
        f"{canonical_headers}\n"
        f"{signed_headers}\n"
        "UNSIGNED-PAYLOAD"
    )
    scope = "20261204/auto/s3/aws4_request"
    string_to_sign = (
        "AWS4-HMAC-SHA256\n"
        "20261204T130000Z\n"
        f"{scope}\n"
        f"{hashlib.sha256(canonical_request.encode('utf-8')).hexdigest()}"
    )
    k_date = hmac.new(b"AWS4SECRETEXAMPLE", b"20261204", hashlib.sha256).digest()
    k_region = hmac.new(k_date, b"auto", hashlib.sha256).digest()
    k_service = hmac.new(k_region, b"s3", hashlib.sha256).digest()
    k_signing = hmac.new(k_service, b"aws4_request", hashlib.sha256).digest()
    expected_sig = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    assert headers["Authorization"] == (
        f"AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/{scope}, "
        f"SignedHeaders={signed_headers}, Signature={expected_sig}"
    )


def test_r2_client_get_json_handles_200_304_and_404() -> None:
    seen_headers: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append(dict(request.headers))
        if request.url.path == "/my-bucket/missing.json":
            return httpx.Response(404, text="NoSuchKey")
        if request.headers.get("if-none-match") == '"v1"':
            return httpx.Response(304, headers={"ETag": '"v1"'})
        return httpx.Response(
            200,
            json={"version": "v1", "key": "snapshots/v1.db.zst"},
            headers={"ETag": '"v1"'},
        )

    transport = httpx.MockTransport(handler)
    with httpx.Client(transport=transport) as http_client:
        client = R2Client(
            endpoint_url="https://acct.r2.cloudflarestorage.com",
            bucket="my-bucket",
            access_key_id="ak",
            secret_access_key="sk",
            http_client=http_client,
        )
        payload, etag = client.get_json("manifest.json")
        assert payload == {"version": "v1", "key": "snapshots/v1.db.zst"}
        assert etag == '"v1"'

        payload_304, etag_304 = client.get_json("manifest.json", etag='"v1"')
        assert payload_304 is None
        assert etag_304 == '"v1"'
        assert seen_headers[1]["if-none-match"] == '"v1"'

        with pytest.raises(R2NotFoundError):
            client.get_json("missing.json")


def test_r2_client_stream_download_put_list_and_delete(tmp_path: Path) -> None:
    store: dict[str, bytes] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if request.method == "PUT":
            key = path.removeprefix("/my-bucket/")
            store[key] = request.read()
            return httpx.Response(200, headers={"ETag": '"uploaded"'})
        if request.method == "GET" and request.url.params.get("list-type") == "2":
            prefix = request.url.params.get("prefix", "")
            items = "".join(
                f"<Contents><Key>{k}</Key><Size>{len(v)}</Size><ETag>\"e\"</ETag>"
                "<LastModified>2026-12-04T00:00:00Z</LastModified></Contents>"
                for k, v in sorted(store.items())
                if k.startswith(prefix)
            )
            xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
                f"<IsTruncated>false</IsTruncated>{items}</ListBucketResult>"
            )
            return httpx.Response(200, text=xml, headers={"Content-Type": "application/xml"})
        if request.method == "GET":
            key = path.removeprefix("/my-bucket/")
            if key not in store:
                return httpx.Response(404)
            return httpx.Response(200, content=store[key])
        if request.method == "DELETE":
            key = path.removeprefix("/my-bucket/")
            store.pop(key, None)
            return httpx.Response(204)
        return httpx.Response(500)

    sample_file = tmp_path / "snap.bin"
    sample_file.write_bytes(b"hello-r2-stream" * 100)

    transport = httpx.MockTransport(handler)
    with httpx.Client(transport=transport) as http_client:
        client = R2Client(
            endpoint_url="https://acct.r2.cloudflarestorage.com",
            bucket="my-bucket",
            access_key_id="ak",
            secret_access_key="sk",
            http_client=http_client,
        )
        etag = client.put_file("snapshots/s1.zst", sample_file, content_type="application/zstd")
        assert etag == '"uploaded"'

        client.put_json("manifest.json", {"version": "s1"})
        assert "manifest.json" in store

        objs = client.list_objects("snapshots/")
        assert [obj.key for obj in objs] == ["snapshots/s1.zst"]
        assert objs[0].size == len(sample_file.read_bytes())

        chunks: list[bytes] = []
        with client.stream_download("snapshots/s1.zst") as resp:
            for chunk in resp.iter_bytes(chunk_size=128):
                chunks.append(chunk)
        assert b"".join(chunks) == sample_file.read_bytes()

        client.delete_object("snapshots/s1.zst")
        assert client.list_objects("snapshots/") == []

        with pytest.raises(R2Error), client.stream_download("snapshots/missing.zst"):
            pass
