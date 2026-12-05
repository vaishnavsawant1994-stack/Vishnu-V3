# Vishnu Page Specifications

**Baseline:** `4ec735de327f2bab6dccb774e2a9c28ef4fc44af`

This is the canonical owner-facing page specification. A "screen" may be implemented as a full page, workspace, settings subsection, native navigation destination or responsive detail surface. Transient prompts are specified separately and do not create extra canonical IDs.

## Shared acceptance contract

Every required screen inherits these criteria unless explicitly N/A:

- Owner can reach the surface from a documented path or a valid authenticated deep link.
- Read data comes from a real API/runtime authority, not a demo-only object in normal mode.
- Writes are permission checked, persisted and still correct after refresh/reload when persistence is expected.
- Security-sensitive writes use current owner/device/approval authorities; direct URL navigation never bypasses them.
- Loading, empty, error, offline/degraded and unauthorized states are intentional where applicable.
- Destructive actions explain impact and require proportionate confirmation.
- Desktop/web provides visible focus and logical keyboard order; native surfaces provide accessible names/semantics and adequate touch targets.
- Phone/tablet layouts do not clip primary actions or require horizontal scrolling for core work.
- COMPLETE additionally requires exact-SHA executable behavior and visual evidence. No screen meets that stricter condition in this audit.

---

## Onboarding & Authentication

### ONB-001 — Welcome / Create-Join-Restore
**Purpose / owner question:** "Am I creating a new Vishnu, joining mine, or restoring it?"
**Contents:** Vishnu identity/brand, `Create my Vishnu`, `I already have Vishnu`, `Restore Vishnu`, concise local-first/security explanation.
**Actions/data/backend:** choose flow; first-run coordinator / identity bootstrap and platform provisioning entrypoints. No owner data should be created until the chosen flow requires it.
**Navigation:** application/browser/native first launch. Exit to the selected onboarding flow.
**Platforms:** Desktop, PWA, and iOS have source paths. Android Connect has the welcome with Create, Join, and Restore choices; covered by `nativeWelcomeOffersCreateJoinAndRestoreChoices`. Android is PARTIAL pending full parity and visual/device acceptance.
**States:** ready, runtime unavailable, setup already initialized, resume interrupted setup.
**Status:** PARTIAL. Visual behavior is not exact-SHA accepted.

### ONB-002 — Owner Identity
**Purpose:** establish the human owner independently of device identity.
**Contents:** first name, last name, display name, optional avatar, explanation that Device 1 is not the owner identity.
**Actions/backend:** validate/save identity through identity/preferences authority; idempotent retry.
**Navigation:** Create → Owner Identity → Security.
**Platforms:** Desktop/PWA/iOS have source paths. Android Connect collects owner identity in the Create flow; source and journey coverage exist, with full parity and visual/device acceptance still open.
**States:** editing, validation error, saving, retry/resume.
**Status:** PARTIAL.

### ONB-003 — Security Setup
**Purpose:** secure the owner before enabling trusted actions.
**Contents:** passkey/biometric where supported, owner password/fallback where retained, explanation of local credential handling.
**Actions/backend:** create credential; never echo secrets; fail closed if secure storage is unavailable.
**Navigation:** Owner Identity → Security → Privacy/Autonomy.
**Platforms:** Desktop/PWA/iOS have source paths. Android Connect includes password/device security setup; passkey registration and full parity remain incomplete.
**States:** passkey available/unavailable, password fallback, credential creation failure.
**Status:** PARTIAL.

### ONB-004 — Privacy & Autonomy
**Purpose:** tell Vishnu how much external AI/action authority the owner allows.
**Contents:** model privacy policy, memory enablement, autonomy mode, plain-language consequences.
**Actions/backend:** persist owner preferences and tool autonomy setting.
**Navigation:** Security → Privacy & Autonomy → Data Placement.
**Platforms:** Desktop/PWA/iOS present; Android now presents privacy and autonomy selectors in the first-device review and submits both choices to the owner-verified completion API.
**States:** defaults, edited, save error.
**Status:** PARTIAL.

### ONB-005 — Data Placement Policy
**Purpose:** answer "Where may my data live?" during creation.
**Contents:** exactly four policies — `device_only`, `progress_only`, `sync_everywhere`, `on_demand` — with plain-language explanation, current device/location and cloud-optional statement.
**Actions/backend:** save canonical Data Plane policy; changing the selection must not silently move existing owner data.
**Navigation:** Privacy & Autonomy → Data Placement → AI Provider.
**Platforms:** PWA, Desktop, Android and iOS first-run. Both native companions expose the policies in the final recovery/review stage.
**States:** policy selected/unselected, remote storage unavailable, offline with local choices still usable.
**Status:** PARTIAL, P1.

### ONB-006 — AI Provider Setup
**Purpose:** choose how Vishnu obtains model intelligence.
**Contents:** local/configure-later plus supported providers such as OpenAI, Gemini, OpenRouter and other currently configured provider choices; active privacy routing explanation.
**Actions/backend:** save default provider/model; secrets go to encrypted credential authority, never visible after save.
**Navigation:** Data Placement → AI Provider → Recovery.
**Platforms:** Desktop/PWA/iOS have provider setup. Android first-run explicitly defers provider configuration to Configure Later; native provider credential setup is not included in the current flow.
**States:** provider not configured, invalid credential, local-only, test/connection failure.
**Status:** PARTIAL.

### ONB-007 — Recovery Code Setup
**Purpose:** ensure the owner can recover without a lost first device.
**Contents:** one-time codes, copy/save/download options, acknowledgement and warning not to store them insecurely.
**Actions/backend:** generate one-time recovery material and record acknowledgement without silently uploading it.
**Navigation:** AI Provider → Recovery Codes → Review.
**Platforms:** Desktop/PWA/iOS have recovery setup. Android Connect shows one-time recovery codes and supports copy/save plus acknowledgement; instrumented coverage verifies copy and private-clipboard guidance. Full parity and visual acceptance remain open.
**States:** codes visible once, acknowledged, copy/download failure.
**Status:** PARTIAL.

### ONB-008 — Setup Review & Completion
**Purpose:** answer "What did I just create and where is it secured?" before Home.
**Contents:** owner identity, first trusted device, authentication method, recovery readiness, selected data policy, active model/provider, any configuration still deferred.
**Actions/backend:** Finish/Enter Vishnu; resume setup instead of duplicating identity on retry.
**Navigation:** Recovery Codes → Review → Home.
**Platforms:** all first-device creation platforms.
**States:** ready, unresolved required item, deferred provider, failed finalization.
**Status:** PARTIAL, P1.

