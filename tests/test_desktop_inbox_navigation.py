import os
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QWidget

from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow


def test_canonical_desktop_shell_exposes_existing_governed_inbox():
    app = QApplication.instance() or QApplication([])
    assert 'Inbox' in CanonicalMainWindow.NAV

    owner = SimpleNamespace(
        runtime={},
        executor=SimpleNamespace(approvals=SimpleNamespace(list_pending=lambda **_kwargs: [])),
    )
    owner._subtitle = lambda name: MainWindow._subtitle(owner, name)
    owner._inbox_content = lambda layout: MainWindow._inbox_content(owner, layout)
    owner._refresh_inbox = lambda: MainWindow._refresh_inbox(owner)
    page = MainWindow._build_page(owner, 'Inbox')
    assert isinstance(page, QWidget)
    assert owner.inbox_rows.count() == 1  # explicit caught-up state
    page.close()
    app.processEvents()
