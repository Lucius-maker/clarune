#!/usr/bin/env python3
"""Create, verify, and atomically publish one deterministic tar.gz archive."""
import gzip
import os
from pathlib import Path
import sys
import tarfile
import tempfile


def archive(directory: Path, destination: Path, epoch: int) -> None:
    directory = directory.resolve(strict=True)
    destination = destination.resolve()
    if not directory.is_dir() or destination.parent != directory.parent:
        raise ValueError("Archive must be an output sibling of its staging directory")
    entries = [directory] + sorted(directory.rglob("*"), key=lambda item: item.relative_to(directory).as_posix().encode("utf-8"))
    expected = {item.relative_to(directory.parent).as_posix() for item in entries}

    def normalized(info: tarfile.TarInfo) -> tarfile.TarInfo:
        info.uid = 0
        info.gid = 0
        info.uname = ""
        info.gname = ""
        info.mtime = epoch
        info.mode &= 0o777  # Never distribute special privilege bits.
        info.pax_headers = {}
        if not (info.isfile() or info.isdir() or info.issym()):
            raise ValueError(f"Unsupported archive entry: {info.name}")
        if info.issym():
            resolved = (directory.parent / info.name).resolve()
            if not resolved.is_relative_to(directory):
                raise ValueError(f"Symlink escapes the packaged directory: {info.name}")
        return info

    pending = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", prefix=f".{destination.name}.", suffix=".partial", dir=destination.parent, delete=False) as output:
            pending = Path(output.name)
            with gzip.GzipFile(fileobj=output, filename="", mode="wb", compresslevel=6, mtime=0) as compressed:
                with tarfile.open(fileobj=compressed, mode="w|", format=tarfile.PAX_FORMAT, encoding="utf-8") as tar:
                    for item in entries:
                        tar.add(item, arcname=item.relative_to(directory.parent).as_posix(), recursive=False, filter=normalized)
            output.flush()
            os.fsync(output.fileno())
        actual = set()
        with gzip.open(pending, "rb") as raw:
            with tarfile.open(fileobj=raw, mode="r|") as tar:
                for entry in tar:
                    if entry.name.startswith("/") or ".." in Path(entry.name).parts:
                        raise ValueError("Unsafe archive entry")
                    actual.add(entry.name.rstrip("/"))
            # Read through the gzip trailer, validating the CRC and end marker.
            while raw.read(1024 * 1024):
                pass
        if actual != expected:
            raise ValueError("Archive contents differ from the staging file list")
        os.chmod(pending, 0o644)
        os.replace(pending, destination)
        pending = None
    finally:
        if pending is not None:
            pending.unlink(missing_ok=True)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("Usage: package-archive.py STAGING_DIRECTORY OUTPUT.tar.gz SOURCE_DATE_EPOCH")
    archive(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]))
