from __future__ import annotations

from pathlib import Path
from typing import Mapping, Set, Tuple
from uuid import uuid4

from fastapi import HTTPException, UploadFile, status

MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PDF_UPLOAD_BYTES = 50 * 1024 * 1024


IMAGE_UPLOADS: Mapping[str, Set[str]] = {
    ".png": {"image/png", "image/x-png"},
    ".jpg": {"image/jpeg", "image/pjpeg"},
    ".jpeg": {"image/jpeg", "image/pjpeg"},
    ".webp": {"image/webp"},
    ".gif": {"image/gif"},
}

IMAGE_SIGNATURES: Mapping[str, Tuple[bytes, ...]] = {
    ".png": (b"\x89PNG\r\n\x1a\n",),
    ".jpg": (b"\xff\xd8\xff",),
    ".jpeg": (b"\xff\xd8\xff",),
    ".webp": (b"RIFF",),
    ".gif": (b"GIF87a", b"GIF89a"),
}

PDF_UPLOADS: Mapping[str, Set[str]] = {".pdf": {"application/pdf"}}
PDF_SIGNATURES: Mapping[str, Tuple[bytes, ...]] = {".pdf": (b"%PDF-",)}


async def read_validated_upload(
    upload: UploadFile,
    *,
    allowed_types: Mapping[str, Set[str]],
    signatures: Mapping[str, Tuple[bytes, ...]],
    label: str,
    max_bytes: int,
) -> tuple[str, bytes]:
    raw_name = upload.filename or ""
    filename = Path(raw_name.replace("\\", "/")).name
    extension = Path(filename).suffix.casefold()

    if not filename or extension not in allowed_types or extension not in signatures:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported {label} file type",
        )

    if upload.size is not None and upload.size > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"{label.capitalize()} must be {max_bytes // (1024 * 1024)} MB or smaller",
        )

    data = await upload.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"{label.capitalize()} must be {max_bytes // (1024 * 1024)} MB or smaller",
        )

    valid_signature = any(data.startswith(prefix) for prefix in signatures[extension])
    if extension == ".webp":
        valid_signature = len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP"
    if not valid_signature:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Invalid {label} file signature",
        )

    return extension, data


def safe_upload_filename(extension: str, prefix: str = "") -> str:
    return f"{prefix}{uuid4().hex}{extension}"
