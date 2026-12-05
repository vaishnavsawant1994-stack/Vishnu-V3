from __future__ import annotations

import argparse
import ast
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WIDGETS = {
    "QPushButton", "QToolButton", "QCommandLinkButton", "QCheckBox", "QRadioButton",
    "QAction", "QMenu", "QComboBox", "QLineEdit", "QTextEdit", "QPlainTextEdit",
    "QSpinBox", "QDoubleSpinBox", "QSlider", "QTabWidget", "QListWidget",
    "QTreeWidget", "QTableWidget",
}
SIGNALS = {
    "clicked", "pressed", "released", "triggered", "toggled", "stateChanged",
    "currentIndexChanged", "activated", "textChanged", "editingFinished",
    "valueChanged", "itemClicked", "itemDoubleClicked", "currentChanged",
    "currentItemChanged", "currentRowChanged", "currentTextChanged",
    "cellDoubleClicked", "itemSelectionChanged", "anchorClicked", "returnPressed",
}


def leaf(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return node.attr
    return ""


def target_names(node: ast.AST) -> list[str]:
    if isinstance(node, (ast.Tuple, ast.List)):
        return [name for item in node.elts for name in target_names(item)]
    if isinstance(node, (ast.Name, ast.Attribute)):
        return [ast.unparse(node)]
    return []


def literal_text(call: ast.Call) -> str:
    values = list(call.args[:1])
    values.extend(keyword.value for keyword in call.keywords if keyword.arg in {"text", "label"})
    for value in values:
        if isinstance(value, ast.Constant) and isinstance(value.value, str):
            return value.value
    return ""


def callback_name(node: ast.AST) -> str:
    if isinstance(node, ast.Lambda):
        calls = []
        for child in ast.walk(node.body):
            if isinstance(child, ast.Call):
                calls.append(ast.unparse(child.func))
        return "inline lambda" + (" → " + ", ".join(dict.fromkeys(calls)) if calls else "")
    if isinstance(node, (ast.Name, ast.Attribute)):
        return ast.unparse(node)
    return "non-callable expression: " + ast.unparse(node)


class MethodInventory(ast.NodeVisitor):
    def __init__(self, path: Path, class_name: str, method_name: str, source: str):
        self.path = path
        self.class_name = class_name
        self.method_name = method_name
        self.source = source
        self.controls: dict[str, dict] = {}
        self.connections: list[dict] = []
        self.parents: list[str] = []

    def visit_FunctionDef(self, node: ast.FunctionDef):
        if node.name != self.method_name:
            return
        for statement in node.body:
            self.visit(statement)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Call(self, node: ast.Call):
        callee = leaf(node.func)
        if callee in WIDGETS:
            text = literal_text(node)
            for statement in self.source.splitlines()[node.lineno - 1:node.end_lineno]:
                import re
                match = re.search(r"\.setText\(\s*(['\"])(.*?)\1\s*\)", statement)
                if match:
                    text = match.group(2)
                    break
            for parent in self.parents[-1:]:
                self.controls.setdefault(parent, {
                    "control": parent,
                    "kind": callee,
                    "label": text,
                    "line": node.lineno,
                    "connections": [],
                })
        function = node.func
        if isinstance(function, ast.Attribute) and function.attr == "connect" and node.args:
            signal = function.value
            if isinstance(signal, ast.Attribute) and signal.attr in SIGNALS:
                control = ast.unparse(signal.value)
                callback = callback_name(node.args[0])
                row = {"control": control, "signal": signal.attr, "callback": callback, "line": node.lineno}
                self.connections.append(row)
                if control in self.controls:
                    self.controls[control]["connections"].append({"signal": signal.attr, "callback": callback, "line": node.lineno})
        self.generic_visit(node)

    def visit_Assign(self, node: ast.Assign):
        value = node.value
        if isinstance(value, ast.Call) and leaf(value.func) in WIDGETS:
            self.parents.extend(target_names(target) for target in node.targets)
            flattened = [name for group in self.parents[-len(node.targets):] for name in group]
            self.parents = self.parents[:-len(node.targets)]
            for control in flattened:
                self.controls[control] = {
                    "control": control,
                    "kind": leaf(value.func),
                    "label": literal_text(value),
                    "line": value.lineno,
                    "connections": [],
                }
        self.generic_visit(node)

    def visit_AnnAssign(self, node: ast.AnnAssign):
        if isinstance(node.value, ast.Call) and leaf(node.value.func) in WIDGETS:
            for control in target_names(node.target):
                self.controls[control] = {
                    "control": control,
                    "kind": leaf(node.value.func),
                    "label": literal_text(node.value),
                    "line": node.value.lineno,
                    "connections": [],
                }
        self.generic_visit(node)


def scan_file(path: Path) -> list[dict]:
    try:
        source = path.read_text(encoding="utf-8")
        tree = ast.parse(source, filename=str(path))
    except (OSError, SyntaxError, UnicodeError):
        return []
    rows = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.ClassDef):
            continue
        for method in node.body:
            if not isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            inventory = MethodInventory(path, node.name, method.name, source)
            inventory.visit(method)
            for control in inventory.controls.values():
                rows.append({
                    "file": path.relative_to(ROOT).as_posix(),
                    "class": node.name,
                    "method": method.name,
                    **control,
                    "wiring": "connected" if control["connections"] else "no_connection_found_in_method",
                })
    return rows


