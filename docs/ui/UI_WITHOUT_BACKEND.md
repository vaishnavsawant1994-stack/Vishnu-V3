# UI Without Backend / Disconnected / Placeholder Audit

**Baseline:** `4ec735de327f2bab6dccb774e2a9c28ef4fc44af`

## Result

No required canonical screen was conclusively proven presentation-only or disconnected in this source pass. That is a deliberately narrow claim: this environment did not execute every click, mutation, refresh and restart, so untested controls remain `NOT VERIFIED` rather than being declared good or broken.

### Today (ACT-001)

Desktop navigation now includes a Today page backed by the canonical `EverydayIntelligence.items(status='all')` store. It shows persisted tasks and reminders with working refresh, Complete, Snooze one hour, timezone-aware Reschedule, and confirmed Cancel actions; `test_desktop_today_panel.py` verifies the persisted lifecycle changes, including refusal on a declined confirmation and timezone-preserving reschedule. Item details now expose related memory references and route **Open related memory** through the same canonical memory lookup used by Activities. Other source-item continuation, visual/accessibility qualification, and native parity remain open.

### Activities (ACT-002)

Desktop Activities reads saved events through `ActivitiesProjection`, with category/status/time/search plus exact Project/system filters, cursor-based Load more, and read-only correlated detail. Safe source actions open canonical Projects, Conversations, Knowledge sources, Memories and saved Today items after lookup. Focused tests cover filters, redaction, cursor behavior, callback routing, and unavailable Today items. Exact-SHA visual/accessibility qualification and verification of the full event-source set remain open.

### Security History (SEC-003)

The dedicated desktop Security history route now reads `SecurityHistoryProjection`, with category/status/time/search filters and safe read-only details. Tests verify it filters to security categories and redacts a seeded API key. The latest-200 bound, missing device/session context, related-entity navigation, full event-source acceptance, and visual/accessibility qualification remain open.

### Approvals Center (APR-001)

Desktop has a dedicated Approvals destination backed by `ApprovalsProjection`; it shows bounded safe metadata and delegates decisions to the existing confirmed executor path. The broader Inbox continues to aggregate approvals and work attention. Tests cover safe destination redaction and metadata display; full decision reload/error and external operation outcomes remain unverified.

### Apps & Tools (APP-001 / APP-002)

Desktop now has a searchable Integrations, Tools, and Extensions catalogue. Integration and tool details come from `AppsToolsProjection`; extension metadata is bounded and sanitized. Service details render safe connection and credential status, scope reasons, capabilities, and recent lifecycle events in labeled, scrollable sections; credentials remain excluded. A selected service can open its account settings in the authenticated Vishnu Web connector screen through a connector-ID-only URL. The separate Universal Capabilities Manager continues to handle API/MCP capabilities. The connector dialog now supports owner-reviewed optional OAuth scopes through the manifest-allowlisted route. Browser fixtures and focused tests qualify the UI-to-route handoff; real provider consent/token exchange, live extension management, visual/accessibility qualification, and full runtime parity remain open; these screens are still PARTIAL.

### Settings Hub (SET-001)

Desktop Settings now shows 20 categories and routes sections to existing preferences, owner controls, storage, Workspaces, or product pages. Language & Region persists regional display choices in the existing local Preferences store, and Notifications persists event/channel/quiet-hours/summary settings through `NotificationService`. English remains the only fully supported interface language; product-update delivery and push stay disabled when their backends are unavailable. Focused offscreen tests verify persistence and section callbacks. Multiple preference groups still share the existing long dialog, consistent application of locale choices across desktop views remains open, and visual/accessibility acceptance is incomplete.

Notification delivery now maps canonical approval-required/recovery and trusted-device/recovery/revocation/emergency-stop events to generic `needs_review`, `blocked_work`, or `security_alerts` records. The preference category is exposed consistently in PWA and desktop settings; payload text and credentials are not copied into notification text. A loopback-only Direct Home browser journey verified the new category is supported, enabled by default, and remains compatible with preference save/reload. Full event coverage and configured native push are still open.

### Security Overview (SEC-001)

Desktop now has a dedicated security summary over owner sign-in methods, trusted-device totals, recovery artifact counts, vault service presence, emergency-stop status, and recent redacted security history. Its navigation buttons open existing owner controls, recovery settings, and Security History; the summary itself does not mutate security state. Focused tests verify that device/passkey identifiers and credential-like data do not enter the projection. Session-management parity, verified restore readiness, full security-event coverage, and visual/accessibility acceptance remain open.

## Confirmed non-defects

### PWA preview/demo datasets

`pwa/reference-pages.js` and project/product preview code can render sample records in explicit preview/demo mode. The UI labels these as sample/preview records and states that they are not saved to the owner account. Normal mode uses real API calls. These are developer/product preview facilities, not normal-production fake data.