### AUTH-001 — Sign In / Unlock
**Purpose:** authenticate an existing owner without repeating onboarding.
**Contents:** passkey/biometric, password fallback where permitted, session/device context, safe recovery link.
**Actions/backend:** owner session creation/rotation with secure token handling.
**Navigation:** protected entry/deep link → Sign In → requested destination/Home.
**Platforms:** PWA/iOS source-present; the Windows desktop embeds the same `/web/` PWA in QWebEngine. Android opens a configured or paired HTTPS runtime's `/web/` route in Chrome Custom Tabs and uses that PWA owner-auth flow; the Android handoff rejects insecure/credential-bearing URLs. Native Android owner-unlock/biometric UI and desktop-specific visual/accessibility acceptance remain incomplete.
**States:** signed out, expired, revoked, failed, locked/degraded.
**Status:** PARTIAL.

### AUTH-002 — Join Existing Vishnu / Device Enrollment
**Purpose:** make a new device trusted without making it the owner identity.
**Contents:** existing Vishnu address/identity, runtime-address QR or short-lived pairing, requested scopes, existing-device approval where available.
**Actions/backend:** manually enter or scan a runtime-address QR, review the HTTPS destination, authenticate the owner on that runtime, then use the existing per-device trust/approval flow. Scanning never grants trust or transfers credentials.
**Navigation:** Welcome → Already have Vishnu → enrollment → Home/companion.
**Platforms:** PWA supports manual HTTPS address entry and optional camera QR scanning when the browser exposes secure camera access and `BarcodeDetector`; unsupported browsers retain manual entry. All four families have some enrollment path; desktop explicitly falls back to secure PWA for some second-desktop authority.
**States:** pending approval, denied, expired pairing, revoked, offline.
**Status:** PARTIAL.

### AUTH-003 — Restore Access
**Purpose:** recover owner access when trusted devices/runtime are lost.
**Contents:** recovery code/package, backup path where supported, passphrase/key, destination/runtime explanation.
**Actions/backend:** verify recovery, restore safely, establish new trusted device, lead to lost-device revocation.
**Navigation:** Welcome/Sign In → Restore Vishnu → review → Home.
**Platforms:** Desktop/PWA/iOS have restore paths. Android Connect welcome exposes recovery-code restore and portable encrypted-package restore; native journey covers navigation and fail-closed validation. Backup-management parity and live restore acceptance remain open.
**States:** invalid/used code, incompatible/corrupt backup, restore pending/restart required.
**Status:** PARTIAL.

---

## Home & Conversation

### HOME-001 — Home
**Purpose:** answer "What is Vishnu doing and what needs me now?" without becoming an admin dashboard.
**Contents:** Vishnu presence/core state (idle/listening/thinking/acting/remembering/retrieving/responding/needs approval), composer entry, important attention, recent continuation, concise local/offline health.
**Actions/backend:** start/continue conversation, open pending attention/work, voice/attachment entry. Runtime state is read-only projection; UI must not invent semantic AI state.
**Navigation:** primary destination after auth/setup.
**Platforms:** Desktop/PWA; native companions may open trusted PWA rather than duplicate Home.
**States:** idle, active, needs approval, background work, degraded/offline, error.
**Status:** PARTIAL.

### CHAT-001 — Conversation Workspace
**Purpose:** conduct the main owner/Vishnu interaction.
**Contents:** history, user/assistant messages, markdown/code, attachments, citations, tool activity, approval cards, model indicator, voice/file controls.
**Actions/backend:** send, stream, cancel, retry, copy, attach, approve/deny governed action. Conversation/turn runtime owns state. The PWA attaches TXT, Markdown, CSV and JSON as untrusted text content to an individual personal-conversation message (12,000 characters maximum); attachment text is saved with that conversation and reused in its context without creating a Knowledge record. Project/Work/Workspace conversations reject this personal attachment path and keep their own scoped file flows.
**Navigation:** Home or Conversations → thread.
**Platforms:** Desktop/PWA required; trusted mobile web serves phones/tablets.
**States:** sending, thinking, tool running, approval, interrupted/resumed, failure/offline.
**Status:** PARTIAL.

### CHAT-002 — Conversation History
**Purpose:** find and continue prior threads.
**Contents:** thread list, search/date grouping, current thread, optional project association, archive/delete where supported.
**Actions/backend:** open/continue, rename/archive/delete only when canonical conversation authority supports it.
**Navigation:** Home/Conversation → history drawer/sidebar/page.
**Platforms:** Desktop/PWA. Desktop groups canonical history by local activity day and supports search/filter, rename, archive/restore, and confirmation-gated deletion; opening a thread switches the active desktop conversation and loads saved messages and safe labels for non-message events. Deleting the selected thread clears the stale desktop transcript. Exact visual/accessibility qualification remains open.
**States:** loading, empty, search-no-results, error/offline.
**Status:** PARTIAL.

---

## Memory

### MEM-001 — Memory Overview & Search
**Purpose:** answer "What does Vishnu remember?"
**Contents:** categories/overview, recent memories, search/filter, privacy explanation, relationship/timeline summary. Desktop Second Brain tabs remain views inside this workspace.
**Actions/backend:** search/browse Memory authority; link to settings/retention where supported.
**Navigation:** primary Personal → Memory.
**Platforms:** Desktop/PWA.
**States:** empty, populated, searching, memory disabled, error.
**Status:** PARTIAL.

### MEM-002 — Memory Detail / Why Retrieved
**Purpose:** understand an individual memory and why it influenced a response.
**Contents:** content/subject/type, source, confidence, timestamps, sensitivity, contradiction/supersession state, relationships and retrieval explanation/evidence. Desktop Second Brain has a canonical selected-memory Detail tab beside Why Retrieved; PWA selected-memory details fetch the canonical protected record and provide an owner-entered query to request retrieval evidence.
**Actions/backend:** inspect; edit/delete only if current authority supports it and with proportional confirmation.
**Navigation:** Memory search/tree/timeline → selected memory.
**Platforms:** Desktop/PWA.
**States:** direct inspection, retrieval explanation available/unavailable, revoked/deleted/error.
**Status:** PARTIAL.

---

## Knowledge & Files