def canonical_source_bytes(source: str) -> bytes:
    normalized = source.replace("\r\n", "\n").replace("\r", "\n")
    return normalized.encode("utf-8")


def build_inventory(root: Path = ROOT) -> dict:
    rows = []
    source_paths = sorted((root / "ui").rglob("*.py"))
    source_digest = hashlib.sha256()
    for path in source_paths:
        if "__pycache__" in path.parts:
            continue
        source_digest.update(path.relative_to(root).as_posix().encode("utf-8"))
        source_digest.update(b"\0")
        source_digest.update(canonical_source_bytes(path.read_text(encoding="utf-8")))
        source_digest.update(b"\0")
        rows.extend(scan_file(path))
    rows.sort(key=lambda item: (item["file"], item["line"], item["control"]))
    kinds: dict[str, int] = {}
    for row in rows:
        kinds[row["kind"]] = kinds.get(row["kind"], 0) + 1
    return {
        "schema_version": 2,
        "scope": "Static AST inventory of Qt control construction call sites in ui/*.py. A call inside a loop is counted once, not expanded to runtime instances. It does not prove reachability, callback behavior, backend persistence, or controls built in QML/HTML/native/PWA code.",
        "audit_provenance": {
            "source_scope": "ui/*.py",
            "source_sha256": source_digest.hexdigest(),
        },
        "summary": {
            "controls": len(rows),
            "buttons": sum(row["kind"] in {"QPushButton", "QToolButton", "QCommandLinkButton"} for row in rows),
            "buttons_with_signal_connection_in_same_method": sum(row["kind"] in {"QPushButton", "QToolButton", "QCommandLinkButton"} and row["wiring"] == "connected" for row in rows),
            "buttons_with_no_connection_found_in_same_method": sum(row["kind"] in {"QPushButton", "QToolButton", "QCommandLinkButton"} and row["wiring"] != "connected" for row in rows),
            "with_signal_connection_in_same_method": sum(row["wiring"] == "connected" for row in rows),
            "no_connection_found_in_same_method": sum(row["wiring"] != "connected" for row in rows),
            "by_kind": dict(sorted(kinds.items())),
        },
        "controls": rows,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Inventory Qt controls and signal callbacks in Vishnu desktop UI source.")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/audit/NATIVE_DESKTOP_CONTROL_INVENTORY.json")
    parser.add_argument("--check", action="store_true", help="print summary without writing the report")
    args = parser.parse_args()
    report = build_inventory()
    if not args.check:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
