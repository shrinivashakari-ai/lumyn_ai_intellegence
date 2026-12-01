from collections.abc import Mapping
from pathlib import Path


IMAGE_MEDIA_TYPES = {
    ".gif": ("image/gif", (b"GIF87a", b"GIF89a")),
    ".jpeg": ("image/jpeg", (b"\xff\xd8\xff",)),
    ".jpg": ("image/jpeg", (b"\xff\xd8\xff",)),
    ".png": ("image/png", (b"\x89PNG\r\n\x1a\n",)),
    ".webp": ("image/webp", (b"RIFF",)),
}

PDF_MEDIA_TYPES = {".pdf": ("application/pdf", (b"%PDF-",))}


def safe_public_file(
    directory: str,
    filename: str,
    allowed_types: Mapping[str, tuple[str, tuple[bytes, ...]]],
) -> tuple[Path, str] | None:
    if not filename or Path(filename).name != filename:
        return None

    extension = Path(filename).suffix.casefold()
    file_type = allowed_types.get(extension)
    if file_type is None:
        return None

    root = Path(directory).resolve()
    path = (root / filename).resolve()
    if path.parent != root or not path.is_file():
        return None

    media_type, signatures = file_type
    with path.open("rb") as image:
        header = image.read(12)
    if not any(header.startswith(signature) for signature in signatures):
        return None
    if extension == ".webp" and header[8:12] != b"WEBP":
        return None

    return path, media_type