### KNW-001 — Knowledge Overview / Sources
**Purpose:** answer "What has Vishnu indexed as knowledge?"
**Contents:** collections/sources/files, indexing availability/status, search, add/upload entry, location/privacy.
**Actions/backend:** desktop supports owner-local file ingestion through `KnowledgeStore.ingest`, plain-text/Markdown note creation through `KnowledgeStore.create_note`, and search via the canonical Knowledge authority/content intelligence. PWA supports collection create, rename, delete and filtering via the canonical owner Knowledge API; Desktop collection management also uses the same store authority. Native collection-management parity and other platform parity remain open.
**Navigation:** Personal → Knowledge.
**Platforms:** Desktop/PWA; desktop supports Add source and New note, while PWA remains richer.
**States:** empty, ingesting/indexing, available, failed, offline-local.
**Status:** PARTIAL.

### KNW-002 — Knowledge Source Detail
**Purpose:** inspect/update/remove one knowledge source without inventing a separate Files product.
**Contents:** source identity, type, storage/location, ingestion/index status, extracted metadata/citations, update time and errors.
**Actions/backend:** refresh/update/remove/disconnect; ask/search within source where supported.
**Navigation:** Knowledge Overview → source.
**Platforms:** Desktop/PWA. Desktop inspects extracted content, indexed chunks, citations, memory links, versions, source metadata, and supports within-source search, note edits, and reversible trash/restore. Manual refresh is available for saved web links in Desktop and PWA; it creates a versioned record, permits only public HTTPS, rejects redirects, marks fetched text untrusted, and requires explicit owner enablement before it is available to Vishnu. Configured provider synchronization and generic source re-ingestion are not connected; visual/accessibility qualification remains open.
**States:** processing, ready, failed, unavailable, removal confirmation.
**Status:** PARTIAL.

---

## Activities, Attention & Work

### ACT-001 — Today
**Purpose:** show what matters today without exposing internal scheduler mechanics.
**Contents:** due/upcoming work, recent continuation, important reminders/automation, attention items.
**Actions/backend:** Desktop and PWA expose persisted tasks/reminders through the canonical Everyday Intelligence lifecycle. Active items support Complete, Snooze, Reschedule, Cancel and Dismiss; destructive or terminal actions require confirmation where applicable. Completed, dismissed, cancelled and superseded items stay in saved history and are excluded from the active Today agenda.
**Navigation:** Desktop → Today; PWA Workspace → Today.
**Platforms:** Desktop/PWA.
**States:** empty/quiet day, loading, offline, error.
**Status:** PARTIAL. Desktop shows persisted Everyday Intelligence tasks/reminders; source-item continuation and visual/accessibility qualification remain open.

### ATT-001 — Inbox / Attention Center
**Purpose:** one place for approvals, failed work, security/device/provider issues and meaningful notifications.
**Contents:** grouped owner attention items from canonical Work review, approval, recovery, blocked, verification, review and claim projections; unread or pinned device notifications; and read-only health items for configured providers, integrations, trusted devices and emergency-stop status. The full notification history remains available in Notifications & Alerts.
**Actions/backend:** open a same-origin canonical Vishnu destination or linked Project Work view; mark a supported notification read through its existing trusted-device notification service. Work decisions remain with their existing authorities.
**Navigation:** Workspace → Inbox and Home attention entry.
**Platforms:** Desktop/PWA. Desktop is reachable through canonical Inbox navigation and handles governed approvals/work attention; notification history/actions are more complete in PWA.
**States:** zero attention, unread, approval required, degraded/error.
**Status:** PARTIAL. The center combines canonical Work attention, unread notifications, and read-only provider/device/runtime health. Status destinations are fixed same-origin links; device/provider payloads are rendered through escaped labels and summaries, and secrets are not projected into the view. `work_attention_center_browser.mjs` exercises health items, metadata redaction, filters, desktop and phone layouts, notification read persistence, combined offset pagination, Escape close/reopen and an external-link fixture; unsafe destinations fall back to local Vishnu Home. Work pages are offset-paged after review rows are merged. The underlying projection flags when its 100-project, 500-work-order, or 100-approval sources are bounded; full alert-class coverage and exact-SHA visual/accessibility qualification remain open.

### ACT-002 — Activity Timeline
**Purpose:** answer "What has Vishnu done recently?"
**Contents:** actions, work, automation, integration/device activity with filters for time/status/system/project. Security audit payloads remain separate. Desktop and PWA use the canonical redacting activity projection with category/status/time/search filters and cursor-based paging. Connector lifecycle audit rows from the separate trusted-action audit ledger are merged into this projection, normalized into the same timeline format, and retained under the existing `activities:read` gate.
**Actions/backend:** filter/open related entity. Desktop opens safe read-only activity detail and can navigate to related Project, Conversation, Knowledge, Memory, Today item, or Integration details.
**Navigation:** primary/secondary Activity destination.
**Platforms:** Desktop/PWA.
**States:** empty, loading, filtered/no-results, error.
**Status:** PARTIAL. The PWA and Desktop also merge bounded canonical Work event history and latest stored workflow-run summaries under the existing `activities:read` gate. Work events project stable Work/Project identifiers and the WorkOrder title while omitting execution/evidence payloads. Workflow summaries project only run/workflow IDs, title, current stored status and update time; they do not reconstruct transitions and omit trigger, context, result, error, approval, device and session data. API summaries are additionally restricted to unbound runs or those matching the trusted device and session. Detail correlates workflow rows by exact run ID. `tests/test_activity_workflow_runs.py`, `tests/test_activity_work_events.py`, `tests/test_v1_activities_authorization.py`, `tests/test_desktop_activities_panel.py`, and `tests/test_stage6_activities_adversarial.py` cover the sources, redaction, permission gate, filters and continuation. Device event-source coverage, full cross-platform continuation, and exact-SHA visual/accessibility qualification remain open.

### WRK-001 — Live Work Overview
**Purpose:** show running/queued/waiting/completed/failed governed work.
**Contents:** objective, status/progress, owner attention, worker/tool summary, project association.
**Actions/backend:** desktop filters the canonical read-only Work projection and opens governed Work details; pause/cancel remain available only through their canonical work runtime flows.
**Navigation:** System/Work → Live Work.
**Platforms:** Desktop/PWA.
**States:** no active work, running, waiting approval, recovery required, failed.
**Status:** PARTIAL.

