"""Cheap sanity checks on uploaded images, so blank frames never reach recognition or search."""
from __future__ import annotations

import io

BLANK_MESSAGE = (
    "The image is blank or almost uniform (camera covered, still starting, or no light). "
    "Capture again with a visible subject."
)


def is_blank_image(data: bytes, *, max_stddev: float = 5.0, dark_mean: float = 8.0) -> bool:
    """True when the picture is (near-)uniform or nearly black. Undecodable data is treated as not blank."""
    try:
        from PIL import Image, ImageStat

        with Image.open(io.BytesIO(data)) as im:
            small = im.convert("L").resize((64, 64))
        stat = ImageStat.Stat(small)
        return stat.stddev[0] < max_stddev or stat.mean[0] < dark_mean
    except Exception:  # noqa: BLE001 - never block on a checker failure
        return False


def upload_is_blank(file_storage) -> bool:
    """Check a werkzeug FileStorage without consuming it."""
    stream = file_storage.stream
    pos = stream.tell()
    data = stream.read()
    stream.seek(pos)
    return is_blank_image(data)