### Desktop Owner Control Center JSON/text projections

`ui/control_panel.py` renders several runtime projections as plain JSON/text. Those views are connected to runtime authorities, so they are not fake. They are **product-quality partial UI**: useful diagnostics that should be redesigned where they remain owner-facing, rather than classified as disconnected.

## Defect candidates requiring executable confirmation

### PWA Live Work and Workflows navigation

Resolved on 2026-11-16 in the PWA shell: its desktop-width navigation exposes separate `Live work` and `Workflows` entries. `direct_home_main_modules_browser.mjs` clicks both controls, verifies that Live Work requests `/work/summary`, that Workflows requests `/workflows`, and that they render distinct `work` and `workflows` route titles. On a phone viewport, the drawer opens Live Work, the Live Work page provides in-page Workflows navigation, and the Workflows mobile menu returns to Home. The Qt desktop app now also has a dedicated Live Work page backed by the canonical read-only projection; `test_desktop_work_panel.py` verifies filters and detail navigation. Remaining visual, full lifecycle, and approval acceptance is tracked in `UI_SCREEN_INVENTORY.md`.

### Sensorium Status & Providers (SEN-002)

PWA Settings → Advanced displays canonical provider profiles, saved evidence summaries, record count, and the explicit live-availability boundary from `/web/api/about/sensorium/status`. Desktop Owner Controls now has a matching read-only Sensorium tab backed by the same saved `NativeDeviceLab` store; `test_desktop_sensorium_projection.py` verifies saved evidence and the no-device-authority flags. Live hardware, physical-device qualification, visual parity, and native qualification remain open.

### UI demo gates

Verified on 2026-11-16 in `reference_pages_browser.mjs`: preview-only workflow create/run/pause, Today add, Memory add, Knowledge add, and New Chat controls produce preview notices, open no writable workflow form, create no conversation, and make zero mutating API calls. The main application separately labels the project preview and marks its project actions as preview-only. This does not qualify every preview action in every module or prove preview-mode persistence isolation repository-wide.

### Optimistic UI / persistence

Settings, device permissions, provider configuration, project mutations, workflow controls and destructive actions must be exercised as:

`UI → API/runtime → storage → reload/restart → same canonical state`.

Static source cannot prove that every optimistic update rolls back on failure or that every returned error is rendered.

### Skills Lab Core approval handoff

Resolved for owner review routing on 2026-11-17: when the attached Core executor pauses a governed Skills Lab request with its canonical `ConfirmationRequired`, the API now returns HTTP 202 and safe approval metadata without echoing proposed parameters. The Lab presents the pending-approval state and opens the existing Attention/Approvals view. Browser verification exposed and fixed the Timeline drawer sitting behind the fixed top toolbar, which prevented its close control from receiving a click. An API integration test now confirms the actual DurableAgentExecutor creates a pending record bound to the owner’s device and session. Isolated loopback browser checks cover handoff, filter selection, close behavior and module navigation. The actual approved dispatch and external outcome remain governed by Core and are not qualified by this UI handoff test.

## TODO/no-op scan boundary

### Portable Intelligence specialist binding — 2026-11-21

The specialist binding form now exposes accessible names for role and task domain, disables **Bind** when there is no production-active trained model or the required role/model selection is incomplete, and reports the model and recent owner-verification prerequisites in a live status message. A server rejection is also shown in the page. The browser journey covers the no-active-model state, reserved `general` role, active-model selection, and the canonical bind request. `node tests/portable_intelligence_ui_browser.mjs` passed; the API, registry, and UI suite passed **16 tests**. Existing server-side fresh-owner verification and production-active checkpoint validation remain authoritative. This repairs the form's unavailable-state feedback; it does not create or promote specialist models or claim production adapter activation.

The first Product Truth audit generated static API/feature inventories but did not perform a framework-native full UI callback graph. This campaign traced the high-value surfaces and active navigation. A future repeatable scanner should map:

- HTML/button/Compose/SwiftUI/PyQt action nodes;
- handler/callback symbol;
- API/runtime mutation;
- persistence authority;
- success/error presentation;
- reachability from app shell.

Until that executable/static callback graph exists, this report intentionally does **not** claim there are zero no-op controls repository-wide.

### Native desktop control map (2026-11-18)

Added the repeatable static scanner `scripts/audit_native_desktop_controls.py` and generated `NATIVE_DESKTOP_CONTROL_INVENTORY.json`. The refreshed scan finds 329 Qt control-construction call sites across `ui/*.py`, including 159 button call sites; all 159 have a same-method signal connection. A call in a loop is counted once, so this is not a runtime control count. Wiring does not prove that every callback reaches a canonical authority, persists, survives reload, is reachable from the shell, or works visually. It does not cover PWA/HTML, Android, iOS, or controls constructed indirectly. The scan surfaced two no-handler setup links. The Privacy link now opens the existing privacy choice step during Create setup and gives a clear route from the welcome screen. Accessibility now opens and saves the existing Reduce motion and High contrast preferences. `tests/test_first_run_wizard_accessibility.py` verifies those user-visible flows. The current inventory includes the desktop Automation, Apps & Tools, Settings, Locale, Notifications, Security Overview, Workspaces, project metadata editor, Discussions, and Project Chat surfaces; focused behavior checks cover the tested actions and projections.