### WRK-002 — Work Detail
**Purpose:** inspect one WorkOrder and its proof/authority state.
**Contents:** objective, milestone, worker, tool, dependencies, output/evidence contract, approvals/budgets, evidence/receipts, claims/review, recovery and safe next action.
**Actions/backend:** read authoritative aggregate; mutations belong to canonical work controls, not an ungoverned detail UI.
**Navigation:** Live Work/Project → selected work item. PWA uses a responsive drawer/full-screen shell; Desktop opens a sectioned detail dialog from Live Work.
**Platforms:** Desktop/PWA.
**States:** loading, running, waiting approval, failed, uncertain/recovery, completed.
**Status:** PARTIAL.

### WRK-003 — Agent Workforce
**Purpose:** advanced visibility/control for explicit worker/agent orchestration, not normal chat.
**Contents:** workforce state, active work, worker allocations/detail and governed controls.
**Actions/backend:** create idle Project team members, assign an eligible same-Project draft/queued WorkOrder, pause/resume eligible idle workers, stop eligible workers without active Work, qualify and promote Agent versions through `AgentWorkforceService`; keep execution, approvals, evidence, and completion in the canonical Work authority.
**Navigation:** Desktop → Agent Workforce; injected advanced PWA navigation.
**Platforms:** Desktop overview/details, idle team provisioning, eligible WorkOrder assignment, pause/resume/stop controls, and server-governed version qualification/promotion; PWA experimental with governed controls.
**States:** disabled/unconfigured, no workers, active, degraded.
**Status:** EXPERIMENTAL.

---

## Automations

### AUT-001 — Automations / Workflows Overview
**Purpose:** manage owner-created recurring/conditional work.
**Contents:** active/paused/upcoming workflows, schedule/condition, last/next run and attention.
**Actions/backend:** create, pause/resume, open detail; AutomationEngine/workflow authority persists state.
**Navigation:** Apps & Tools/System → Workflows/Automations.
**Platforms:** Desktop/PWA.
**States:** empty, active, paused, failure, scheduler unavailable.
**Status:** PARTIAL.

### AUT-002 — Automation Detail & Run History
**Purpose:** understand and control one automation.
**Contents:** instruction, trigger/schedule, permissions, next run, run history, outputs/errors.
**Actions/backend:** edit, pause/resume, run where allowed, delete with confirmation.
**Navigation:** Automations Overview → automation.
**Platforms:** Desktop/PWA.
**States:** active/paused, executing, success, failed, approval needed.
**Status:** PARTIAL.

---

## Projects

### PRJ-001 — Projects Overview
**Purpose:** organize sustained owner work.
**Contents:** active/paused/review/completed/archived projects, search/filter/sort, progress and continue card.
**Actions/backend:** create, open, edit metadata, archive/restore via project API.
**Navigation:** Workspace → Projects.
**Platforms:** Desktop/PWA. Desktop supports canonical search/status filters, create, open, metadata editing in the Project workspace, archive and restore.
**States:** loading, empty, preview mode clearly labeled, filtered/no-results, error.
**Status:** PARTIAL.

### PRJ-002 — Project Workspace
**Purpose:** one coherent workspace for a project's context and governed work.
**Contents:** Overview, Chat, Work Plan, Milestones, Files & Sources, Approvals, Discussions, Activity, Live Work and optional visual status/structure views.
**Actions/backend:** converse in project context, manage tasks/milestones, add/upload/preview/download/pin/trash/restore project sources, manage discussions, create/review/resubmit project proposals, inspect approval history and project work.
**Navigation:** Projects Overview → project.
**Platforms:** Desktop/PWA. Desktop exposes Overview, Project Chat, Work Plan, Milestones, project-scoped Live Work, Files & Sources, Approvals, Discussions and Activity, with project metadata editing, task creation/editing and owner-task completion, milestone create/edit/status/target-date/task assignment, project link/upload/Knowledge attach/preview/download/pin/Trash/restore, scoped conversation, proposal create/approve/request-changes/resubmit, discussion replies/follow/resolve, project-item discussion links, and project archive/restore. Vishnu-assigned task completion remains under governed execution/review. Project Chat includes explicitly linked Knowledge source text in the verified project context while keeping general Knowledge retrieval disabled. Live Work uses the canonical read-only projection and detail flow.
**States:** loading, empty sections, offline, backend error, archived/completed.
**Status:** PARTIAL.

---

## Products

### PRD-001 — Our Products Overview
**Purpose:** advanced product-building overview for Vishnu-created products, not a general consumer Home feature.
**Contents:** product family/hierarchy, requests, reusable components, lifecycle/build state.
**Actions/backend:** open/create/inspect product records and convert an eligible canonical Project through `ProductStore.create_from_project`.
**Navigation:** Desktop `Our Products`; injected PWA entry.
**Platforms:** Desktop/PWA.
**States:** empty, building, ready, failed, blocked by qualification.
**Status:** EXPERIMENTAL.

### PRD-002 — Product Detail / Build Lifecycle
**Purpose:** inspect a product's specification, artifacts and governed release/build lifecycle.
**Contents:** manifest/spec, components, targets, stages, artifacts, qualification/release state.
**Actions/backend:** initiate permitted development builds from frozen versions and inspect verified artifact evidence; qualification and production signing/release remain separately governed. Desktop executes verified local Web/PWA/API/Worker builds; native targets use their governed platform runners.
**Navigation:** Our Products → product.
**Platforms:** Desktop/PWA.
**States:** draft/building/qualified/failed/blocked.
**Status:** EXPERIMENTAL.

---

## Apps, Tools & Capabilities

### APP-001 — Apps & Tools Overview
**Purpose:** answer "What can Vishnu access?"
**Contents:** connected/available apps, internal tools, integrations, capability entry, connection/permission status.
**Actions/backend:** open integration/capability, connect/reconnect/revoke where governed.
**Navigation:** primary secondary destination Apps & Tools.
**Platforms:** Desktop/PWA.
**States:** empty/unconfigured, connected, degraded, revoked.
**Status:** PARTIAL.

### APP-002 — Connected Service / Integration Detail
**Purpose:** inspect one service connection without exposing secret values.
**Contents:** service name, status, scopes/permissions, credential status, available actions, recent safe activity/error.
**Actions/backend:** authenticate/test/reconnect/revoke through integration/OAuth/credential authorities.
**Navigation:** Apps & Tools → service.
**Platforms:** Desktop/PWA.
**States:** disconnected, connecting, connected, invalid/expired credential, provider unavailable.
**Status:** PARTIAL.

