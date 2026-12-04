"""Unit tests for the Cloudflare R2 SQLite snapshot manager."""

from __future__ import annotations

import gzip
import hashlib
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path

import pytest
import zstandard as zstd
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from data.db.r2_snapshot import R2SnapshotManager, SnapshotError, SnapshotManifest


def _make_sqlite_bytes(value: str) -> bytes:
    """Create a real SQLite database file in bytes containing one row."""
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        db_path = Path(tmp) / "src.db"
        conn = sqlite3.connect(db_path)
        try:
            conn.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL)")
            conn.execute("INSERT INTO items (id, label) VALUES (1, ?)", (value,))
            conn.commit()
        finally:
            conn.close()
        return db_path.read_bytes()


def _compress_zstd(raw: bytes) -> bytes:
    return zstd.ZstdCompressor(level=3).compress(raw)


def _compress_gzip(raw: bytes) -> bytes:
    buf = BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb") as gz:
        gz.write(raw)
    return buf.getvalue()


class _FakeStreamResponse:
    def __init__(self, payload: bytes, chunk_size: int = 1024) -> None:
        self._payload = payload
        self._chunk_size = chunk_size

    def iter_bytes(self, chunk_size: int = 65536) -> Iterator[bytes]:
        step = min(self._chunk_size, chunk_size)
        for i in range(0, len(self._payload), step):
            yield self._payload[i : i + step]


class _FakeR2Client:
    def __init__(self) -> None:
        self.manifest: dict[str, object] | None = None
        self.manifest_etag: str = '"etag-1"'
        self.blobs: dict[str, bytes] = {}
        self.manifest_calls = 0
        self.download_calls = 0
        self.fail_manifest = False

    def get_json(self, key: str, *, etag: str | None = None):  # type: ignore[no-untyped-def]
        self.manifest_calls += 1
        if self.fail_manifest:
            raise RuntimeError("simulated R2 outage")
        assert key == "manifest.json"
        if etag is not None and etag == self.manifest_etag:
            return None, etag
        return self.manifest, self.manifest_etag

    @contextmanager
    def stream_download(self, key: str) -> Iterator[_FakeStreamResponse]:
        self.download_calls += 1
        if key not in self.blobs:
            raise RuntimeError(f"missing blob {key}")
        yield _FakeStreamResponse(self.blobs[key], chunk_size=512)


def test_cold_start_zstd_and_gzip_verify_sha256_and_read_only(tmp_path: Path) -> None:
    raw_v1 = _make_sqlite_bytes("from-zstd")
    sha_v1 = hashlib.sha256(raw_v1).hexdigest()
    comp_v1 = _compress_zstd(raw_v1)

    fake = _FakeR2Client()
    fake.manifest = {
        "version": "20261204T130000Z",
        "key": "snapshots/vnopt-20261204T130000Z.db.zst",
        "sha256": sha_v1,
        "compression": "zstd",
        "data_as_of": "2026-12-04",
        "uncompressed_bytes": len(raw_v1),
        "compressed_bytes": len(comp_v1),
        "created_at": "2026-12-04T13:00:00Z",
    }
    fake.blobs["snapshots/vnopt-20261204T130000Z.db.zst"] = comp_v1

    now = [100.0]
    cache_dir = tmp_path / "r2-cache"
    mgr = R2SnapshotManager(
        client=fake,  # type: ignore[arg-type]
        cache_dir=cache_dir,
        ttl_seconds=300,
        clock=lambda: now[0],
    )
    try:
        factory = mgr.ensure_fresh()
        with factory() as session:
            label = session.execute(text("SELECT label FROM items WHERE id = 1")).scalar()
            assert label == "from-zstd"
            with pytest.raises(OperationalError):
                session.execute(text("INSERT INTO items (id, label) VALUES (2, 'write')"))

        # TTL window skips manifest network call entirely
        now[0] = 200.0
        mgr.ensure_fresh()
        assert fake.manifest_calls == 1

        # After TTL expires, 304 Not Modified triggers zero downloads
        now[0] = 500.0
        mgr.ensure_fresh()
        assert fake.manifest_calls == 2
        assert fake.download_calls == 1
    finally:
        mgr.dispose()

    # Also verify gzip snapshot decompression works identically
    raw_gz = _make_sqlite_bytes("from-gzip")
    sha_gz = hashlib.sha256(raw_gz).hexdigest()
    comp_gz = _compress_gzip(raw_gz)
    fake_gz = _FakeR2Client()
    fake_gz.manifest = {
        "version": "v-gz",
        "key": "snapshots/vnopt-gz.db.gz",
        "sha256": sha_gz,
        "compression": "gzip",
        "data_as_of": "2026-12-04",
        "uncompressed_bytes": len(raw_gz),
        "compressed_bytes": len(comp_gz),
        "created_at": "2026-12-04T13:00:00Z",
    }
    fake_gz.blobs["snapshots/vnopt-gz.db.gz"] = comp_gz
    mgr_gz = R2SnapshotManager(
        client=fake_gz,  # type: ignore[arg-type]
        cache_dir=tmp_path / "r2-cache-gz",
        ttl_seconds=300,
    )
    try:
        with mgr_gz.ensure_fresh()() as session:
            label = session.execute(text("SELECT label FROM items WHERE id = 1")).scalar()
            assert label == "from-gzip"
    finally:
        mgr_gz.dispose()


