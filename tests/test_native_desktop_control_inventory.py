from __future__ import annotations

import json
import re
from pathlib import Path

from scripts.audit_native_desktop_controls import build_inventory, canonical_source_bytes


ROOT = Path(__file__).resolve().parents[1]


def test_inventory_source_hash_normalizes_windows_and_unix_line_endings():
    assert canonical_source_bytes("first\r\nsecond\rthird\n") == b"first\nsecond\nthird\n"


def test_desktop_control_inventory_matches_current_source_and_keeps_button_wiring():
    generated = build_inventory()
    saved = json.loads((ROOT / "docs/audit/NATIVE_DESKTOP_CONTROL_INVENTORY.json").read_text(encoding="utf-8"))
    assert saved == generated, "regenerate NATIVE_DESKTOP_CONTROL_INVENTORY.json from the current ui/*.py sources"

    buttons = [
        row for row in generated["controls"]
        if row["kind"] in {"QPushButton", "QToolButton", "QCommandLinkButton"}
    ]
    assert buttons, "the audit should find desktop button construction sites"
    assert all(row["wiring"] == "connected" and row["connections"] for row in buttons)
    assert generated["summary"]["buttons_with_no_connection_found_in_same_method"] == 0
    assert generated["audit_provenance"]["source_scope"] == "ui/*.py"
    assert re.fullmatch(r"[0-9a-f]{64}", generated["audit_provenance"]["source_sha256"])