### CAP-001 — Capabilities Overview
**Purpose:** view governed OpenAPI/MCP/other capabilities and risk/connection state.
**Contents:** search/list, source/type, method/tool, risk, connection and revocation state.
**Actions/backend:** import/discover entry, open detail, connect/approve.
**Navigation:** Apps & Tools → Capabilities; native companion capability manager where intended.
**Platforms:** Desktop/PWA/Android/iOS source-present; Android production host configuration is blocked.
**States:** signed out, loading, empty, connected, revoked, server unavailable.
**Status:** PARTIAL.

### CAP-002 — Capability Detail
**Purpose:** understand exactly what a capability can do before use.
**Contents:** operation/tool schema, source/server, risk/read-write state, permission, credential status, history/audit and recent failure.
**Actions/backend:** connect, risk approve, execute/test, rotate credential, disconnect/revoke; writes require exact one-time approval when policy demands it.
**Navigation:** Capabilities Overview → capability.
**Platforms:** Desktop/PWA/Android/iOS source-present with different depth.
**States:** disconnected, approved read, write approval required, expired session, revoked/error.
**Status:** PARTIAL.

### CAP-003 — Capability Forge V3
**Purpose:** advanced non-production capability creation/readiness/OAuth/canary rollout control.
**Contents:** readiness, provider list, capability/version IDs, OAuth status, canary/promotion controls, provider verification result.
**Actions/backend:** fresh-owner authenticated Forge V3 APIs; production activation is explicitly excluded.
**Navigation:** iOS companion → Capability Forge V3; PWA Labs & modules → Advanced labs → Production readiness.
**Platforms:** iOS contains the current Forge V3 client. PWA exposes the owner-gated production-readiness console for provider OAuth, verification, staged canary and generated-capability status. Both remain experimental; the PWA console does not provide general capability-authoring parity or production activation.
**States:** host unconfigured, session expired, denied, request result.
**Status:** EXPERIMENTAL.

### INT-001 — Skills Lab
**Purpose:** draft data-only declarative skill plans, validate them against the registered tool catalog, qualify bounded test cases, and inspect simulation evidence.
**Contents:** action allowlist, plan steps and rationale, qualification result, package status, reviewable simulation evidence, assumptions, and a clear no-execution simulation result.
**Actions/backend:** create manual or model-assisted draft, qualify, inspect evidence, simulate, and confirm revocation through the owner-authorized Intelligence Lab API. Revocation preserves the Lab package/evidence but blocks future simulation and governed-run requests. Direct tool dispatch is excluded; governed execution remains a separate Core action with fresh owner verification and canonical approvals.
**Navigation:** Labs & modules → Skills Lab; available in local Direct Home at SIMULATE level with isolated Lab data. Normal application runtime keeps the Lab off unless explicitly attached.
**Platforms:** PWA source-present; native desktop/Android/iOS parity not implemented.
**States:** Lab disabled, loading, no skills, draft, validation error, qualified, simulation result, unavailable API.
**Status:** EXPERIMENTAL.

---

## Devices

### DEV-001 — Trusted Devices Overview
**Purpose:** answer "Which devices belong to my Vishnu?"
**Contents:** name/platform/type, current device, trust, online/offline/last-seen, scopes and pending/revoked distinction.
**Actions/backend:** open device, start pairing/enrollment, review pending request.
**Navigation:** Settings/More → Trusted Devices.
**Platforms:** Desktop/PWA/native companions have some source representation.
**States:** current-only empty-other-devices, online/offline, pending, revoked, API failure.
**Status:** PARTIAL.

### DEV-002 — Device Detail
**Purpose:** inspect/control one trusted device.
**Contents:** name, device ID where appropriate, platform/type, created/last seen, trust/scopes/security/continuity status, advanced metadata progressively disclosed.
**Actions/backend:** rename/change permitted scopes if supported, revoke/mark lost with confirmation.
**Navigation:** Devices → device.
**Platforms:** Desktop Control Center/PWA/iOS have detail/status; Android parity incomplete. Desktop details are read-only and omit credentials; trust changes stay in the owner security flow.
**States:** online/offline, pending, revoked/lost, stale, unauthorized.
**Status:** PARTIAL.

---

## Data & Storage

### DAT-001 — Data & Storage Overview / Policy
**Purpose:** answer "Where is my data and what will Vishnu sync?"
**Contents:** current placement policy, local/remote locations, cloud master state, sync/remote availability, local-first explanation and recovery link.
**Actions/backend:** change policy with clear consequences; no silent data movement; open provider detail/transfer only when configured.
**Navigation:** Settings → Data & Storage.
**Platforms:** Desktop/PWA source-present. Android Connect opens a local Data & Storage overview backed by `MobileDataPlaneStore`; it shows progress/tombstone/outbox counts and opens the paired secure `/iphone/#settings/storage` route without forwarding device credentials. iOS now has a native local-status view with progress/tombstone/outbox counts, raw-content and credential-storage disclosure, and a validated secure-runtime link to the authenticated web policy screen. Neither companion changes runtime-wide policy directly; provider detail and native policy mutation remain open. The iOS view and route have source and unit-test coverage but still need an Xcode build and device/simulator acceptance.
**States:** local-only, synced, offline, conflict, provider unavailable, movement confirmation.
**Status:** PARTIAL.

### DAT-002 — Connected Storage Provider Detail
**Purpose:** make remote storage transparent and controllable.
**Contents:** provider/account label, capabilities, health, destination/location, encryption statement, transfer/sync status, last error and consent.
**Actions/backend:** connect/test/disconnect, permitted explicit transfer, retry/cancel; secrets never displayed.
**Navigation:** Data & Storage → Connected Storage → provider.
**Platforms:** Desktop/PWA.
**States:** disconnected, healthy, degraded, offline, transferring, failed/retry.
**Status:** PARTIAL, P1. The PWA provider detail dialog and Desktop storage settings now offer owner-verified disable/enable, remove-from-Data-Plane, and a read-only connection test for configured providers. Disabling blocks future Data Plane use; removing the provider mapping also retains vault credentials, separate Apps & Tools connections, and remote location records. Enabling clears prior verification and remains unavailable until a fresh test succeeds. Unconfigured provider credential setup remains in Apps & Tools; account-level credential revocation and explicit provider transfer/retry/cancel remain open.

---

## Models & Providers

### MOD-001 — AI Models & Providers Overview
**Purpose:** answer "Which AI is Vishnu using and where does data go?"
**Contents:** active/default model/provider, local/cloud indicator, available/configured providers, health and privacy routing.
**Actions/backend:** select default, add/open provider, test availability. Desktop loads tested provider model IDs into an editable selector before connection and clears the key/model fields after a successful save.
**Navigation:** Settings → AI & Models.
**Platforms:** Desktop/PWA.
**States:** local-only, configured, degraded/fallback, provider unavailable.
**Status:** PARTIAL.

