from __future__ import annotations

import html
import os
import time

from PyQt6.QtCore import QEasingCurve, QPropertyAnimation, QThread, QTimer, Qt, QUrl, pyqtSignal
from PyQt6.QtGui import QDesktopServices
from PyQt6.QtWidgets import (
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QDialog,
    QLabel,
    QLineEdit,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QStackedWidget,
    QTextBrowser,
    QVBoxLayout,
    QWidget,
)

from agent.executor import ConfirmationRequired
from core.config import settings
from ui.control_panel import ControlPanel, DeviceDetailDialog
from ui.memory_panel import MemoryPanel
from ui.pulse import PulseWidget
from ui.settings_panel import SettingsPanel
from ui.capability_manager import NativeCapabilityManager
from ui.design_tokens import fit_window_to_screen, stylesheet_for_preferences


class Worker(QThread):
    done = pyqtSignal(str)
    failed = pyqtSignal(object)

    def __init__(self, fn):
        super().__init__()
        self.fn = fn

    def run(self):
        try:
            self.done.emit(self.fn())
        except Exception as exc:
            self.failed.emit(exc)


def _direct_home_notice(enabled):
    if not enabled:
        return None
    notice = QLabel(
        "LOCAL DEVELOPMENT SESSION — Sign-in is bypassed only for this local run. "
        "Do not expose this runtime publicly."
    )
    notice.setObjectName("directHomeNotice")
    notice.setWordWrap(True)
    notice.setStyleSheet(
        "QLabel#directHomeNotice { background: #382b12; color: #ffe2a1; "
        "border: 1px solid #76581f; border-radius: 8px; padding: 8px 12px; }"
    )
    return notice