### Direct Home PWA visible-control maps (2026-11-18)

Fresh isolated loopback Direct Home browser runs regenerated `DIRECT_HOME_VISIBLE_CONTROL_INVENTORY_2026-11-18.json` and `DIRECT_HOME_SECONDARY_ROUTE_CONTROLS_2026-11-18.json`. At 1440×1000 they cover 18 primary modules (303 visible-control observations, 275 buttons) and 29 secondary route families (780 observations, 704 buttons), including every Settings subsection. Both scans found zero visible controls without an accessible name. Models & Intelligence records 26 visible controls, including 23 buttons.

These are route-and-state-limited snapshots. Counts are observations across different pages, not unique repository-wide controls. They do not enumerate hidden dialogs or mobile-only controls, and do not prove click handlers, authority checks, persistence, success/error states or canonical outcomes. Native desktop has a separate source scanner; Android and iOS are not covered by these PWA reports.

### Direct Home PWA current runtime follow-up (2026-11-27)

Using a fresh isolated loopback server, the secondary-route inventory opened 48 primary/secondary route entries and observed 1,234 visible controls (1,026 buttons). All controls had discoverable names and every enabled visible button had direct or delegated handler evidence; this is binding evidence, not proof of action results. The phone tap-reachability scan covered 22 surfaces and 301 visible controls with no blocked controls; it separately counted one disabled Skills Lab model-draft button when no local model was configured, correcting the scanner's former omission of disabled visible controls. `tests/direct_home_skills_lab_browser.mjs` passed the draft, revision, simulation and revocation journey. Finally, using the official `scripts/start_web_dev.ps1 -DirectHome` launcher with a fresh disposable data directory, `tests/direct_home_local_model_chat_browser.mjs` and `tests/direct_home_workspace_chat_live_browser.mjs` both passed against the real local `llama3.2` model, verified canonical conversation persistence after reload, and observed no external browser requests. These checks cover the specified PWA routes and two chat journeys only; they do not establish every control outcome, all platform parity, or full product completion.

### Chat settings context guidance correction (2026-11-27)

The Chat preferences page incorrectly said Project context was unavailable, although the Chat context picker and Project-scoped conversation flows are implemented. The page now explains that new chats start in General context and users can select an authorized Project from Chat controls. `tests/direct_home_settings_accessibility_browser.mjs` now asserts the accurate guidance and rejects the stale sentence. On a fresh official loopback Direct Home runtime, the browser test passed for all 18 Settings subsections at desktop and phone widths, with no WCAG 2.1 A/AA axe violations or horizontal overflow. The full Python regression suite also passed: 4,361 passed, 9 skipped. This corrects user guidance and verifies Settings; it does not change or imply completion of the wider PARTIAL feature inventory.

### Memory lifecycle follow-up (2026-11-27)

`tests/direct_home_memory_lifecycle_browser.mjs` passed on the official loopback Direct Home launcher with fresh disposable data. The real UI/API path created a canonical Memory record, edited it from Memory Details and Ambient Memory, used reversible removal, restored and read the same record back, then separately confirmed permanent removal and verified it was no longer returned or readable. The runtime and disposable data were stopped and removed. The product-truth row now records this evidence but remains PARTIAL because cross-surface and Android/iOS acceptance are still open.

### Conversation privacy and creation journeys (2026-11-27)

On a fresh official loopback Direct Home runtime, `tests/direct_home_conversation_retention_browser.mjs` passed the no-save control and explanation, default retention, irreversible deletion disclosure, cancel-without-write, authenticated save/readback, restoration to until-deleted, and phone-width layout. `tests/direct_home_conversations_new_chat_browser.mjs` passed canonical New Chat and Tools → Use in chat creation with no failed conversation API response. These checks do not cover every conversation action or platform/provider parity; the CONV-001 product row remains PARTIAL.

### Returning setup and recovery information links (2026-11-28)

The source scan found that the visible Privacy and Accessibility links on interrupted-setup, restored-security, and restart-required recovery screens lacked handlers. The restart-required screen also lacked a live status region. `pwa/first-run.js` now binds both links through one helper and provides the missing status region. `tests/genesis_auth_browser.mjs` passed real click checks on all three screens. This closes those link-handling gaps only; full onboarding visual, accessibility, and cross-platform acceptance remain open.
