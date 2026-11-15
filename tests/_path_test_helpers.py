from __future__ import annotations

import os
import subprocess
from pathlib import Path


def create_directory_link(link: Path, target: Path) -> None:
    if os.name != "nt":
        link.symlink_to(target, target_is_directory=True)
        return
    def quote(value):
        return str(value).replace("'", "''")

    command = (
        f"New-Item -ItemType Junction -Path '{quote(link)}' "
        f"-Target '{quote(target)}' | Out-Null"
    )
    subprocess.run(
        ["powershell.exe", "-NoProfile", "-Command", command],
        check=True, capture_output=True, text=True,
    )
    assert getattr(link, "is_junction", lambda: False)(), "Windows test link must be a junction"


def remove_directory_link(link: Path) -> None:
    if os.name == "nt" and getattr(link, "is_junction", lambda: False)():
        link.rmdir()
    else:
        link.unlink()