class MainWindow(QMainWindow):
    """Vishnu Home V1.

    The application keeps one persistent intelligence at the centre of the UI.
    Dashboard and Main Menu are shortcuts; the rest of the product expands away
    from Home without turning Home into a card dashboard.
    """

    NAV = (
        "Home",
        "Conversation",
        "Conversations",
        "Memory",
        "Knowledge",
        "Today",
        "Live Work",
        "Agent Workforce",
        "Workspaces",
        "Projects",
        "Automations",
        "Inbox",
        "Activities",
        "Dashboard",
        "Apps & Tools",
        "Security",
        "Updates & Release",
        "About & Notices",
        "Settings",
    )
    STATE_COPY = {
        "idle": ("Idle", "I am here."),
        "active": ("Ready", "I am ready."),
        "listening": ("Listening", "I am listening to you."),
        "understanding": ("Understanding", "I am interpreting what you mean."),
        "thinking": ("Thinking", "I am reasoning."),
        "memory": ("Remembering", "I am recalling relevant memory."),
        "knowledge": ("Retrieving", "I am retrieving knowledge."),
        "acting": ("Acting", "I am doing something for you."),
        "speaking": ("Responding", "I am communicating the result."),
        "approval": ("Needs approval", "I need your decision before continuing."),
        "error": ("Interrupted", "Something prevented me from completing this."),
        "background": ("Background", "I am available without demanding attention."),
    }
    CLOUD_URL = "https://personal-ai-runtime-production.up.railway.app/web/"

    # EventBus callbacks may originate on voice/runtime worker threads. PyQt
    # signals marshal these payloads back onto the MainWindow GUI thread.
    _state_event = pyqtSignal(object)
    _voice_transcript_event = pyqtSignal(object)
    _voice_reply_event = pyqtSignal(object)
    _voice_session_stopped_event = pyqtSignal(object)
    _voice_wake_event = pyqtSignal(object)

    def __init__(self, *, events, executor, memory, runtime=None):
        super().__init__()
        self.events = events
        self.executor = executor
        self.memory = memory
        self.runtime = runtime or {}
        self.worker = None
        self.pending_text = None
        self.voice_running = False
        self.current_page = "Home"

        self.setWindowTitle("Vishnu")
        fit_window_to_screen(self, preferred=(1380, 860), minimum=(760, 560))

        prefs = self.runtime.get("preferences")
        high = bool(prefs.get("high_contrast")) if prefs else False
        muted = "#9badb7" if high else "#71818b"
        border = "#2b4350" if high else "#17242c"

        self.setStyleSheet(
            f"""
            QMainWindow, QWidget {{
                background: #030405;
                color: #edf3f6;
                font-family: Inter, "Segoe UI", Arial;
            }}
            QLabel#brand {{
                color: #d4e0e5;
                font-size: 14px;
                font-weight: 700;
                letter-spacing: 3px;
            }}
            QLabel#muted {{
                color: {muted};
            }}
            QLabel#heroState {{
                color: #eef7fa;
                font-size: 20px;
                font-weight: 620;
            }}
            QLabel#heroHint {{
                color: #64757f;
                font-size: 12px;
            }}
            QLabel#attention {{
                color: #d8cfab;
                font-size: 12px;
            }}
            QLineEdit {{
                background: transparent;
                border: 0;
                padding: 11px 5px;
                color: #eef5f8;
                font-size: 15px;
                selection-background-color: #244656;
            }}
            QPushButton {{
                background: transparent;
                border: 1px solid transparent;
                border-radius: 12px;
                padding: 9px 13px;
                color: #92a3ac;
            }}
            QPushButton:hover {{
                background: #0a0f13;
                color: #edf6fa;
                border-color: #17252d;
            }}
            QPushButton:checked {{
                background: #0b1217;
                color: #eef7fa;
                border-color: #223640;
            }}
            QPushButton#navAction {{
                border: 1px solid #15242c;
                background: #070b0e;
                color: #a9b8bf;
                padding: 8px 14px;
            }}
            QPushButton#navAction:hover {{
                border-color: #29434f;
                color: #eff8fb;
            }}
            QPushButton#send {{
                background: #dcebef;
                color: #071015;
                border: 0;
                border-radius: 17px;
                font-weight: 700;
                min-width: 34px;
                max-width: 34px;
                min-height: 34px;
                max-height: 34px;
                padding: 0;
            }}
            QPushButton#mic {{
                color: #90a4ae;
                min-width: 36px;
                max-width: 36px;
                min-height: 34px;
                max-height: 34px;
                padding: 0;
            }}
            QPushButton#indicator {{
                background: #05080a;
                border: 1px solid #111c22;
                border-radius: 14px;
                padding: 8px 14px;
                color: #788a94;
                font-size: 12px;
            }}
            QPushButton#indicator:hover {{
                color: #d5e2e7;
                border-color: #223640;
            }}
            QTextBrowser#homeConversation {{
                background: rgba(6, 9, 11, 0.72);
                border: 1px solid #101b21;
                border-radius: 16px;
                padding: 10px 14px;
                color: #cbd7dc;
            }}
            QTextBrowser {{
                background: #05080a;
                border: 1px solid #131f27;
                border-radius: 16px;
                padding: 14px;
            }}
            QFrame#composer {{
                background: #070a0d;
                border: 1px solid #17252d;
                border-radius: 22px;
            }}
            QFrame#card {{
                background: #06090b;
                border: 1px solid {border};
                border-radius: 16px;
            }}
            QFrame#menuDrawer {{
                background: #080c10;
                border-right: 1px solid #1b222a;
                border-radius: 0;
            }}
            QFrame#menuDrawer QPushButton {{
                min-height: 28px;
                border-radius: 10px;
                padding: 8px 13px;
                text-align: left;
                font-size: 14px;
            }}
            QFrame#menuDrawer QPushButton:checked {{
                background: #20262d;
                border-color: #343c46;
                color: #f6f8fb;
            }}
            QLabel#sidebarBrand {{ color:#f3f5f8;font-size:17px;font-weight:500;letter-spacing:6px; }}
            QLabel#sidebarSubtitle {{ color:#8e97a2;font-size:10px; }}
            QLabel#homeBrand {{ color:#e8edf4;font-size:22px;letter-spacing:10px; }}
            QLabel#homeTagline {{ color:#a1a9b4;font-size:13px;letter-spacing:3px; }}
            QLabel#homeGreeting {{ color:#eef2f7;font-size:29px;font-weight:600; }}
            QLabel#homeQuestion {{ color:#7d8795;font-size:20px; }}
            QPushButton#homeAction {{
                min-height: 68px;background:#0c1116;border:1px solid #27303a;
                border-radius:14px;color:#edf1f6;font-size:14px;text-align:left;padding:12px 16px;
            }}
            QPushButton#homeAction:hover {{ background:#141b22;border-color:#475667; }}
            }}

            QPushButton:focus, QLineEdit:focus, QTextBrowser:focus, QPlainTextEdit:focus,
            QComboBox:focus, QTableWidget:focus, QTreeWidget:focus {{
                border: 1px solid #397b9b;
            }}
            QPushButton:disabled, QLineEdit:disabled, QComboBox:disabled {{
                color: #65737b;
                border-color: #10191e;
                background: #080b0d;
            }}
            QComboBox, QSpinBox, QDoubleSpinBox {{
                background: #080d11;
                color: #dce8ed;
                border: 1px solid #17262e;
                border-radius: 10px;
                padding: 8px 10px;
                min-height: 22px;
            }}
            QComboBox:hover, QSpinBox:hover, QDoubleSpinBox:hover {{
                border-color: #294653;
            }}
            QComboBox QAbstractItemView {{
                background: #091116;
                color: #dce8ed;
                selection-background-color: #183342;
                border: 1px solid #294653;
                outline: 0;
            }}
            QTableWidget, QTreeWidget, QListWidget {{
                background: #06090b;
                alternate-background-color: #090e11;
                color: #d8e3e8;
                border: 1px solid #15232b;
                border-radius: 12px;
                gridline-color: #142027;
                selection-background-color: #163141;
                selection-color: #f2f8fa;
            }}
            QHeaderView::section {{
                background: #0a1115;
                color: #94a8b1;
                border: 0;
                border-bottom: 1px solid #1a2a32;
                padding: 9px 10px;
                font-weight: 600;
            }}
            QScrollBar:vertical {{
                background: transparent;
                width: 10px;
                margin: 3px;
            }}
            QScrollBar::handle:vertical {{
                background: #23343d;
                border-radius: 5px;
                min-height: 28px;
            }}
            QScrollBar::handle:vertical:hover {{ background: #355260; }}
            QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0; }}
            QLineEdit:focus, QPlainTextEdit:focus, QTextBrowser:focus {{
                border-color: #397b9b;
                background: #070d10;
            }}
            QLabel#menuCaption {{
                color: #5f7079;
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 2px;
            }}
            """
        )
        self._base_stylesheet = self.styleSheet()
        self.apply_appearance_preferences()

        root = QWidget()
        self.setCentralWidget(root)
        outer = QHBoxLayout(root)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)

        self.menu_drawer = self._build_main_menu()
        self.menu_drawer.setMinimumWidth(264)
        self.menu_drawer.setMaximumWidth(264)
        outer.addWidget(self.menu_drawer)

        content = QWidget()
        content_layout = QVBoxLayout(content)
        content_layout.setContentsMargins(26, 18, 26, 20)
        content_layout.setSpacing(12)
        content_layout.addLayout(self._build_top_nav())

        # Make the explicitly opted-in loopback authentication bypass visible
        # throughout the native app. The flag defaults off and is rejected by
        # production configuration guards.
        direct_home_notice = _direct_home_notice(settings.direct_home_dev)
        if direct_home_notice is not None:
            content_layout.addWidget(direct_home_notice)

        self.stack = QStackedWidget()
        self.pages = {}
        for name in self.NAV:
            page = self._build_page(name)
            self.pages[name] = page
            self.stack.addWidget(page)
        # Entity-specific Work Detail lives in the shared stack, but only
        # appears after an owner opens a canonical WorkOrder.
        self.pages["Work Detail"] = self._build_page("Work Detail")
        self.stack.addWidget(self.pages["Work Detail"])
        content_layout.addWidget(self.stack, 1)
        outer.addWidget(content, 1)

        self.menu_anim = QPropertyAnimation(self.menu_drawer, b"maximumWidth", self)
        self.menu_anim.setDuration(260)
        self.menu_anim.setEasingCurve(QEasingCurve.Type.OutCubic)

        self._show_page("Home", close_menu=False)

        self._state_event.connect(self.on_state)
        self._voice_transcript_event.connect(self._on_voice_transcript)
        self._voice_reply_event.connect(self._on_voice_reply)
        self._voice_session_stopped_event.connect(self._on_voice_session_stopped)
        self._voice_wake_event.connect(self._on_voice_wake)
        self._event_unsubscribers = [
            events.subscribe("state", self._state_event.emit),
            events.subscribe("voice.transcript", self._voice_transcript_event.emit),
            events.subscribe("voice.reply", self._voice_reply_event.emit),
            events.subscribe("voice.session.stopped", self._voice_session_stopped_event.emit),
            events.subscribe("voice.wake", self._voice_wake_event.emit),
        ]

    def _build_top_nav(self):
        nav = QHBoxLayout()
        brand = QLabel("Vishnu · Personal Intelligence OS")
        brand.setObjectName("muted")
        nav.addWidget(brand)
        nav.addStretch(1)

        self.dashboard_btn = QPushButton("Search anything…   Ctrl K")
        self.dashboard_btn.setObjectName("navAction")
        self.dashboard_btn.setCheckable(True)
        self.dashboard_btn.clicked.connect(lambda _checked=False: self._show_page("Dashboard"))
        nav.addWidget(self.dashboard_btn)

        self.cloud_btn = QPushButton("Web Vishnu  ↗")
        self.cloud_btn.setObjectName("navAction")
        self.cloud_btn.setToolTip("Open your shared conversations, voice and trusted cloud session")
        self.cloud_btn.clicked.connect(self.open_cloud)
        nav.addWidget(self.cloud_btn)

        self.menu_btn = QPushButton("●")
        self.menu_btn.setObjectName("navAction")
        self.menu_btn.setCheckable(True)
        self.menu_btn.clicked.connect(self._toggle_main_menu)
        nav.addSpacing(6)
        nav.addWidget(self.menu_btn)
        return nav

    def _build_main_menu(self):
        drawer = QFrame()
        drawer.setObjectName("menuDrawer")
        layout = QVBoxLayout(drawer)
        layout.setContentsMargins(18, 18, 18, 18)
        layout.setSpacing(5)

        caption = QLabel("◯  VISHNU")
        caption.setObjectName("sidebarBrand")
        layout.addWidget(caption)
        subtitle = QLabel("     Personal Intelligence OS")
        subtitle.setObjectName("sidebarSubtitle")
        layout.addWidget(subtitle)
        layout.addSpacing(8)

        self.menu_buttons = {}
        icons = {
            "Home": "⌂", "Conversation": "◫", "Memory": "◎", "Knowledge": "▤",
            "Today": "▣", "Live Work": "⌁", "Conversations": "◷", "Inbox": "✉", "Activities": "⌁", "Dashboard": "◉", "Apps & Tools": "▦",
            "Projects": "▧",
            "Agent Workforce": "◎",
            "Workspaces": "▣",
            "Approvals": "✓",
            "Security history": "⚿",
            "Our Products": "□", "Settings": "⚙",
        }
        for name in self.NAV:
            button = QPushButton(f"{icons.get(name, '·')}    {name}")
            button.setCheckable(True)
            button.setMinimumWidth(220)
            button.clicked.connect(lambda checked=False, target=name: self._show_page(target))
            self.menu_buttons[name] = button
            layout.addWidget(button)

        layout.addStretch(1)
        footer = QLabel("●  Owner\n    Free Thinker  ·  Builder")
        footer.setObjectName("muted")
        footer.setWordWrap(True)
        layout.addWidget(footer)
        return drawer

    def _toggle_main_menu(self, checked):
        self.menu_drawer.setVisible(True)

    def _close_main_menu(self):
        self.menu_drawer.setVisible(True)

    def _build_page(self, name):
        if name == "Home":
            return self._home_page()
        if name == "Conversation":
            return self._conversation_page()
        if name == "Conversations":
            from ui.conversation_history_panel import ConversationHistoryPanel
            return ConversationHistoryPanel(
                self.runtime, open_conversation=self._open_conversation_thread,
                on_delete=self._on_conversation_deleted,
            )
        if name == "Today":
            from ui.today_panel import TodayPanel
            return TodayPanel(
                self.runtime,
                open_memory=lambda memory_id: self._open_activity_related('memory', memory_id),
            )
        if name == "Activities":
            from ui.activities_panel import ActivitiesPanel
            return ActivitiesPanel(self.runtime, open_related=getattr(self, '_open_activity_related', None))
        if name == "Security history":
            from ui.security_history_panel import SecurityHistoryPanel
            return SecurityHistoryPanel(
                self.runtime,
                open_related=getattr(self, '_open_security_history_related', None),
            )
        if name == "Approvals":
            from ui.approvals_panel import ApprovalsPanel
            return ApprovalsPanel(
                self.runtime,
                self.executor,
                decide=self._decide_inbox_approval,
            )
        if name == "Apps & Tools":
            from ui.apps_tools_panel import AppsToolsPanel
            return AppsToolsPanel(
                self.runtime,
                open_capabilities=self.open_capability_manager,
                open_connector=self.open_connector_settings,
            )
        if name == "Settings":
            from ui.settings_hub_panel import SettingsHubPanel
            return SettingsHubPanel({
                'preferences': self.open_settings,
                'owner_controls': self.open_control,
                'storage': self.open_storage_settings,
                'language_region': self.open_locale_settings,
                'notifications': self.open_notifications_settings,
                'security': lambda _checked=False: self._show_page('Security'),
                'apps_tools': lambda _checked=False: self._show_page('Apps & Tools'),
                'automations': lambda _checked=False: self._show_page('Automations'),
                'projects': lambda _checked=False: self._show_page('Projects'),
                'workspaces': lambda _checked=False: self._show_page('Workspaces'),
                'workforce': lambda _checked=False: self._show_page('Agent Workforce'),
                'memory': lambda _checked=False: self._show_page('Memory'),
                'knowledge': lambda _checked=False: self._show_page('Knowledge'),
                'updates': lambda _checked=False: self._show_page('Updates & Release'),
                'about': lambda _checked=False: self._show_page('About & Notices'),
            })
        if name == "Security":
            from ui.security_overview_panel import SecurityOverviewPanel
            return SecurityOverviewPanel(
                self.runtime,
                open_owner_controls=self.open_control,
                open_recovery=self.open_settings,
                open_history=lambda _checked=False: self._show_page('Security history'),
            )
        if name == "Live Work":
            from ui.work_panel import WorkPanel
            return WorkPanel(self.runtime, open_detail=self._open_attention_detail)
        if name == "Work Detail":
            from ui.work_detail_panel import WorkDetailPage
            return WorkDetailPage(on_back=self._show_page)
        if name == "Automations":
            from ui.automation_panel import AutomationPanel
            return AutomationPanel(self.runtime)
        if name == "Agent Workforce":
            from ui.workforce_panel import WorkforcePanel
            return WorkforcePanel(self.runtime)
        if name == "Projects":
            from ui.projects_panel import ProjectsPanel
            return ProjectsPanel(self.runtime, open_work_detail=getattr(self, '_open_attention_detail', None))
        if name == "Workspaces":
            from ui.workspaces_panel import WorkspacesPanel
            return WorkspacesPanel(
                self.runtime,
                open_projects=lambda: self._show_page("Projects"),
                open_project=getattr(self, "_open_workspace_project", None),
                open_agents=getattr(self, "_open_workspace_agents", None),
                open_conversation=getattr(self, "_open_conversation_thread", None),
                open_product=getattr(self, "_open_workspace_product", None),
            )
        if name == "Knowledge":
            from ui.knowledge_panel import KnowledgePanel
            return KnowledgePanel(self.runtime)
        if name in {"Updates & Release", "About & Notices"}:
            from ui.system_info_panel import SystemInfoPanel
            return SystemInfoPanel(
                self.runtime,
                'updates' if name == 'Updates & Release' else 'about',
                open_settings=self.open_settings,
                open_control=self.open_control,
            )

        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(12, 18, 12, 12)
        title = QLabel(name)
        title.setStyleSheet("font-size:28px;font-weight:650")
        layout.addWidget(title)
        subtitle = QLabel(self._subtitle(name))
        subtitle.setObjectName("muted")
        subtitle.setWordWrap(True)
        layout.addWidget(subtitle)
        layout.addSpacing(8)

        if name == "Memory":
            self._memory_content(layout)
        elif name == "Knowledge":
            self._knowledge_content(layout)
        elif name == "Inbox":
            self._inbox_content(layout)
        elif name == "Activities":
            self._activities_content(layout)
        elif name == "Dashboard":
            self._dashboard_content(layout)
        layout.addStretch(1)
        return page

    def _home_page(self):
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(6, 2, 6, 0)
        layout.setSpacing(6)

        self.needs_label = QLabel("")
        self.needs_label.setObjectName("attention")
        self.needs_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.needs_label.setVisible(False)
        layout.addWidget(self.needs_label)

        self.pulse = PulseWidget()
        self.pulse.setMinimumHeight(170)
        self.pulse.setMaximumHeight(210)
        prefs = self.runtime.get("preferences")
        if prefs and hasattr(self.pulse, "set_reduce_motion"):
            self.pulse.set_reduce_motion(bool(prefs.get("reduce_motion")))
        layout.addWidget(self.pulse)

        home_brand = QLabel("V I S H N U")
        home_brand.setObjectName("homeBrand")
        home_brand.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.addWidget(home_brand)

        tagline = QLabel("Your Personal Intelligence OS")
        tagline.setObjectName("homeTagline")
        tagline.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.addWidget(tagline)

        greeting = QLabel("Good afternoon, Owner.")
        greeting.setObjectName("homeGreeting")
        greeting.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.addWidget(greeting)

        question = QLabel("What shall we work on today?")
        question.setObjectName("homeQuestion")
        question.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.addWidget(question)

        self.state = QLabel("Idle")
        self.state.setObjectName("heroState")
        self.state.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.state.setVisible(False)
        layout.addWidget(self.state)

        self.state_hint = QLabel("I am here.")
        self.state_hint.setObjectName("heroHint")
        self.state_hint.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.state_hint.setVisible(False)
        layout.addWidget(self.state_hint)

        self.chat = QTextBrowser()
        self.chat.setObjectName("homeConversation")
        self.chat.setMaximumHeight(116)
        self.chat.setVisible(False)
        layout.addWidget(self.chat)

        composer = QFrame()
        composer.setObjectName("composer")
        composer_row = QHBoxLayout(composer)
        composer_row.setContentsMargins(8, 3, 8, 3)
        composer_row.setSpacing(4)

        self.mic_btn = QPushButton("●")
        self.mic_btn.setObjectName("mic")
        self.mic_btn.setAccessibleName("Start voice")
        self.mic_btn.clicked.connect(self.toggle_voice)
        composer_row.addWidget(self.mic_btn)

        self.input = QLineEdit()
        self.input.setAccessibleName("Ask Vishnu")
        self.input.setPlaceholderText("Speak or type…")
        self.input.returnPressed.connect(lambda: self.submit(self.input))
        composer_row.addWidget(self.input, 1)

        send_btn = QPushButton("↑")
        send_btn.setObjectName("send")
        send_btn.setAccessibleName("Send")
        send_btn.clicked.connect(lambda _checked=False: self.submit(self.input))
        composer_row.addWidget(send_btn)
        layout.addWidget(composer)

        actions = QHBoxLayout()
        for label, target in (
            ("</>  Work with code\n      Build, debug and refactor", "Conversation"),
            ("✦  Create something\n      Generate content and designs", "Conversation"),
            ("▤  Use your knowledge\n      Find and connect information", "Knowledge"),
            ("▥  Plan and research\n      Turn questions into insights", "Activities"),
        ):
            action = QPushButton(label)
            action.setObjectName("homeAction")
            action.clicked.connect(lambda _checked=False, page_name=target: self._show_page(page_name))
            actions.addWidget(action, 1)
        layout.addLayout(actions)

        indicators = QHBoxLayout()
        indicators.addStretch(1)

        self.memory_indicator = QPushButton("")
        self.memory_indicator.setObjectName("indicator")
        self.memory_indicator.clicked.connect(lambda _checked=False: self._show_page("Memory"))
        indicators.addWidget(self.memory_indicator)

        self.context_indicator = QPushButton("")
        self.context_indicator.setObjectName("indicator")
        self.context_indicator.clicked.connect(lambda _checked=False: self._show_page("Conversation"))
        indicators.addWidget(self.context_indicator)

        self.activity_indicator = QPushButton("")
        self.activity_indicator.setObjectName("indicator")
        self.activity_indicator.clicked.connect(lambda _checked=False: self._show_page("Activities"))
        indicators.addWidget(self.activity_indicator)

        indicators.addStretch(1)
        layout.addLayout(indicators)

        self._refresh_home_indicators()
        return page

    def _conversation_page(self):
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(12, 18, 12, 12)

        title = QLabel("Conversation")
        title.setStyleSheet("font-size:28px;font-weight:650")
        layout.addWidget(title)

        subtitle = QLabel(
            "The expanded thread. Home remains the primary environment; this view is for history, sources and detailed work."
        )
        subtitle.setObjectName("muted")
        subtitle.setWordWrap(True)
        layout.addWidget(subtitle)

        self.conversation_chat = QTextBrowser()
        layout.addWidget(self.conversation_chat, 1)

        composer = QFrame()
        composer.setObjectName("composer")
        row = QHBoxLayout(composer)
        row.setContentsMargins(8, 3, 8, 3)

        self.conversation_mic_btn = QPushButton("●")
        self.conversation_mic_btn.setObjectName("mic")
        self.conversation_mic_btn.clicked.connect(self.toggle_voice)
        row.addWidget(self.conversation_mic_btn)

        self.conversation_input = QLineEdit()
        self.conversation_input.setPlaceholderText("Continue the conversation…")
        self.conversation_input.returnPressed.connect(
            lambda: self.submit(self.conversation_input)
        )
        row.addWidget(self.conversation_input, 1)

        send_btn = QPushButton("↑")
        send_btn.setObjectName("send")
        send_btn.clicked.connect(lambda _checked=False: self.submit(self.conversation_input))
        row.addWidget(send_btn)
        layout.addWidget(composer)
        return page

    def _card(self, title, value, detail=""):
        frame = QFrame()
        frame.setObjectName("card")
        layout = QVBoxLayout(frame)
        label = QLabel(title)
        label.setObjectName("muted")
        value_label = QLabel(str(value))
        value_label.setStyleSheet("font-size:25px;font-weight:650")
        layout.addWidget(label)
        layout.addWidget(value_label)
        if detail:
            detail_label = QLabel(detail)
            detail_label.setObjectName("muted")
            detail_label.setWordWrap(True)
            layout.addWidget(detail_label)
        return frame

    def _memory_content(self, layout):
        graph = self._graph()
        grid = QGridLayout()
        grid.addWidget(
            self._card("Memory", len(graph.get("nodes", [])), "Second Brain objects"),
            0,
            0,
        )
        grid.addWidget(
            self._card(
                "Relationships",
                len(graph.get("edges", [])),
                "Graph connections between memories",
            ),
            0,
            1,
        )
        layout.addLayout(grid)

        button = QPushButton("Open Memory — Ambient / Graph / Tree / Detail")
        button.setObjectName("navAction")
        button.clicked.connect(self.open_memory)
        layout.addWidget(button)

    def _knowledge_content(self, layout):
        graph = self._graph()
        integrations = self.runtime.get("integrations")
        linked = integrations.list() if integrations and hasattr(integrations, "list") else []
        grid = QGridLayout()
        grid.addWidget(
            self._card(
                "Connected sources",
                len(linked),
                "External knowledge sources available to Vishnu",
            ),
            0,
            0,
        )
        grid.addWidget(
            self._card(
                "Memory links",
                len(graph.get("edges", [])),
                "Knowledge stays distinct from personal memory",
            ),
            0,
            1,
        )
        layout.addLayout(grid)

    def _activities_content(self, layout):
        automations = self.runtime.get("automations")
        rows = automations.list() if automations and hasattr(automations, "list") else []
        running = sum(1 for item in rows if item.get("enabled"))
        handled = sum(1 for item in rows if item.get("last_run_at"))
        grid = QGridLayout()
        grid.addWidget(self._card("Running", running, "Active automated work"), 0, 0)
        grid.addWidget(self._card("Completed", handled, "Work handled for you"), 0, 1)
        layout.addLayout(grid)

    def _inbox_content(self, layout):
        """Show pending governed approvals from the existing approval authority.

        This is a projection only: approval/rejection still goes through the
        executor, which enforces the original parameter, device, session,
        reauthentication, and security-epoch bindings.
        """
        intro = QLabel(
            "Decisions waiting for you. Each approval stays bound to its original action and security context."
        )
        intro.setObjectName("muted")
        intro.setWordWrap(True)
        layout.addWidget(intro)

        refresh = QPushButton("Refresh approvals")
        refresh.setObjectName("navAction")
        refresh.clicked.connect(self._refresh_inbox)
        layout.addWidget(refresh)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        rows = QWidget()
        self.inbox_rows = QVBoxLayout(rows)
        self.inbox_rows.setSpacing(8)
        scroll.setWidget(rows)
        layout.addWidget(scroll, 1)
        self._refresh_inbox()

    def _refresh_inbox(self):
        rows_layout = getattr(self, "inbox_rows", None)
        if rows_layout is None:
            return
        while rows_layout.count():
            item = rows_layout.takeAt(0)
            widget = item.widget()
            if widget is not None:
                widget.deleteLater()

        approvals = getattr(self.executor, "approvals", None)
        approvals_available = False
        if approvals is None or not hasattr(approvals, "list_pending"):
            label = QLabel("The approval queue is unavailable in this runtime.")
            label.setObjectName("muted")
            rows_layout.addWidget(label)
            pending = []
        else:
            try:
                pending = approvals.list_pending(owner_id="owner")
                approvals_available = True
            except Exception as exc:
                label = QLabel(f"Could not load approvals: {type(exc).__name__}")
                label.setObjectName("muted")
                rows_layout.addWidget(label)
                pending = []
        if approvals_available and not pending:
            label = QLabel("You’re all caught up. No pending approvals.")
            label.setObjectName("muted")
            rows_layout.addWidget(label)

        for approval in pending:
            card = QFrame()
            card.setObjectName("card")
            card_layout = QVBoxLayout(card)
            action = QLabel(str(approval.get("action") or "Governed action"))
            action.setStyleSheet("font-weight:650;font-size:16px")
            action.setWordWrap(True)
            card_layout.addWidget(action)
            destination = str(approval.get("destination") or "No destination supplied")
            detail = QLabel(
                f"Destination: {destination}\n"
                f"Data: {approval.get('data_classification', 'internal')} · "
                f"Expires: {time.strftime('%Y-%m-%d %H:%M', time.localtime(float(approval.get('expires_at') or 0)))}"
            )
            detail.setObjectName("muted")
            detail.setWordWrap(True)
            card_layout.addWidget(detail)
            buttons = QHBoxLayout()
            approve = QPushButton("Approve once…")
            approve.setObjectName("navAction")
            approve.setAccessibleName(f"Approve once: {approval.get('action', 'governed action')}")
            approve.clicked.connect(
                lambda _checked=False, item=dict(approval): self._decide_inbox_approval(item, True)
            )
            decline = QPushButton("Decline")
            decline.setObjectName("navAction")
            decline.setAccessibleName(f"Decline: {approval.get('action', 'governed action')}")
            decline.clicked.connect(
                lambda _checked=False, item=dict(approval): self._decide_inbox_approval(item, False)
            )
            buttons.addWidget(approve)
            buttons.addWidget(decline)
            card_layout.addLayout(buttons)
            rows_layout.addWidget(card)

        attention_service = self.runtime.get("work_attention_service")
        if attention_service is not None:
            heading = QLabel("Work needing attention")
            heading.setStyleSheet("font-size:19px;font-weight:650")
            rows_layout.addWidget(heading)
            try:
                snapshot = attention_service.summary(owner_id="owner", limit=100)
                attention_items = [
                    dict(item)
                    for item in snapshot.get("items") or []
                    if item.get("kind") != "approval_required"
                ]
            except Exception as exc:
                label = QLabel(f"Work attention is unavailable: {type(exc).__name__}")
                label.setObjectName("muted")
                rows_layout.addWidget(label)
                return
            if not attention_items:
                label = QLabel("No blocked, recovery, verification, or review items need attention.")
                label.setObjectName("muted")
                rows_layout.addWidget(label)
            for item in attention_items:
                card = QFrame()
                card.setObjectName("card")
                card_layout = QVBoxLayout(card)
                title = QLabel(str(item.get("title") or "Work needs attention"))
                title.setStyleSheet("font-weight:650;font-size:15px")
                title.setWordWrap(True)
                card_layout.addWidget(title)
                project = str(item.get("project_name") or "Vishnu Work")
                summary_text = str(item.get("summary") or "")
                reason = str(item.get("reason") or "")
                details = QLabel(
                    f"{project} · {item.get('severity', 'attention')}\n"
                    f"{summary_text}\n{reason}"
                )
                details.setObjectName("muted")
                details.setWordWrap(True)
                card_layout.addWidget(details)
                inspect = QPushButton("Discuss this with Vishnu")
                inspect.setObjectName("navAction")
                inspect.clicked.connect(
                    lambda _checked=False, row=dict(item): self._open_attention_detail(row)
                )
                card_layout.addWidget(inspect)
                rows_layout.addWidget(card)

    def _open_attention_detail(self, item):
        from server.work_order_detail_api import WorkOrderDetailService
        from ui.work_detail_panel import WorkDetailDialog

        project_id = str(item.get("project_id") or "")
        plan_id = str(item.get("plan_id") or "")
        work_order_id = str(item.get("work_order_id") or "")
        autonomy = self.runtime.get("advanced_autonomy")
        store = self.runtime.get("base_project_store") or self.runtime.get("project_store")
        if not all((project_id, plan_id, work_order_id)) or autonomy is None or store is None:
            QMessageBox.information(self, "Work details", "A canonical Work detail is not available for this item.")
            return False
        try:
            work_plan = autonomy.work_plan(plan_id, owner_id="owner")
            task_id = None
            for order in work_plan.get("work_orders") or []:
                if str(order.get("id") or "") != work_order_id:
                    continue
                metadata = ((order.get("resource_scope") or {}).get("metadata") or {})
                task_id = str(metadata.get("p10_task_id") or order.get("project_task_id") or "") or None
                break
            if task_id is None:
                raise KeyError("work task not found")
            detail = WorkOrderDetailService(self.runtime, store).detail(project_id, plan_id, task_id)
        except Exception as exc:
            QMessageBox.warning(self, "Work details", f"Could not load canonical Work details: {type(exc).__name__}")
            return False

        page = getattr(self, "pages", {}).get("Work Detail")
        if page is not None and callable(getattr(page, "show_detail", None)):
            current = str(getattr(self, "current_page", "Live Work"))
            page.show_detail(detail, return_page=current if current != "Work Detail" else "Live Work")
            self._show_page("Work Detail")
            return True
        # Preserve the modal fallback for focused callers that do not own the
        # MainWindow stack (for example, a standalone owner notification host).
        WorkDetailDialog(detail, self).exec()
        return True

    def open_work_detail(self, project_id, plan_id, work_order_id):
        """Open a canonical WorkOrder by stable IDs in the persistent detail page."""
        return self._open_attention_detail({
            "project_id": str(project_id or ""),
            "plan_id": str(plan_id or ""),
            "work_order_id": str(work_order_id or ""),
        })

    def _open_activity_related(self, kind, identifier):
        """Navigate from a safe Activity detail to its canonical related entity."""
        value = str(identifier or '').strip()
        if not value:
            return False
        try:
            if kind == 'project':
                self._show_page('Projects')
                page = self.pages.get('Projects')
                return bool(page and page.open_project(value))
            if kind == 'conversation':
                self._open_conversation_thread(value)
                return True
            if kind == 'knowledge':
                self._show_page('Knowledge')
                page = self.pages.get('Knowledge')
                return bool(page and page.open_source(value))
            if kind == 'integration':
                self._show_page('Apps & Tools')
                page = self.pages.get('Apps & Tools')
                return bool(page and page.open_app(value))
            if kind == 'memory':
                panel = MemoryPanel(self.memory, self)
                if not panel.open_memory(value):
                    return False
                panel.exec()
                return True
            if kind == 'task':
                self._show_page('Today')
                page = self.pages.get('Today')
                return bool(page and page.open_item(value))
            if kind == 'work':
                work_store = self.runtime.get('canonical_work_store')
                order = work_store.get_order(value) if work_store is not None else None
                if order is None or not order.project_id:
                    return False
                return bool(self.open_work_detail(order.project_id, order.plan_id, order.id))
            return False
        except Exception as exc:
            page = self.pages.get('Activities')
            if page and hasattr(page, 'status'):
                page.status.setText(f'The related {str(kind).title()} is unavailable ({type(exc).__name__}).')
            return False

    def _open_security_history_related(self, kind, identifier):
        """Open an allowlisted canonical record linked from a security event."""
        value = str(identifier or '').strip()
        if not value or len(value) > 200:
            return False
        try:
            if kind == 'device':
                DeviceDetailDialog(self.runtime, value, self).exec()
                return True
            if kind == 'approval':
                self._show_page('Approvals')
                page = self.pages.get('Approvals')
                opened = bool(page and page.open_approval(value))
                if not opened:
                    history = self.pages.get('Security history')
                    if history and hasattr(history, 'status'):
                        history.status.setText('The related approval is unavailable.')
                return opened
            if kind in {'project', 'conversation', 'knowledge', 'memory', 'task', 'integration', 'work'}:
                opened = bool(self._open_activity_related(kind, value))
                if not opened:
                    page = self.pages.get('Security history')
                    if page and hasattr(page, 'status'):
                        page.status.setText(f'The related {str(kind).title()} is unavailable.')
                return opened
            return False
        except Exception as exc:
            page = self.pages.get('Security history')
            if page and hasattr(page, 'status'):
                page.status.setText(f'The related trusted device is unavailable ({type(exc).__name__}).')
            return False

    def _open_conversation_thread(self, thread_id):
        continuity = self.runtime.get('continuity')
        if continuity is None:
            raise RuntimeError('conversation continuity is unavailable')
        thread = continuity.thread(str(thread_id))
        if not thread or thread.get('closed_at'):
            raise KeyError('conversation is unavailable or archived')
        continuity.set_active('desktop', thread['id'])
        self.runtime['active_desktop_conversation_id'] = thread['id']
        self.conversation_chat.clear()
        for event in continuity.events_for_thread(thread['id'], limit=1000):
            payload = event.get('payload') or {}
            kind = str(event.get('kind') or '')
            if kind == 'user_message':
                self._append_chat('You', payload.get('text'))
            elif kind == 'assistant_message':
                self._append_chat('AI', payload.get('text'))
            elif kind == 'approval_rejected':
                self._append_chat('Approval declined', payload.get('text') or 'The requested action was declined.')
            elif kind == 'handoff':
                self._append_chat('Conversation activity', 'This conversation was handed off to another device.')
            else:
                label = kind.replace('_', ' ').replace('.', ' ').strip().title() or 'Saved event'
                self._append_chat('Conversation activity', f'{label} event')
        self._show_page('Conversation')

    def _on_conversation_deleted(self, thread_id):
        if self.runtime.get('active_desktop_conversation_id') != str(thread_id):
            return
        self.runtime.pop('active_desktop_conversation_id', None)
        self.conversation_chat.clear()

    def _decide_inbox_approval(self, approval, allow):
        action = str(approval.get("action") or "this action")
        if allow:
            choice = QMessageBox.question(
                self,
                "Approve once",
                f"Allow {action} to run once with its originally approved parameters?",
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            )
            if choice != QMessageBox.StandardButton.Yes:
                return
            self._run(lambda: self.executor.approve(approval["approval_id"]))
        else:
            choice = QMessageBox.question(
                self,
                "Decline action",
                f"Decline the pending {action} action?",
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            )
            if choice != QMessageBox.StandardButton.Yes:
                return
            self._run(lambda: self.executor.reject(approval["approval_id"]))

    def _dashboard_content(self, layout):
        graph = self._graph()
        telemetry = self.runtime.get("telemetry")
        snapshot = telemetry.snapshot() if telemetry else {"metrics": {}, "counters": {}}
        grid = QGridLayout()
        grid.addWidget(
            self._card("Second Brain", len(graph.get("nodes", [])), "memory nodes"),
            0,
            0,
        )
        grid.addWidget(
            self._card("Devices", self._device_count(), "registered identities"),
            0,
            1,
        )
        grid.addWidget(
            self._card(
                "Voice",
                "Ready" if self.runtime.get("voice") else "Unavailable",
                "Realtime + fallback runtime",
            ),
            1,
            0,
        )
        grid.addWidget(
            self._card(
                "Security",
                "Enforced",
                "permissions · approvals · vault · audit · device trust",
            ),
            1,
            1,
        )
        grid.addWidget(
            self._card(
                "Local telemetry",
                len(snapshot.get("metrics", {})),
                "timed operations; never uploaded",
            ),
            2,
            0,
        )
        grid.addWidget(
            self._card(
                "Recovery",
                "Ready" if self.runtime.get("backups") else "Unavailable",
                "integrity-checked backup/restore",
            ),
            2,
            1,
        )
        layout.addLayout(grid)

        button = QPushButton("Open Detailed Control Dashboard")
        button.setObjectName("navAction")
        button.clicked.connect(self.open_control)
        layout.addWidget(button)

    def open_capability_manager(self):
        base = self.runtime.get("cloud_url") or self.CLOUD_URL
        try:
            NativeCapabilityManager(str(base), self).exec()
        except Exception as exc:
            QMessageBox.warning(self, "Universal Capabilities", str(exc))

    def _subtitle(self, name):
        return {
            "Memory": "Your personal context, relationships and recall surfaces.",
            "Knowledge": "Documents, research, files and connected information Vishnu can retrieve.",
            "Today": "Your saved everyday tasks and reminders in one place.",
            "Live Work": "Inspect governed WorkOrders across your Projects.",
            "Projects": "Organize sustained work, plans, files, approvals, and project activity.",
            "Workspaces": "Organize Projects and saved views into owner-scoped spaces.",
            "Automations": "Inspect saved workflows, their schedules, and recent runs.",
            "Updates & Release": "Inspect installed build and governed release status.",
            "About & Notices": "Product, version, license, privacy, security, and notice information.",
            "Agent Workforce": "Inspect specialist agents and project team allocations.",
            "Conversations": "Find, organize, and resume saved conversation threads.",
            "Activities": "What Vishnu has done, is doing, or needs from you.",
            "Inbox": "Review owner decisions that are waiting for you.",
            "Dashboard": "Overview and system evidence without turning Home into a dashboard.",
            "Apps & Tools": "Capabilities behind Vishnu for visibility, configuration and manual control.",
            "Settings": "Control Vishnu, identity, privacy, permissions, devices and models.",
            "Security": "Review owner sign-in, trusted devices, recovery, and recent security events.",
        }[name]

    def _open_workspace_project(self, project_id):
        self._show_page("Projects")
        page = self.pages.get("Projects")
        if page is None or not callable(getattr(page, "open_project", None)):
            return False
        return bool(page.open_project(str(project_id)))

    def _open_workspace_agents(self):
        self._show_page("Agent Workforce")
        return "Agent Workforce" in self.pages

    def _open_workspace_product(self, product_id):
        from ui.products_panel import ProductDetailDialog
        products = self.runtime.get("products") or self.runtime.get("product_store")
        if products is None:
            from core.config import settings
            from products.store import ProductStore
            products = ProductStore(settings.data_dir / "products.sqlite3")
            self.runtime["products"] = products
        product_id = str(product_id)
        product = products.get(product_id)
        if not product or product.get("status") == "archived":
            return False
        ProductDetailDialog(products, product_id, self).exec()
        return True

    def _show_page(self, name, close_menu=True):
        if name not in self.pages:
            return
        self.current_page = name
        self.stack.setCurrentWidget(self.pages[name])
        self.dashboard_btn.setChecked(name == "Dashboard")
        for target, button in self.menu_buttons.items():
            button.setChecked(target == name)
        if close_menu:
            self._close_main_menu()
        if name == "Home":
            self._refresh_home_indicators()
        elif name == "Today":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Activities":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Workspaces":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Security history":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Approvals":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Live Work":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Apps & Tools":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Security":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Automations":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Agent Workforce":
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name in {"Updates & Release", "About & Notices"}:
            page = self.pages.get(name)
            if page and hasattr(page, "refresh"):
                page.refresh()
        elif name == "Inbox":
            self._refresh_inbox()

    def _graph(self):
        try:
            return self.memory.graph()
        except Exception:
            second_brain = self.runtime.get("second_brain")
            if second_brain and hasattr(second_brain, "graph"):
                try:
                    return second_brain.graph()
                except Exception:
                    pass
        return {"nodes": [], "edges": []}

    def _memory_count(self):
        return len(self._graph().get("nodes", []))

    def _device_count(self):
        registry = self.runtime.get("device_registry")
        return len(registry.list()) if registry and hasattr(registry, "list") else 0

    def _context_count(self):
        count = self._device_count()
        integrations = self.runtime.get("integrations")
        if integrations and hasattr(integrations, "list"):
            try:
                count += len(integrations.list())
            except Exception:
                pass
        if self.pending_text:
            count += 1
        return count

    def _activity_count(self):
        automations = self.runtime.get("automations")
        if not automations or not hasattr(automations, "list"):
            return 0
        try:
            return sum(1 for item in automations.list() if item.get("last_run_at"))
        except Exception:
            return 0

    def _refresh_home_indicators(self):
        if hasattr(self, "memory_indicator"):
            self.memory_indicator.setText(f"Memory · {self._memory_count():02d}")
        if hasattr(self, "context_indicator"):
            self.context_indicator.setText(f"Context · {self._context_count():02d}")
        if hasattr(self, "activity_indicator"):
            self.activity_indicator.setText(f"Activity · {self._activity_count():02d}")

    def open_memory(self):
        MemoryPanel(self.memory, self).exec()

    def open_cloud(self):
        """Open the shared cloud surface in the system browser.

        Browser handoff preserves Google authentication, secure device cookies,
        microphone permissions and cross-device conversation continuity.
        """
        target = os.getenv("VISHNU_WEB_APP_URL", "").strip() or self.runtime.get("cloud_url") or self.CLOUD_URL
        if not os.getenv("VISHNU_WEB_APP_URL", "").strip() and settings.control_server_enabled:
            host = "127.0.0.1" if settings.control_server_host in {"0.0.0.0", "::"} else settings.control_server_host
            target = f"http://{host}:{settings.control_server_port}/web/"
        if not QDesktopServices.openUrl(QUrl(target)):
            QMessageBox.warning(
                self,
                "Vishnu cloud",
                f"Could not open your browser. Open this address manually:\n{target}",
            )

    def open_connector_settings(self, connector_id):
        """Continue account consent in the authenticated Vishnu Web surface."""
        from ui.apps_tools_panel import connector_settings_url

        target = os.getenv('VISHNU_WEB_APP_URL', '').strip() or self.runtime.get('cloud_url') or self.CLOUD_URL
        if not os.getenv('VISHNU_WEB_APP_URL', '').strip() and settings.control_server_enabled:
            host = '127.0.0.1' if settings.control_server_host in {'0.0.0.0', '::'} else settings.control_server_host
            target = f'http://{host}:{settings.control_server_port}/web/'
        try:
            target = connector_settings_url(target, connector_id)
        except ValueError as exc:
            QMessageBox.warning(self, 'Connected Apps', str(exc))
            return False
        if not QDesktopServices.openUrl(QUrl(target)):
            QMessageBox.warning(self, 'Connected Apps', f'Could not open your browser. Open this address manually:\n{target}')
            return False
        return True

    def open_control(self):
        if self.runtime:
            ControlPanel(self.runtime, self).exec()

    def open_settings(self):
        if self.runtime:
            SettingsPanel(self.runtime, self).exec()

    def apply_appearance_preferences(self):
        """Apply saved desktop presentation choices to this window and its pages."""
        base_stylesheet = getattr(self, '_base_stylesheet', None)
        if base_stylesheet is None:
            base_stylesheet = self.styleSheet()
        prefs = self.runtime.get('preferences') if self.runtime else None
        self.setStyleSheet(base_stylesheet + stylesheet_for_preferences(prefs))

    def open_storage_settings(self):
        if not self.runtime:
            return
        try:
            from ui.storage_settings_dialog import StorageSettingsDialog
            StorageSettingsDialog(self.runtime, self).exec()
        except Exception as exc:
            QMessageBox.warning(self, 'Data & Storage', f'Could not open storage settings: {type(exc).__name__}')

    def _open_settings_panel_dialog(self, title, panel_type):
        if not self.runtime:
            return
        try:
            dialog = QDialog(self)
            dialog.setWindowTitle(title)
            fit_window_to_screen(dialog, preferred=(820, 820))
            layout = QVBoxLayout(dialog)
            layout.setContentsMargins(0, 0, 0, 0)
            layout.addWidget(panel_type(self.runtime, dialog))
            dialog.exec()
        except Exception as exc:
            QMessageBox.warning(self, title, f'Could not open this settings area: {type(exc).__name__}')

    def open_locale_settings(self):
        from ui.locale_settings_panel import LocaleSettingsPanel
        self._open_settings_panel_dialog('Language & Region', LocaleSettingsPanel)

    def open_notifications_settings(self):
        from ui.notifications_settings_panel import NotificationsSettingsPanel
        self._open_settings_panel_dialog('Notifications', NotificationsSettingsPanel)

    def _update_voice_buttons(self):
        label = "■" if self.voice_running else "●"
        accessible = "Stop voice" if self.voice_running else "Start voice"
        for attr in ("mic_btn", "conversation_mic_btn"):
            button = getattr(self, attr, None)
            if button:
                button.setText(label)
                button.setAccessibleName(accessible)
                button.setChecked(self.voice_running)

    def toggle_voice(self):
        voice = self.runtime.get("voice")
        if not voice:
            return
        running = bool(getattr(voice, "running", self.voice_running))
        if running:
            voice.stop()
        else:
            voice.start()
        self.voice_running = bool(getattr(voice, "running", not running))
        self._set_state("active" if self.voice_running else "idle")
        self._update_voice_buttons()

    def _set_state(self, state):
        normalized = PulseWidget.normalize_state(state)
        label, hint = self.STATE_COPY.get(normalized, self.STATE_COPY["idle"])
        self.state.setText(label)
        self.state_hint.setText(hint)
        self.pulse.set_state(normalized)
        if normalized == "approval":
            self.needs_label.setText("Your approval is required")
            self.needs_label.setVisible(True)
        elif normalized != "error":
            self.needs_label.setVisible(False)
        self._refresh_home_indicators()

    def on_state(self, event):
        self._set_state(event.get("state", "idle"))

    def _on_voice_transcript(self, event):
        text = event.get("text", "")
        if text:
            self._set_state("listening")
            self._append_chat("You", text)

    def _on_voice_reply(self, event):
        text = event.get("text", "")
        if text:
            self._append_chat("AI", text)
            self._set_state("speaking")
            QTimer.singleShot(1000, lambda: self._set_state("idle"))

    def _on_voice_wake(self, event):
        self._append_chat(
            "System",
            f"Wake phrase detected: {event.get('phrase', 'Hey Personal')}",
        )

    def _on_voice_session_stopped(self, event):
        self.voice_running = False
        self._update_voice_buttons()

    def _append_chat(self, who, text):
        if not text:
            return
        safe_who = html.escape(str(who))
        safe_text = html.escape(str(text)).replace("\n", "<br>")
        block = (
            f'<div style="margin:4px 0 8px 0;">'
            f'<span style="color:#71838d;font-size:11px;">{safe_who}</span><br>'
            f'<span style="color:#d8e2e6;">{safe_text}</span></div>'
        )
        if hasattr(self, "chat"):
            self.chat.append(block)
            self.chat.setVisible(True)
        if hasattr(self, "conversation_chat"):
            self.conversation_chat.append(block)

    def submit(self, source=None):
        field = source if isinstance(source, QLineEdit) else self.input
        text = field.text().strip()
        if not text:
            return
        field.clear()
        self.pending_text = text
        self._append_chat("You", text)
        self._set_state("listening")
        QTimer.singleShot(
            180,
            lambda: self._set_state("thinking")
            if self.worker and self.worker.isRunning()
            else None,
        )
        self._run(lambda: self.executor.chat(text))

    def _run(self, fn):
        self.worker = Worker(fn)
        self.worker.done.connect(self.answer)
        self.worker.failed.connect(self.error)
        self.worker.start()

    def answer(self, text):
        self._append_chat("AI", text)
        self.pending_text = None
        if self.current_page == "Inbox":
            self._refresh_inbox()
        self._set_state("speaking")
        QTimer.singleShot(1100, lambda: self._set_state("idle"))

    def error(self, exc):
        if isinstance(exc, ConfirmationRequired):
            self._set_state("approval")
            choice = QMessageBox.question(
                self,
                "Approve once",
                (
                    "Vishnu wants to run:\n\n"
                    f"{exc.tool_name}\n{exc.description}\n{exc.parameters}\n\n"
                    "This approval is one-use and bound to these exact parameters. Allow it?"
                ),
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            )
            if choice == QMessageBox.StandardButton.Yes:
                approval_id = exc.approval_id
                self.pending_text = None
                self._set_state("acting")
                self._run(lambda: self.executor.approve(approval_id))
                return
            self.executor.reject(exc.approval_id)
            self._append_chat("AI", "Action cancelled.")
            self.pending_text = None
            self._set_state("idle")
            return

        self._append_chat("Error", str(exc))
        self.pending_text = None
        self.needs_label.setText("Something interrupted the request")
        self.needs_label.setVisible(True)
        self._set_state("error")
        QTimer.singleShot(
            1800,
            lambda: (
                self.needs_label.setVisible(False),
                self._set_state("idle"),
            ),
        )


    def closeEvent(self, event):
        for unsubscribe in getattr(self, "_event_unsubscribers", []):
            try:
                unsubscribe()
            except Exception:
                pass
        self._event_unsubscribers = []
        super().closeEvent(event)