### MOD-002 — Provider Detail / Credentials
**Purpose:** configure one provider securely.
**Contents:** provider, models, connection status, credential-present indicator, data-routing disclosure, validation result.
**Actions/backend:** save/rotate/revoke credential, test connection, choose from discovered models; never re-display secret. Desktop provides tested-model discovery; PWA provides saved-provider model refresh and selection.
**Navigation:** Models & Providers → provider.
**Platforms:** Desktop/PWA.
**States:** unconfigured, validating, connected, invalid/expired credential, rate/provider error.
**Status:** PARTIAL.

---

## Voice

### VOC-001 — Voice Settings
**Purpose:** configure normal voice interaction.
**Contents:** microphone permission/status, speech output, listening/wake behavior if supported, interruption, selected authorized voice.
**Actions/backend:** persist supported preferences, request OS permission only at point of use.
**Navigation:** Settings → Voice.
**Platforms:** Desktop/PWA; native permission/session UI remains platform specific.
**States:** permission required/denied, available, provider unavailable, text-only degraded mode.
**Status:** PARTIAL.

### VOC-002 — Voice Studio
**Purpose:** advanced owner management of personas/expression/pronunciation/authorized voices.
**Contents:** persona/voice configuration, enrollment/authorization status, preview/management controls.
**Actions/backend:** use Voice Intelligence/VoiceStudio governed runtime; sensitive enrollment requires explicit owner authority.
**Navigation:** Desktop Dashboard/Owner Control Center → Voice Studio.
**Platforms:** Desktop.
**States:** provider unavailable, no authorized voice, configured, validation failure.
**Status:** PARTIAL.

### VOC-003 — Voice Lab
**Purpose:** isolated research/qualification environment, not normal owner voice settings.
**Contents:** benchmark/qualification candidates, evidence, optional governed telephony controls.
**Actions/backend:** test/qualify/promote only through lab/release authority; telephony remains default-off and consent governed.
**Navigation:** Desktop Owner Control Center → Voice Lab; PWA Labs & modules → Advanced labs → Voice Lab.
**Platforms:** Desktop provides the lab workflow; PWA provides an authenticated, read-only overview of lab capabilities and saved qualification evidence. The PWA cannot execute experiments, change production voice behavior, approve releases or start calls.
**States:** disabled, candidate, testing, qualified/failed, provider/hardware blocked.
**Status:** EXPERIMENTAL.

---

## Sensorium & Computer Control

### SEN-001 — Sensorium Privacy & Permissions
**Purpose:** let the device owner see/stop exactly which sensors are active.
**Contents:** camera/voice plus microphone, screen, location, motion, environment, network, clipboard, wearable, document/OCR and spatial session state; retention/boundary explanations and recent local audit.
**Actions/backend:** allow this session, stop individual session, STOP ALL SENSING. Sensor access never implies action authority.
**Navigation:** iOS companion → Sensorium Privacy & Sensors; Android Connect welcome → Sensorium privacy & permissions.
**Platforms:** iOS and Android source-present; Android dashboard is reachable and provides session status, audit, retention boundaries, refresh, individual session stop, and STOP ALL. Sensor grants remain behind the existing explicit Sensorium consent flow.
**States:** OFF, session active with remaining time, denied/unavailable, emergency stop.
**Status:** PARTIAL.

### SEN-002 — Sensorium Status & Providers
**Purpose:** advanced owner diagnostics for provider availability/evidence without exposing low-level ADB/simctl command execution.
**Contents:** virtual/native provider type, availability/readiness, device association, last evidence timestamp and qualification level.
**Actions/backend:** read status/evidence; no arbitrary provider command console.
**Navigation:** Settings → Advanced → Sensorium.
**Platforms:** Desktop/PWA advanced owner surfaces.
**States:** available/unavailable/degraded/failed/not verified.
**Status:** PARTIAL, P2. The owner-gated PWA and desktop Owner Control Center read saved provider profiles and evidence; live hardware availability, visual parity and native qualification remain unverified.

### CTL-001 — Computer & Browser Control
**Purpose:** make governed computer/browser operating authority understandable.
**Contents:** enabled/disabled, current device/profile, permission/risk boundary, stop state and link to activity history.
**Actions/backend:** enable/disable supported control, approve proposed sensitive action through canonical approval UI; no unrestricted shell console.
**Navigation:** Settings → Computer Control / Advanced.
  **Platforms:** Desktop and PWA status surfaces. The PWA reads canonical System Status/device projections and exposes the global emergency stop plus an independent local-runtime computer-control switch. The switch is off by default, persists in the local runtime-controls store, requires fresh owner verification to change, and remains separate from the optional per-device `computer:control` permission. Computer/browser execution still requires that device permission, trusted context, fresh action authorization, exact-action approval, verification, and emergency-stop clearance. Proposed-action approval remains in the canonical approval flow.
**States:** disabled, enabled, action approval required, target unavailable, revoked/error.
**Status:** PARTIAL.

---

## Security, Privacy & Approvals

### SEC-001 — Security Overview
**Purpose:** summarize whether owner identity, trusted devices, credentials and recovery are healthy.
**Contents:** sign-in method and active browser/native session counts, trusted-device count, recovery readiness, credential/vault status, recent critical event links.
**Actions/backend:** navigate to sign-in methods, devices, recovery, audit and emergency controls.
**Navigation:** Settings → Security.
**Platforms:** Desktop/PWA.
**States:** healthy, warning/action needed, recovery incomplete, revoked/degraded.
**Status:** PARTIAL — Desktop now aggregates safe sign-in/session counts, trusted-device, recovery-artifact, vault, emergency-stop, and recent-event status. Session counts include only active, unexpired records and omit identifiers; sign-in/session mutations and verified restore readiness remain in separate owner-verified flows.

