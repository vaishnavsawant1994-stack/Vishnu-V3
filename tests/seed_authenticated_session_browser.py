"""Seed a disposable owner profile for the normal-mode session browser test."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

TEST_OWNER_PASSWORD = "vishnu-qualification-owner-password-2026"


def main() -> int:
    if len(sys.argv) != 2:
        raise SystemExit("usage: seed_authenticated_session_browser.py <isolated-data-dir>")
    data_dir = Path(sys.argv[1]).expanduser().resolve()
    if not data_dir.is_dir():
        raise SystemExit("isolated normal-mode test data directory does not exist")
    os.environ["PERSONAL_AI_DATA_DIR"] = str(data_dir)

    from devices.registry import DeviceRegistry
    from security.owner_access import OwnerAccessStore
    from security.pwa_sessions import PwaSessionStore

    owner = OwnerAccessStore(data_dir / "owner-access.sqlite3")
    owner.initialize_identity(first_name="Qualification", last_name="Owner")
    owner.set_password(TEST_OWNER_PASSWORD)
    recovery_codes = owner.regenerate_recovery_codes()

    devices = DeviceRegistry(data_dir / "devices.sqlite3")
    remote_device, _device_token = devices.enroll("Travel phone", "ios")
    sessions = PwaSessionStore(data_dir / "pwa-sessions.sqlite3")
    _remote_token, remote_session = sessions.issue(remote_device["id"])

    print(json.dumps({
        "recovery_code": recovery_codes[0],
        "remote_session_id": remote_session.id,
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
