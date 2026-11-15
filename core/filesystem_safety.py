from __future__ import annotations

import os
import stat
from pathlib import Path


def is_reparse_point(path: str | Path) -> bool:
    """Return true for symlinks and Windows reparse points, including junctions."""
    target = Path(path)
    try:
        info = target.lstat()
    except FileNotFoundError:
        return False
    except OSError:
        # If the path cannot be inspected, callers that protect a boundary fail closed.
        return True
    if stat.S_ISLNK(info.st_mode):
        return True
    if os.name == "nt":
        if getattr(target, "is_junction", lambda: False)():
            return True
        return bool(getattr(info, "st_file_attributes", 0) & 0x400)
    return False