### SEC-002 — Sign-in Methods & Sessions
**Purpose:** control passkeys/password fallback and active owner sessions.
**Contents:** registered methods; active browser and native sessions on the current trusted device, or across trusted devices when the current browser has device-administration permission. Show last-active, expiry, session kind and safe device name/platform metadata; never show tokens.
**Actions/backend:** add/remove passkey with fresh owner reauthentication while retaining another usable sign-in method; revoke same-device sessions; revoke a remote-device session only after fresh owner reauthentication. Rotate native session where supported.
**Navigation:** Security → Sign-in Methods & Sessions.
**Platforms:** Desktop/PWA; native flows exist but management is fragmented.
**States:** no passkey, current session, expired/revoked, reauth required.
**Status:** PARTIAL. PWA Security lists registered passkeys and offers removal after fresh password/passkey verification; the authority refuses to remove the last local sign-in method. Browsers and explicitly device-admin-scoped native sessions can list active browser/native sessions across active trusted devices. Remote-session revocation requires fresh owner reauthentication, preserves device-admin checks, and cancels work bound to the revoked session; native reauthentication uses the existing password endpoint. Android Universal Capabilities includes a session-management screen for configured native OAuth clients. iOS session-management UI, runtime/client registration, and full native device acceptance remain open.

### SEC-003 — Security Events / Audit History
**Purpose:** answer "What sensitive actions happened?" without exposing secrets.
**Contents:** timestamp, action/system, requesting device/session, outcome, approval/revocation context, redacted payload summary.
**Actions/backend:** filter/search/open related entity; no mutation of immutable audit truth.
**Navigation:** Security/Owner Controls → Audit History.
**Platforms:** PWA and Desktop source-present.
**States:** empty, filtered, loading/error, unavailable audit store.
**Status:** PARTIAL. Desktop lists safe records through `SecurityHistoryProjection`, supports category/status/time/search filters, and opens read-only redacted details. When a safe target or actor device identifier is present, the details action opens the existing trusted-device view; session identifiers remain redacted and no session-detail destination is exposed. Full event-source acceptance and visual/accessibility qualification remain open.

### APR-001 — Approvals Center
**Purpose:** provide one discoverable queue of pending governed decisions.
**Contents:** action/tool, registered tool description and declared risk where available, destination, data classification, created/expiry times, execution reference, maximum use count, and device/session binding. System approvals currently show a one-use limit. Exact parameters stay withheld; the tool summary describes the action category, not the specific effect on those parameters. Destructive-impact explanations and persistent grants remain unimplemented.
**Actions/backend:** Allow once/Approve/Deny/Cancel using ApprovalManager and fresh owner reauth when required.
**Navigation:** Inbox/Home attention or Settings → Permissions & Approvals → Review pending approvals; contextual Project review remains available.
**Platforms:** PWA and Desktop source-present; Inbox may also surface approvals alongside work attention.
**States:** pending, approved/consumed, denied, expired, invalidated.
**Status:** PARTIAL. Desktop now has a dedicated queue using `ApprovalsProjection`, safe destination and classification metadata, expiry, one-use limit, and device/session binding. It adds a bounded summary from the registered tool description and declared risk when available, and explicitly states that exact parameters are withheld. Its decision buttons delegate to the existing executor confirmation and authority. `direct_home_main_modules_browser.mjs` verifies the PWA list/detail/back/close and trusted-context binding. Decision-outcome parity, visual/accessibility acceptance, and exact per-action effect explanations remain open.

### PRI-001 — Privacy Controls
**Purpose:** explain/control memory, knowledge, telemetry/external AI and data-sharing/privacy behavior.
**Contents:** local-first explanation, memory privacy, external-provider data flow, cloud/data policy links, sensor/device sharing boundaries.
**Actions/backend:** persist memory enablement and review-before-saving through the authenticated owner/memory preference authorities; export owner data; link to connected services; clear conversation history; and delete all local owner data after fresh reauthentication and typed confirmation. Owners can opt in to bounded, read-only Project context in a specific general chat, and can turn saved conversation history off so new turns stay volatile for that device/session. Project sharing requires both the Privacy opt-in and explicit per-chat Project selection; every turn rechecks the preference. Owners can keep personal conversation history until deletion or opt in to automatic 30-day, 90-day, or 1-year expiry based on last activity; enabling expiry requires confirmation and the hourly sweep excludes Project and Workspace conversations. Anonymous usage-data sharing remains unavailable because no external analytics destination is configured. General chats otherwise remain isolated from project records.
**Navigation:** Settings → Privacy.
**Platforms:** Desktop/PWA.
**States:** local-only, external allowed, saved/volatile conversation history, explicit Project context opt-in and per-chat selection, retention policy and expiry confirmation, deletion/export confirmation and outcome, unavailable analytics with the missing behavior explained.
**Status:** PARTIAL. Project context, conversation-save preferences, and local personal-chat retention are implemented in the authenticated PWA/voice paths; external telemetry is unsupported. Cross-platform visual and action-outcome acceptance remains open.

---

## Recovery & Notifications

### REC-001 — Recovery Overview
**Purpose:** answer "Can I recover Vishnu if this device disappears?"
**Contents:** recovery-code status, backup/recovery-package status, last accepted backup where known, lost-device guidance and restore entry.
**Actions/backend:** regenerate codes only if supported with fresh reauth; create/export recovery package/backup; open restore; revoke lost device after recovery.
**Navigation:** Settings → Recovery.
**Platforms:** Desktop/PWA/iOS have parts. Android now has a native Recovery Overview that separates owner-access and saved-data recovery, explains lost-device revocation, and links live status to the authenticated web owner screen. The existing portable recovery activity handles separate encrypted `.vdr` and key selection, HTTPS-only scheduling for a fresh runtime, restart boundary, fresh owner password/recovery-code issuance, and trusted-device completion. Android-native backup/status management and full rendered/device acceptance remain incomplete.
**States:** ready, action required, no backup, package failure, recovery method revoked.
**Status:** PARTIAL.

### NOT-001 — Notification Settings
**Purpose:** control which meaningful events interrupt the owner and through which available channels.
**Contents:** task reminders, work completion, review, blocked work, workflow updates, and security alerts for approval/device/emergency-stop changes; in-app/push availability; quiet hours and daily/weekly summaries. Product updates remain unavailable until a publisher exists.
**Actions/backend:** Desktop and PWA persist through `NotificationService`; unavailable push/provider channels remain disabled and are rejected by canonical owner APIs.
**Navigation:** Settings → Notifications.
**Platforms:** Desktop/PWA.
**States:** push unavailable, category unsupported, saved/error.
**Status:** PARTIAL — approval-required/recovery and trusted-device/emergency-stop events now produce generic owner notifications; complete security event coverage and visual/accessibility acceptance remain open.

---

## System, Status & Settings

