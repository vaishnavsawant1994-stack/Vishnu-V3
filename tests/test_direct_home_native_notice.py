from PyQt6.QtWidgets import QApplication

from ui.main_window import _direct_home_notice


def test_direct_home_native_notice_is_visible_and_warns_when_enabled():
    app = QApplication.instance() or QApplication([])
    notice = _direct_home_notice(True)
    assert notice is not None
    assert notice.objectName() == "directHomeNotice"
    assert notice.wordWrap()
    assert "LOCAL DEVELOPMENT SESSION" in notice.text()
    assert "Do not expose this runtime publicly" in notice.text()
    notice.deleteLater()
    app.processEvents()


def test_direct_home_native_notice_is_absent_when_disabled():
    assert _direct_home_notice(False) is None
