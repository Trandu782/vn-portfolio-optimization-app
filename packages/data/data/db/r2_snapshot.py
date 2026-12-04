"""Local ``/tmp`` SQLite snapshot lifecycle manager for Cloudflare R2.

Maintains strict 1.0x uncompressed peak ``/tmp`` disk usage during snapshot
refreshes (Vercel's 512 MB ``/tmp`` ceiling) by disposing the previous read-only
SQLAlchemy engine and unlinking the old ``.db`` file before stream-decompressing
the new snapshot directly to disk with on-the-fly SHA-256 verification.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import threading
import time
import zlib
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

import zstandard as zstd
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from data.db.base import create_engine_for, create_session_factory
from data.db.r2_client import R2Client

logger = logging.getLogger(__name__)

_SQLITE_HEADER = b"SQLite format 3\x00"
_SAFE_VERSION_RE = re.compile(r"[^A-Za-z0-9._-]+")


class SnapshotError(RuntimeError):
    """Raised when a snapshot manifest or downloaded SQLite file is invalid."""


@dataclass(frozen=True)
class SnapshotManifest:
    """Parsed ``manifest.json`` describing the active SQLite snapshot in R2."""

    version: str
    key: str
    sha256: str
    compression: str = "zstd"
    data_as_of: date | None = None
    uncompressed_bytes: int = 0
    compressed_bytes: int = 0
    created_at: str = ""

    @classmethod
    def from_dict(cls, raw: Mapping[str, Any]) -> SnapshotManifest:
        """Build a validated :class:`SnapshotManifest` from a decoded JSON dict."""
        version = str(raw.get("version", "")).strip()
        key = str(raw.get("key", "")).strip()
        sha256 = str(raw.get("sha256", "")).strip().lower()
        if not version or not key or not sha256:
            raise SnapshotError(
                "Invalid R2 snapshot manifest: 'version', 'key', and 'sha256' are required"
            )
        raw_comp = str(raw.get("compression", "")).strip().lower()
        if not raw_comp:
            if key.endswith(".zst"):
                raw_comp = "zstd"
            elif key.endswith(".gz"):
                raw_comp = "gzip"
            else:
                raw_comp = "none"
        if raw_comp not in {"zstd", "gzip", "none"}:
            raise SnapshotError(f"Unsupported snapshot compression {raw_comp!r}")
        raw_as_of = raw.get("data_as_of")
        parsed_as_of: date | None = None
        if isinstance(raw_as_of, date):
            parsed_as_of = raw_as_of
        elif isinstance(raw_as_of, str) and raw_as_of.strip():
            parsed_as_of = date.fromisoformat(raw_as_of.strip()[:10])
        return cls(
            version=version,
            key=key,
            sha256=sha256,
            compression=raw_comp,
            data_as_of=parsed_as_of,
            uncompressed_bytes=int(raw.get("uncompressed_bytes") or 0),
            compressed_bytes=int(raw.get("compressed_bytes") or 0),
            created_at=str(raw.get("created_at") or ""),
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialize the manifest to a JSON-compatible dictionary."""
        return {
            "version": self.version,
            "key": self.key,
            "sha256": self.sha256,
            "compression": self.compression,
            "data_as_of": self.data_as_of.isoformat() if self.data_as_of else None,
            "uncompressed_bytes": self.uncompressed_bytes,
            "compressed_bytes": self.compressed_bytes,
            "created_at": self.created_at,
        }


def _safe_version(version: str) -> str:
    cleaned = _SAFE_VERSION_RE.sub("_", version).strip("._-")
    return cleaned or "snapshot"


class _StreamDecompressor:
    """Incremental zstd / gzip / raw stream decoder."""

    def __init__(self, compression: str) -> None:
        self._compression = compression
        self._zstd_obj: zstd.ZstdDecompressionObj | None = None
        self._gzip_obj: Any = None
        if compression == "zstd":
            self._zstd_obj = zstd.ZstdDecompressor().decompressobj()
        elif compression == "gzip":
            self._gzip_obj = zlib.decompressobj(16 + zlib.MAX_WBITS)
        elif compression != "none":
            raise SnapshotError(f"Unsupported compression {compression!r}")

    def decompress(self, chunk: bytes) -> bytes:
        if not chunk:
            return b""
        if self._zstd_obj is not None:
            return self._zstd_obj.decompress(chunk)
        if self._gzip_obj is not None:
            return bytes(self._gzip_obj.decompress(chunk))
        return chunk

    def flush(self) -> bytes:
        if self._zstd_obj is not None:
            return self._zstd_obj.flush()
        if self._gzip_obj is not None:
            return bytes(self._gzip_obj.flush())
        return b""