### SYS-001 — Dashboard / Operational Status
**Purpose:** operational overview distinct from conversational Home.
**Contents:** runtime/model/device/integration/automation/data-sync/active-work health and actionable alerts.
**Actions/backend:** refresh, open affected system; avoid duplicating daily conversation.
**Navigation:** Desktop Dashboard; PWA operational dashboard/status link.
**Platforms:** Desktop/PWA.
**States:** healthy, degraded, warning, unavailable component.
**Status:** PARTIAL; Desktop current Control Center exposes several JSON/text projections that need product-grade presentation.

### SYS-002 — System Status / Diagnostics
**Purpose:** advanced technical status for owner troubleshooting.
**Contents:** version/runtime health, provider health, device/data status, diagnostics/evidence links, safe redacted error details.
**Actions/backend:** refresh/export safe diagnostics where supported; never expose secrets or arbitrary execution.
**Navigation:** Account/Settings → System Status / Advanced.
**Platforms:** Desktop/PWA.
**States:** healthy, degraded, failed, qualification not verified.
**Status:** PARTIAL.

### SYS-003 — Updates & Release
**Purpose:** let owner understand/update the installed Vishnu safely.
**Contents:** current version/build, update available, release notes, verification/signature status, install/restart state and failure recovery.
**Actions/backend:** check/download/apply only through existing update/release authority; no silent production promotion.
**Navigation:** Settings → Updates.
**Platforms:** Desktop/PWA owner surface. Desktop refreshes installed identity and release summary if available; the signed in-app updater is not connected and no install action is exposed.
**States:** up to date, available, downloading/verifying, restart required, failed/rolled back.
**Status:** PARTIAL, P3. Desktop/PWA status projections are reachable; a signed in-app updater and exact-SHA visual acceptance remain open.

### SYS-004 — About / Version / Notices
**Purpose:** provide stable product/legal/build identity.
**Contents:** Vishnu version/build, proprietary license notice, third-party notices, links to Privacy/Security and update status.
**Actions/backend:** copy version/build; open local notices.
**Navigation:** Settings → About.
**Platforms:** Desktop/PWA.
**States:** normal; notices unavailable is a safe noncritical error.
**Status:** PARTIAL, P3. Desktop/PWA About/version/notices projections are reachable; exact-SHA visual acceptance remains open.

### SET-001 — Settings Hub
**Purpose:** coherent configuration map without becoming a dumping ground.
**Contents:** General/Profile, Appearance, Language, Accessibility, AI & Models, Voice, Memory, Knowledge, Data & Storage, Apps & Tools, Devices, Notifications, Privacy, Security, Recovery, Updates, Advanced and About links.
**Actions/backend:** navigate only; settings remain owned by their canonical domains.
**Navigation:** primary secondary/account Settings.
**Platforms:** Desktop/PWA.
**States:** normal, feature unavailable entries clearly disabled/explained.
**Status:** PARTIAL.

### SET-002 — General & Profile
**Purpose:** basic owner/app preferences.
**Contents:** owner display/profile information, launch/startup and non-domain-specific preferences.
**Actions/backend:** update profile/preferences with persistence and reload proof.
**Navigation:** Settings → General.
**Platforms:** Desktop/PWA.
**States:** editing, saving, validation/error.
**Status:** PARTIAL.

### SET-003 — Appearance
**Purpose:** visual preferences without changing product meaning.
**Contents:** theme/appearance and supported presentation preferences. Accessibility-specific controls belong to SET-005.
**Actions/backend:** persist per-owner/device UI preference as designed.
**Navigation:** Settings → Appearance.
**Platforms:** Desktop/PWA.
**States:** preview, saved, unsupported option.
**Status:** PARTIAL.

### SET-004 — Language & Region
**Purpose:** language/locale presentation preferences.
**Contents:** English interface availability, region, time zone, date/time/number presentation, week start, temperature and measurement units; unavailable localization must not be falsely offered.
**Actions/backend:** persist supported choices in local owner preferences and apply them consistently across the product.
**Navigation:** Settings → Language & Region.
**Platforms:** Desktop/PWA.
**States:** supported, restart/reload required if applicable.
**Status:** PARTIAL — desktop and PWA persist regional preferences; whole-product application and language translation remain incomplete.

### SET-005 — Accessibility
**Purpose:** make supported accessibility preferences discoverable.
**Contents:** reduce motion, high contrast and any future text/interaction accommodations actually supported by platform/runtime; explain OS-managed settings where Vishnu follows system behavior.
**Actions/backend:** persist supported preferences and immediately update presentation where safe.
**Navigation:** Settings → Accessibility.
**Platforms:** Desktop/PWA; native apps should follow OS accessibility settings and expose app-specific controls only if needed.
**States:** system-default, enabled, unsupported.
**Status:** PARTIAL, P1. The PWA now exposes and persists contrast, motion and text-size preferences; whole-product acceptance remains open.

---

## Screen-specific acceptance examples

### DEV-001 Devices Overview
- [ ] Owner reaches it from Settings/More.
- [ ] Current and other trusted devices are distinguished.
- [ ] Name/platform/trust/presence/last seen/scopes are safe and correct.
- [ ] Revoked devices never appear active.
- [ ] Selecting a device opens DEV-002.
- [ ] Empty-other-device and offline states are intentional.
- [ ] Refresh agrees with DeviceRegistry after revoke/enroll.

### CAP-002 Capability Detail
- [ ] Source/schema/risk/read-write state is visible before execution.
- [ ] Credential value is never redisplayed.
- [ ] Write/destructive execution cannot proceed without the canonical approval path.
- [ ] Revocation prevents future execution after refresh/restart.
- [ ] Invalid/expired owner session produces reauthentication guidance.

### DAT-001 Data & Storage
- [ ] Owner can identify current policy and current locations.
- [ ] Offline local capability is not presented as total Vishnu failure.
- [ ] Policy change persists after reload.
- [ ] UI never claims remote copy succeeded without data-plane evidence.
- [ ] Any explicit data movement states source, destination, encryption and confirmation.

### CHAT-001 Conversation
- [ ] Send/stream/cancel/retry states are distinguishable.
- [ ] Tool use and approval wait are visible.
- [ ] Attachment/citation results are tied to the correct turn.
- [ ] Session expiry and offline failure are actionable.
- [ ] Keyboard focus and live status announcements remain usable.

## Final page composition rule

Every finished screen must answer four things in its first viewport or accessible structure: **what am I looking at, what is its state, what can I do, and what should I do next?** Technical metadata is progressively disclosed. Daily-use owner needs must not be buried in Advanced merely because the underlying subsystem is complex.
