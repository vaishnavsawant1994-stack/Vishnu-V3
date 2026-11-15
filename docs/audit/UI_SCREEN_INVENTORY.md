# UI surface inventory

**Baseline SHA:** `a8d3310b4d9090a42800621b1b27cb6045443c1e`.

## Surface inventory

| Surface | Source roots | Known screen families | Current audit status |
|---|---|---|---|
| Desktop | `desktop/`, `app/` | first-run/access, main conversation, owner/settings, memory, products, device/capability and qualification panels | Source inventory present; runtime rendering and every button's backend result not exhaustively executed |
| PWA/web | `pwa/`, `server/iphone_pwa.py`, `server/cloud_app.py` | first run/access, Home/chat, conversations, Memory, Knowledge, Projects/Work, Products, Visualize, Apps/Tools, owner/security/data/voice controls | Richest browser surface; route reachability/responsive behavior depends on workflow evidence and was not exhaustively manually clicked in this pass |
| Android | `android-companion/app/src/main/` | connect/onboarding, passkey, provisioning, portable recovery, Data Plane, Sensorium/privacy, camera, VoiceStudio Forge | Native activities/services exist; instrumentation is defined; physical phone flow not verified here |
| iOS | `ios-companion/PersonalAICompanion/` | connect/onboarding, passkey, provisioning, portable recovery, Data Plane, Sensorium/privacy/camera/audio, native capabilities/Forge | SwiftUI sources/tests exist; simulator workflow available; physical iPhone flow not verified here |
| Owner and qualification consoles | server owner UI/API routers, `voice/lab`, `intelligence_lab`, `future_intelligence` | release control, work/agent surfaces, Voice Lab, product runners, capability/Forge, Sensorium qualification | Advanced/owner-gated; not equivalent to normal owner product navigation |
| Installer/package | `installer/`, `packaging/`, `updates/`, `.github/workflows/` | setup/build/package/update workflows | Mostly build/qualification surfaces; signed external distribution not verified |

## Specific existing screen evidence

- PWA assets include `index.html`, `first-run.js`, `home-chat-redesign.js`, `knowledge-notes.js`, `memory-experiences.js`, `projects-workspace.js`, `our-products.html`, `visualize-workspace.js`, `agents.html`, `owner-controls.js`, `adaptive-composer.js`.
- Android includes `MainActivity`, `ConnectActivity`, `PasskeySetupActivity`, `RuntimeProvisioningActivity`, `PortableRecoveryActivity`, Sensorium activities/services and `ForgeV3Activity`.
- iOS includes `PersonalAICompanionApp`, `ConnectOnboardingView`, `NativePasskeyView`, `RuntimeProvisioningView`, `PortableRecoveryView`, Sensorium views/sessions and `NativeForgeV3`.
- Desktop source has 15 files; a full live GUI screen capture set was not generated.

## Main Vishnu Direct Home route audit (2026-11-15)

The following evidence is from the Main Vishnu development branch and a fresh local runtime using `-DirectHome`, bound to `127.0.0.1`. It is route and representative-flow evidence, not proof that every control or every backend failure mode is qualified.

