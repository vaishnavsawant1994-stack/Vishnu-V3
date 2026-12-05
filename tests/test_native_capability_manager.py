from __future__ import annotations

import hashlib
import threading
import urllib.parse
import urllib.request

import pytest

from ui.native_auth import LoopbackCallback, make_pkce_pair


def test_desktop_pkce_pair_is_s256_and_state_is_independent():
    verifier, state, challenge = make_pkce_pair()
    expected = __import__("base64").urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode().rstrip("=")
    assert len(verifier) >= 43
    assert len(state) >= 32
    assert challenge == expected
    assert state != verifier


def test_desktop_callback_binds_one_local_code_and_state():
    server = LoopbackCallback(port=0)
    result = {}
    waiter = threading.Thread(target=lambda: result.setdefault("value", server.wait_for_code(timeout=3)), daemon=True)
    waiter.start()
    query = urllib.parse.urlencode({"code": "single-use-code", "state": "random-owner-state"})
    with urllib.request.urlopen("http://127.0.0.1:%d/native/callback?%s" % (server.server_address[1], query), timeout=2) as response:
        assert response.status == 200
        assert response.headers["Cache-Control"] == "no-store"
    waiter.join(timeout=3)
    server.server_close()
    assert result["value"] == ("single-use-code", "random-owner-state")


def test_desktop_callback_wait_can_be_cancelled():
    server = LoopbackCallback(port=0)
    cancelled = threading.Event()
    outcome = {}
    def wait():
        try:
            server.wait_for_code(timeout=3, cancelled=cancelled)
        except InterruptedError:
            outcome["cancelled"] = True
    waiter = threading.Thread(target=wait, daemon=True)
    waiter.start()
    cancelled.set()
    waiter.join(timeout=2)
    server.server_close()
    assert outcome.get("cancelled") is True


def test_capability_requests_ignore_ambient_proxy_settings(monkeypatch):
    pytest.importorskip("PyQt6")
    from PyQt6.QtWidgets import QApplication
    from ui import capability_manager

    application = QApplication.instance() or QApplication([])
    monkeypatch.setattr(capability_manager.keyring, "get_password", lambda *_args: None)
    monkeypatch.setattr(capability_manager.keyring, "delete_password", lambda *_args: None)

    observed = {}

    class Response:
        status_code = 200

        def iter_content(self, chunk_size):
            assert chunk_size == 8192
            yield b'{"ok":true}'

        def close(self):
            observed["response_closed"] = True

    class Session:
        trust_env = True

        def request(self, method, url, **kwargs):
            observed.update(trust_env=self.trust_env, method=method, url=url, kwargs=kwargs)
            return Response()

        def close(self):
            observed["session_closed"] = True

    monkeypatch.setattr(capability_manager.requests, "Session", Session)
    manager = capability_manager.NativeCapabilityManager("https://vishnu.example")
    manager._token = "owner-session-secret"
    manager._expires = 2**31
    assert manager._request("GET", "/apps-tools/capabilities") == {"ok": True}
    assert observed["trust_env"] is False
    assert observed["kwargs"]["headers"]["Authorization"] == "Bearer owner-session-secret"
    assert observed["response_closed"] and observed["session_closed"]
    manager.close()
    assert application is not None


def test_mobile_capability_clients_fail_closed_without_production_associations():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    android_manifest = (root / "android-companion/app/src/main/AndroidManifest.xml").read_text()
    android_client = (root / "android-companion/app/src/main/java/ai/personal/companion/MainActivity.kt").read_text()
    ios_entitlements = (root / "ios-companion/PersonalAICompanion/PersonalAICompanion.entitlements").read_text()
    ios_project = (root / "ios-companion/project.yml").read_text()
    ios_info = (root / "ios-companion/PersonalAICompanion/Info.plist").read_text()
    ios_client = (root / "ios-companion/PersonalAICompanion/NativeCapabilities.swift").read_text()
    ios_app = (root / "ios-companion/PersonalAICompanion/PersonalAICompanionApp.swift").read_text()

    production_host = "personal-ai-runtime-production.up.railway.app"
    assert production_host not in android_manifest + android_client + ios_entitlements + ios_project + ios_client + ios_app
    assert "android:autoVerify" not in android_manifest
    assert 'const val NATIVE_AUTH_URL = ""' in android_client
    assert 'const val API_BASE = ""' in android_client
    assert 'VISHNU_CAPABILITY_HOST: ""' in ios_project
    assert '<key>VishnuCapabilityHost</key><string>$(VISHNU_CAPABILITY_HOST)</string>' in ios_info
    assert 'Bundle.main.object(forInfoDictionaryKey: "VishnuCapabilityHost")' in ios_client
    assert 'guard !host.isEmpty' in ios_client
    # Native passkeys need Apple's webcredentials entitlement, but the checked-in
    # build remains fail-closed until release configuration replaces this invalid
    # sentinel with the explicitly approved runtime domain.
    assert "webcredentials:$(VISHNU_PASSKEY_DOMAIN)" in ios_entitlements
    assert "VISHNU_PASSKEY_DOMAIN: passkeys.invalid" in ios_project