def test_sha256_mismatch_rejects_snapshot_and_leaves_no_db(tmp_path: Path) -> None:
    raw = _make_sqlite_bytes("corrupt-check")
    comp = _compress_zstd(raw)
    fake = _FakeR2Client()
    fake.manifest = {
        "version": "v-bad",
        "key": "snapshots/bad.db.zst",
        "sha256": "0" * 64,
        "compression": "zstd",
        "data_as_of": "2026-12-04",
        "uncompressed_bytes": len(raw),
        "compressed_bytes": len(comp),
        "created_at": "2026-12-04T13:00:00Z",
    }
    fake.blobs["snapshots/bad.db.zst"] = comp

    cache_dir = tmp_path / "r2-bad"
    mgr = R2SnapshotManager(client=fake, cache_dir=cache_dir)  # type: ignore[arg-type]
    with pytest.raises(SnapshotError, match="SHA-256"):
        mgr.ensure_fresh()
    assert list(cache_dir.glob("*.db")) == []
    assert list(cache_dir.glob("*.part")) == []


def test_close_and_replace_unlinks_old_file_before_downloading_new(tmp_path: Path) -> None:
    raw_v1 = _make_sqlite_bytes("version-1")
    raw_v2 = _make_sqlite_bytes("version-2")
    comp_v1 = _compress_zstd(raw_v1)
    comp_v2 = _compress_zstd(raw_v2)

    cache_dir = tmp_path / "r2-swap"
    db_files_during_v2_download: list[list[str]] = []

    class _ObservingClient(_FakeR2Client):
        @contextmanager
        def stream_download(self, key: str) -> Iterator[_FakeStreamResponse]:
            if "v2" in key:
                db_files_during_v2_download.append([p.name for p in cache_dir.glob("*.db")])
            with super().stream_download(key) as resp:
                yield resp

    client = _ObservingClient()
    client.manifest = {
        "version": "v1",
        "key": "snapshots/v1.db.zst",
        "sha256": hashlib.sha256(raw_v1).hexdigest(),
        "compression": "zstd",
        "data_as_of": "2026-12-03",
        "uncompressed_bytes": len(raw_v1),
        "compressed_bytes": len(comp_v1),
        "created_at": "2026-12-03T13:00:00Z",
    }
    client.blobs["snapshots/v1.db.zst"] = comp_v1
    client.blobs["snapshots/v2.db.zst"] = comp_v2

    now = [10.0]
    swapped_count = [0]
    mgr = R2SnapshotManager(
        client=client,  # type: ignore[arg-type]
        cache_dir=cache_dir,
        ttl_seconds=60,
        clock=lambda: now[0],
    )
    mgr.add_on_swap(lambda: swapped_count.__setitem__(0, swapped_count[0] + 1))

    try:
        with mgr.ensure_fresh()() as session:
            assert session.execute(text("SELECT label FROM items")).scalar() == "version-1"
        assert (cache_dir / "vnopt-v1.db").exists()

        # Publish v2 and advance past TTL
        client.manifest_etag = '"etag-2"'
        client.manifest = {
            "version": "v2",
            "key": "snapshots/v2.db.zst",
            "sha256": hashlib.sha256(raw_v2).hexdigest(),
            "compression": "zstd",
            "data_as_of": "2026-12-04",
            "uncompressed_bytes": len(raw_v2),
            "compressed_bytes": len(comp_v2),
            "created_at": "2026-12-04T13:00:00Z",
        }
        now[0] = 100.0
        with mgr.ensure_fresh()() as session:
            assert session.execute(text("SELECT label FROM items")).scalar() == "version-2"

        # Old DB file was unlinked BEFORE v2 stream download started (1x peak /tmp)
        assert db_files_during_v2_download == [[]]
        assert not (cache_dir / "vnopt-v1.db").exists()
        assert (cache_dir / "vnopt-v2.db").exists()
        assert swapped_count[0] == 1
    finally:
        mgr.dispose()


def test_network_error_falls_back_to_loaded_local_snapshot(tmp_path: Path) -> None:
    raw = _make_sqlite_bytes("cached-local")
    comp = _compress_zstd(raw)
    fake = _FakeR2Client()
    fake.manifest = {
        "version": "v1",
        "key": "snapshots/v1.db.zst",
        "sha256": hashlib.sha256(raw).hexdigest(),
        "compression": "zstd",
        "data_as_of": "2026-12-04",
        "uncompressed_bytes": len(raw),
        "compressed_bytes": len(comp),
        "created_at": "2026-12-04T13:00:00Z",
    }
    fake.blobs["snapshots/v1.db.zst"] = comp

    now = [0.0]
    mgr = R2SnapshotManager(
        client=fake,  # type: ignore[arg-type]
        cache_dir=tmp_path / "r2-resilience",
        ttl_seconds=60,
        clock=lambda: now[0],
    )
    try:
        with mgr.ensure_fresh()() as session:
            assert session.execute(text("SELECT label FROM items")).scalar() == "cached-local"

        # Simulate R2 outage after TTL expires
        fake.fail_manifest = True
        now[0] = 120.0
        with mgr.ensure_fresh()() as session:
            assert session.execute(text("SELECT label FROM items")).scalar() == "cached-local"
    finally:
        mgr.dispose()


def test_manifest_from_dict_parses_dates() -> None:
    manifest = SnapshotManifest.from_dict(
        {
            "version": "v1",
            "key": "snapshots/v1.db.zst",
            "sha256": "abc",
            "compression": "zstd",
            "data_as_of": "2026-12-04",
            "uncompressed_bytes": 100,
            "compressed_bytes": 50,
            "created_at": "2026-12-04T13:00:00Z",
        }
    )
    assert manifest.data_as_of is not None
    assert manifest.data_as_of.isoformat() == "2026-12-04"