| User-facing entry | Canonical destination | Current reachability evidence | Qualification still needed |
|---|---|---|---|
| Home | `home` in `pwa/index.html` | Real local session reaches Home; 18 module routes plus Home render in `tests/direct_home_main_modules_browser.mjs` | Full conversation, composer, voice, attachment, and each Home card action audit |
| Chat / Conversations | `conversations`, `p202-personal-chat.js`, `p205-conversation-history.js` | Module route renders; conversation drawer and navigation have dedicated PWA tests | Exhaustive create/send/edit/archive/recovery and cross-context action matrix |
| Today | `today`, `p203-today.js` | Module route renders; shared task/work surfaces have focused browser coverage | Complete all action, recurrence, timezone, and error-state paths |
| Workspaces | `labs`, `vishnu-os-workspaces.js` | Canonical Workspace create, template, pin, archive, restore, saved state and linked file reference have browser/API checks. `direct_home_workspace_studio_live_browser.mjs` creates a Markdown note from inside a Workspace, edits linked Knowledge through its canonical versioned editor, verifies the updated version remains linked, displays a metadata-only Knowledge panel in Studio, creates and edits Python source and a structured diagram through a linked Project, exercises diagram node move/add/rename/delete, directed connection create/label/delete and node-cascade cleanup, checks validation and safe preview rendering, verifies immutable file versions, restores Code, Diagram and read-only Visualize 3D reference panels, resizes split panes with keyboard and pointer, saves and restores the bounded split ratio, checks phone stacking, opens the Project Work plan, and confirms private Project task notes stay out of Studio | Remaining product gaps in `VISHNU_OS_16_20_QUALIFICATION.md`; every link type and error state |
| Labs & modules | `labs-directory`, `loadLabs()` in `pwa/index.html` | Real Home browser test opens Projects, Agents, Products, Visualize, Capability Forge, readiness, and Advanced Settings | Full catalog inventory and test of every destination action and permission outcome |
| Projects | `projects`, `projects-workspace.js` | `direct_home_project_wizard_plan_browser.mjs` verifies the setup wizard preserves a planned task and selected milestone; `direct_home_projects_task_flow_browser.mjs` creates and edits a task with a blank optional description; `direct_home_project_file_upload_browser.mjs` uploads/indexes Markdown and checks byte-for-byte download; `direct_home_project_approval_flow_browser.mjs` enforces reviewer comments and verifies proposal approval does not start linked work. Project API and responsive Projects browser suites pass | Full matrix for every project/task/file/work/approval action, execution boundary, and failure path |
| Global Search | `search`, `global-search.js` | Real route renders; added to 18-module check and responsive accessibility scan | Search each source type, filters, pagination, open/copy/organize/export/delete action matrix |
| AI Intelligence & Models | `ai-intelligence`, `p3-ai-intelligence.js` | Real route and usage/cost tab covered in `direct_home_data_sections_browser.mjs` | Provider setup, secret handling, model switching and all error states |
| Memory | `memory`, `memory-experiences.js`, `p3-memory-library.js`, `p3-memory-details.js` | Ambient and Graph views, owner-controlled Memory, detail routes have browser/API checks | Exhaustive privacy, CRUD, export, timeline/tree, concurrency and failed-authorization flows |
| Files | `file-preview`, `p3-files-library.js`, `p307-file-preview.js` | Direct Home navigation to Files is covered; Project file preview has dedicated asset paths | Each MIME type, ingestion state, download/export, invalid and unauthorized file behavior |
| Knowledge | `knowledge`, `p3-knowledge-library.js`, `knowledge-notes.js` | Local authenticated upload verified in the data-sections browser test. Live Workspace note flow verifies canonical edit/version persistence and Markdown preview for headings, lists, quotes, safe web links, inert raw HTML and literal fenced code. `direct_home_knowledge_library_browser.mjs` verifies delete confirmation/cancellation, single-version removal and prior-version rollback, Markdown import, portable ZIP export/import, and idempotent re-import through the visible Knowledge UI | Global library edit; Trash/restore is unavailable in the current store; provenance, search, and private-scope matrix |
| Apps & Tools | `tools`, connector manager and capability APIs | Gmail connector settings and Apps & Tools route covered in Labs browser test | Each connector, tool and capability across disconnected, denied, timeout and success states |
| Trusted Devices | `devices` | Direct Home device is visible and revocable; security API tests cover session/device lockout | Full pairing, permission changes, revocation and concurrent session matrix |
| Activity | `activities`, audit feed | Route renders in the 18-module browser check | Source navigation and aggregation across resource types |
| Live Work | `work`, canonical WorkOrder projections | Route renders; Work/Attention APIs are connected to Workspace projections | Full approval, retry, cancel, restart and failure/recovery execution paths |
| Mission Control | `dashboard` | Route renders and is included in the cross-module check | Verify each live metric against its canonical source and empty/error states |
| Settings | `settings` | Main route renders; Settings has focused responsive checks | Every settings subsection, persistence, dangerous action and auth boundary |
| Workflows | `workflows`, `pwa/index.html`, `server/workflow_budget_ui.py` | A pending workflow approval now renders both Approve and Reject; Reject calls the canonical approval-gated endpoint, reports API failure, and stays retryable. `tests/workflow_templates_browser.mjs` checks the control and request; `tests/test_owner_product.py` and `tests/test_workflow_authority.py` cover authority boundaries | Full create/edit/run/pause/cancel/resume/recovery lifecycle, live workflow-worker action results, and every failure path |
| System Status | `system` | Route renders in the main-module check | Health indicators and disconnected service/recovery behavior |
| Agents (separate page) | `/iphone/agents.html` | `direct_home_agent_capability_flow_browser.mjs` creates a custom Agent through the real Direct Home UI, verifies its skills/tools and permission boundary, then creates a version that stays an unpromoted candidate. `direct_home_agent_instance_flow_browser.mjs` creates an idle worker bound to a canonical Project and confirms no work starts. Mocked Agent Workforce browser checks cover chat and governed work-request presentation | Full skills/tool catalog, instance lifecycle, execution and approval outcomes |
| Products (separate page) | `/iphone/our-products.html` | Labs route opens the real Products page | Full product lifecycle and external integrations |
| Visualize (injected PWA workspace) | `visualize-workspace.js` and source/advanced bundles via `VisualizeUiMiddleware` | Labs route opens the real Visualize shell; separate browser suite covers the visual workspace | Live project/file sources, every create/edit/export path and installed-shell qualification |
| Capability Forge / production readiness | `/capabilities/forge` and `/capabilities/forge/production-readiness` | Direct Home browser check opens Forge tabs and readiness checks without API errors | Full qualification and controlled activation evidence; do not infer production capability from route access |