class R2SnapshotManager:
    """Thread-safe manager for polling, downloading, verifying and swapping R2 snapshots."""

    def __init__(
        self,
        *,
        client: R2Client,
        cache_dir: Path | str = "/tmp/vnopt-r2",
        manifest_key: str = "manifest.json",
        ttl_seconds: int = 300,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._client = client
        self._cache_dir = Path(cache_dir)
        self._manifest_key = manifest_key
        self._ttl_seconds = max(0, int(ttl_seconds))
        self._clock = clock
        self._lock = threading.RLock()

        self._engine: Engine | None = None
        self._session_factory: sessionmaker[Session] | None = None
        self._manifest: SnapshotManifest | None = None
        self._local_db_path: Path | None = None
        self._last_checked: float | None = None
        self._manifest_etag: str | None = None
        self._on_swap: list[Callable[[], None]] = []

    @property
    def current_manifest(self) -> SnapshotManifest | None:
        """Return the currently active manifest metadata, if loaded."""
        return self._manifest

    @property
    def current_version(self) -> str | None:
        """Return the active snapshot version string, or ``None`` before cold start."""
        return self._manifest.version if self._manifest is not None else None

    @property
    def current_data_as_of(self) -> date | None:
        """Return the active snapshot's ``data_as_of`` date, if known."""
        return self._manifest.data_as_of if self._manifest is not None else None

    def add_on_swap(self, callback: Callable[[], None]) -> None:
        """Register a zero-arg callback invoked whenever a new snapshot is activated."""
        with self._lock:
            self._on_swap.append(callback)

    def ensure_fresh(self) -> sessionmaker[Session]:
        """Return an active read-only ``sessionmaker``, refreshing if TTL expired."""
        factory = self._session_factory
        last_checked = self._last_checked
        if (
            factory is not None
            and last_checked is not None
            and self._ttl_seconds > 0
            and (self._clock() - last_checked) < self._ttl_seconds
        ):
            return factory

        with self._lock:
            now = self._clock()
            if (
                self._session_factory is not None
                and self._last_checked is not None
                and self._ttl_seconds > 0
                and (now - self._last_checked) < self._ttl_seconds
            ):
                return self._session_factory

            try:
                raw_manifest, new_etag = self._client.get_json(
                    self._manifest_key, etag=self._manifest_etag
                )
            except Exception as exc:
                if self._session_factory is not None and self._local_db_path is not None:
                    logger.warning(
                        "Failed to refresh R2 snapshot manifest (%s); continuing with local %s",
                        exc,
                        self._manifest.version if self._manifest else "snapshot",
                    )
                    self._last_checked = self._clock()
                    return self._session_factory
                raise

            if raw_manifest is None:
                # 304 Not Modified
                if self._session_factory is not None:
                    self._last_checked = self._clock()
                    self._manifest_etag = new_etag
                    return self._session_factory
                raise SnapshotError("R2 manifest returned 304 without a loaded snapshot")

            manifest = SnapshotManifest.from_dict(raw_manifest)
            if (
                self._session_factory is not None
                and self._manifest is not None
                and manifest.version == self._manifest.version
            ):
                self._manifest = manifest
                self._manifest_etag = new_etag
                self._last_checked = self._clock()
                return self._session_factory

            had_previous = self._manifest is not None
            self._swap_snapshot_locked(manifest, new_etag)
            callbacks = list(self._on_swap) if had_previous else []

        for cb in callbacks:
            try:
                cb()
            except Exception:
                logger.exception("Snapshot swap callback failed")
        assert self._session_factory is not None
        return self._session_factory

    def _cleanup_cache_dir_locked(self) -> None:
        self._cache_dir.mkdir(parents=True, exist_ok=True)
        for pattern in ("vnopt-*.db", "vnopt-*.db-*", "*.part"):
            for stale in self._cache_dir.glob(pattern):
                try:
                    stale.unlink(missing_ok=True)
                except OSError:
                    logger.warning("Could not unlink stale snapshot file %s", stale)

    def _swap_snapshot_locked(
        self, manifest: SnapshotManifest, new_etag: str | None
    ) -> None:
        # 1. Close & dispose old SQLite engine, then unlink old DB before downloading
        #    so peak /tmp consumption never exceeds 1.0x uncompressed DB size.
        if self._engine is not None:
            self._engine.dispose()
            self._engine = None
            self._session_factory = None
        if self._local_db_path is not None:
            self._local_db_path.unlink(missing_ok=True)
            self._local_db_path = None
        self._cleanup_cache_dir_locked()

        safe_ver = _safe_version(manifest.version)
        part_path = self._cache_dir / f"vnopt-{safe_ver}.db.part"
        target_path = self._cache_dir / f"vnopt-{safe_ver}.db"

        hasher = hashlib.sha256()
        decoder = _StreamDecompressor(manifest.compression)
        header = bytearray()

        try:
            with (
                self._client.stream_download(manifest.key) as response,
                part_path.open("wb") as out,
            ):
                    for chunk in response.iter_bytes(chunk_size=65536):
                        plain = decoder.decompress(chunk)
                        if plain:
                            if len(header) < len(_SQLITE_HEADER):
                                need = len(_SQLITE_HEADER) - len(header)
                                header.extend(plain[:need])
                            hasher.update(plain)
                            out.write(plain)
                    tail = decoder.flush()
                    if tail:
                        if len(header) < len(_SQLITE_HEADER):
                            need = len(_SQLITE_HEADER) - len(header)
                            header.extend(tail[:need])
                        hasher.update(tail)
                        out.write(tail)

            digest = hasher.hexdigest().lower()
            if digest != manifest.sha256.lower():
                raise SnapshotError(
                    f"Snapshot SHA-256 mismatch for {manifest.version}: "
                    f"expected {manifest.sha256}, got {digest}"
                )
            if bytes(header[: len(_SQLITE_HEADER)]) != _SQLITE_HEADER:
                raise SnapshotError(
                    f"Snapshot {manifest.version} is not a valid SQLite 3 database"
                )
            os.replace(part_path, target_path)
        except Exception:
            part_path.unlink(missing_ok=True)
            target_path.unlink(missing_ok=True)
            raise

        db_url = f"sqlite:///file:{target_path.as_posix()}?mode=ro&immutable=1&uri=true"
        engine = create_engine_for(db_url)
        factory = create_session_factory(engine)
        self._engine = engine
        self._session_factory = factory
        self._manifest = manifest
        self._manifest_etag = new_etag
        self._local_db_path = target_path
        self._last_checked = self._clock()

    def dispose(self) -> None:
        """Dispose the active SQLite engine and remove the local snapshot file."""
        with self._lock:
            if self._engine is not None:
                self._engine.dispose()
                self._engine = None
            self._session_factory = None
            if self._local_db_path is not None:
                self._local_db_path.unlink(missing_ok=True)
                self._local_db_path = None
            self._manifest = None
            self._last_checked = None
            self._manifest_etag = None


class ManagedSessionFactory:
    """Session-factory wrapper delegating to :class:`R2SnapshotManager`."""

    backend_id: str = "cloudflare_r2"

    def __init__(self, manager: R2SnapshotManager) -> None:
        self._manager = manager

    def __call__(self) -> Session:
        return self._manager.ensure_fresh()()

    @property
    def snapshot_version(self) -> str | None:
        """Return the active R2 snapshot version string (if loaded)."""
        return self._manager.current_version

    @property
    def data_as_of(self) -> date | None:
        """Return the active R2 snapshot's ``data_as_of`` date (if loaded)."""
        return self._manager.current_data_as_of

    @property
    def cache_key(self) -> tuple[str, str]:
        """Return a stable cache namespace key including the active snapshot version."""
        return (self.backend_id, self._manager.current_version or "")


__all__ = [
    "ManagedSessionFactory",
    "R2SnapshotManager",
    "SnapshotError",
    "SnapshotManifest",
]