Latest local browser run on 2026-11-15: `direct_home_main_modules_browser.mjs` rendered 18 main modules plus Home without browser errors; `direct_home_control_inventory_browser.mjs` inventoried 338 visible controls across the 18 modules (308 buttons), with zero unlabeled controls; `direct_home_accessibility_browser.mjs` passed axe WCAG 2.1 A/AA and horizontal-overflow checks for Home and all 18 modules at desktop and phone sizes. These checks do not click each route control, inspect modal or failure states, prove every action persists, or claim screen-reader testing or full keyboard qualification. Direct Home remains a local-only synthetic device/session behind the explicit launcher switch and loopback/forwarded-header checks. Authentication implementations are retained for all non-Direct-Home runs.

`tests/direct_home_control_inventory_browser.mjs` walks the same 18 main routes and inventories default-state visible buttons, links, and form controls by route. Its latest run found zero visible controls without a discoverable name. This is a baseline inventory only: it does not click each control, inspect modal or failure states, prove every action persists, or cover dynamically revealed controls and permission-specific routes. The separate `direct_home_workspace_studio_live_browser.mjs` covers the canonical Project-to-Studio flow, including diagram editing and 3D reference panels.

### Current gap summary

- Navigation and first-render checks do not establish that every button, skill, connector, workspace action, lab tool, or API mutation works. The per-surface “Qualification still needed” column remains open until a real authority outcome is observed.
- PWA is the current broadest surface. Windows desktop, Android, iOS, packaging, backup/restore, sync policy, accessibility with assistive technology, and production deployment gates remain independently unqualified.
- The Workspace implementation is a foundation, not the complete Screens 16–20 product in the referenced designs. Keep its explicit gaps and merge gates in `docs/VISHNU_OS_16_20_QUALIFICATION.md`.
- No deployment or Vishnu V1.0 changes are included in this audit.

## Definition and gaps

A screen is only counted as implemented when it renders, can be reached, loads expected data, invokes the real authority, reflects success/failure, persists required state and has security/test evidence. This source inventory does not establish those checks for each control. Detailed source paths and known navigation edges are in `NAVIGATION_MAP.md`; static API decorators are in `api_inventory.json`.
