# Test and qualification coverage map

**Baseline SHA:** `a8d3310b4d9090a42800621b1b27cb6045443c1e`.

The repository contains 647 Python `tests/test_*.py` files, 684 total test files, platform-specific Android/iOS tests, browser qualification scripts, and 35 GitHub workflows. These are inventory counts, not test results. At the audited exact `main` SHA, GitHub reported successful `test`, `assurance`, `release-authority`, `local-first-security-and-recovery`, `voice-lab`, `qualification-evidence`, and `sbom` checks. A clean local full-suite rerun passed all 3,840 tests after unsetting the container's injected SOCKS proxy. Exact CI check results apply to `a8d3310b4d9090a42800621b1b27cb6045443c1e`, not the final audit documentation PR.

## Current source-defined CI gates

- `.github/workflows/ci.yml`: locked dependencies, pip/npm checks, targeted Ruff/mypy, compileall, product composer/build/distribution tests, Intelligence governance, evolution, Visualize, canonical Work, recovery, endurance/concurrency, architecture conformance, release, content-intelligence and the full `pytest -q` suite.
- `reliability.yml`: security/audit checks, Sensorium/device boundaries, product distribution security, P7–P10 focused adversarial/E2E/performance/recovery suites, scheduled soak, encrypted backup/restore.
- `cybersecurity-assurance.yml`: exact candidate SHA assurance artifact.
- Additional workflows cover Android emulator/instrumentation, iOS simulator/physical handoff/TestFlight, PWA mobile preview and responsive UI, native device lab, data plane, Intelligence Lab, voice lab, packaging, release authority, SBOM, reproducibility, production trust continuity, product runners and qualification evidence.

## Feature-to-evidence summary

| Area | Evidence present | What it does not prove |
|---|---|---|
| SQLite/migrations, identity/recovery, vault rotation | Unit/integration, concurrency and fault-injection tests | Running production DB path or an accepted production restore |
| OpenAPI/MCP/capabilities | Security fixtures for HTTPS/host pinning, redirects, response bounds, invalid parameters, approvals, rotation, rehydration | Arbitrary live provider compatibility or consent |
| Data plane/storage fabric | Placement, resumable transfer/reconciliation and encryption tests | Live S3-compatible account configuration or production backup acceptance |
| Android/iOS | Build, instrumentation/simulator and native-lab workflows | Real physical device behavior, store acceptance or signing |
| PWA | Browser scripts and responsive/mobile preview workflow | Every browser/viewport/control, external provider, or production acceptance |
| Voice/Sensorium | Provider/runtime isolation, benchmark/fixture, emulator/simulator/VM evidence | Real acoustic performance, provider account behavior or physical sensors |
| Work/products/evolution | Domain, security, lifecycle, recovery and performance suites | Production worker or release action without exact approval/configuration |

## Execution result

Initial direct `pytest -q` attempt failed with shell status 127 (`pytest: command not found`). The repository installer with `--system` was denied while replacing a shared runtime package; a local virtual environment was created and populated from the locked `requirements-tools.lock`. The first full run had 3,837 passes and three identical provider-adapter failures caused by the container's `ALL_PROXY=socks5h://...` setting without `socksio`. Those 12 provider contract tests passed with `ALL_PROXY`/`all_proxy` unset. A second full run with those variables unset completed **3,840 passed, 73 warnings in 115.48 seconds**. This is local test evidence on the unchanged product baseline plus audit-only docs/scripts; production and real-provider behavior are not implied.

### Current worktree rerun — 2026-11-29

On branch `feat/local-direct-home-dev-20261114`, HEAD `cecf9431`, with the then-current dirty worktree (including the loopback-only Direct Home and Skills Lab changes), the full `.venv` Python suite completed **4,457 passed, 7 skipped, 4 subtests passed, 77 warnings in 929.59 seconds**. Proxy environment variables were cleared only for the test process. This is broad local regression evidence for that exact worktree state, not proof that every feature is complete, nor hosted, physical-device, external-provider, or production acceptance.

### Focused current-worktree verification — 2026-11-29

On branch `feat/local-direct-home-dev-20261114`, HEAD `cecf9431` (dirty worktree), targeted local-development and Workspace acceptance passed after the Home Assign Work handoff change:

- `node tests/direct_home_assign_work_browser.mjs` passed on a fresh isolated loopback runtime: Home opens Projects when none exist; after project selection, a failed selected-Project load after another Project was open shows an error, leaves the requested Project unloaded, and causes no task dialog or write; after clean navigation, the canonical task form saves a Vishnu-owned `planned` task and dispatches no execution request.
- `node tests/direct_home_home_actions_browser.mjs` passed: all eight Home actions, Quick Tools, daily rows, AI/system status, Recent Activity, and Active Work.
- `node tests/direct_home_agent_skill_assignment_browser.mjs` passed on a fresh Direct Home SIMULATE runtime: a Skills catalog outage and retry, verified code-free package assignment to an unpromoted Agent candidate, and simulation without action execution. `tests/test_agent_workforce.py tests/test_agent_workforce_pwa_api.py tests/test_intelligence_lab_skills_api.py -q` passed 55 tests. This verifies that assignment path only; hosted-provider quality, broader promotion, and native parity remain open.
- `node tests/direct_home_project_approval_flow_browser.mjs` passed on an isolated loopback Direct Home runtime, including required reviewer comments, visible proposal revision/resubmission, decision-history retention, and confirmation that approval does not start the linked task. `tests/test_projects_store.py::ProjectStoreTests::test_project_proposal_decisions_comments_and_resubmission_are_audited -q` passed. This verifies the proposal subflow only; broader Project lifecycle and platform qualification remain open.
- `node tests/direct_home_secondary_route_accessibility_browser.mjs` passed 30 route families at 1440x1000 and 390x844: zero WCAG 2.1 A/AA violations and no horizontal overflow. The run used the Direct Home preview with Skills Lab enabled; the deliberately lab-disabled preview is not a valid target for that full route list.
- `node tests/direct_home_workspace_backup_restore_browser.mjs`, `node tests/direct_home_workspace_auto_sync_browser.mjs`, and `node tests/direct_home_workspace_server_restart_browser.mjs` passed their loopback journeys. Backup restore created a separate Workspace and rejected malformed/oversized/duplicate-reference input; offline drafts remained unapplied until explicit owner review after restart.
- `node tests/direct_home_access_bypass_browser.mjs` passed: local Home is usable while account setup, recovery, profile, sign-in, and device approval remain unavailable.
- `.venv\\Scripts\\python.exe -m pytest tests/test_pwa_session_middleware.py tests/test_local_dev_root_key.py -q` passed 17 tests. `.venv\\Scripts\\python.exe -m pytest tests/test_workspaces_api.py tests/test_vishnu_os_workspaces.py -q` passed 47 tests. Project API/store regressions passed 42 tests plus 4 subtests.

These runs add exact worktree evidence for the listed flows only. They do not change the feature inventory's broader PARTIAL/EXPERIMENTAL/BLOCKED statuses and do not qualify native platforms, physical hardware, hosted providers, or production deployment.

### Android Direct Home cold-launch correction — 2026-11-29

A live emulator check found the debug Direct Home link could pass its explicit loopback/server checks but render a blank Custom Tab. The local debug-only handoff now uses a plain system-browser `ACTION_VIEW` intent after the server confirms Direct Home and auth/setup/recovery gates are off; hosted HTTPS sign-in remains on the existing Custom Tabs path. A cold launch through `ConnectActivity` rendered Vishnu Home in Chrome. `androidDirectHomeUsesPlainBrowserIntentForTheValidatedLoopbackUrl` passed, then the full opt-out `:app:connectedDebugAndroidTest` suite passed **27/27** tests on Medium Phone API 37. `:app:assembleRelease` succeeded; generated release BuildConfig has `VISHNU_DIRECT_HOME_DEV=false` and an empty `VISHNU_DIRECT_HOME_URL`. This verifies the debug local launch and release compile-time lockout on an emulator/build only; iOS, physical-device acceptance, all native actions and exact clean-SHA acceptance remain open.

### Workspace offline cover recovery — 2026-11-29

Extended `tests/direct_home_workspace_server_restart_browser.mjs` to select a generated valid PNG during offline Workspace creation, assert the scoped IndexedDB draft retains its image Blob, verify the cached-shell restart does not create canonical data before explicit review, and confirm submission restores the image through the canonical Workspace cover endpoint (`.png`, `image/png`, non-empty bytes). The same live run clicked the visible **Remove cover** button, confirmed its canonical DELETE response, checked the Workspace metadata was cleared, and verified the cover endpoint returned 404 afterward. The full isolated Direct Home server-stop/restart journey passed; existing Workspace profile, sections, create, link/unlink and Archive drafts also passed in that run. This resolves the previously documented cover reselection gap and verifies upload/removal outcomes; it does not qualify other Workspace API actions or native embedding.

### Workspace existing-cover retry after outage — 2026-11-29

`tests/direct_home_workspace_server_restart_browser.mjs` now covers an existing Workspace's visible **Change cover** control while the local server is stopped. It verifies the selected image is saved in the owner-scoped IndexedDB draft, survives a cached-shell reload, and appears as an explicit Retry/Discard action after reconnect. The owner-selected Retry sends the canonical cover PUT, reads back non-empty `image/png` bytes, and removes the local draft. The full server-stop/restart journey passed; a rejected upload leaves an actionable local copy rather than losing the file when the picker clears. A second actual server outage verified Discard removes that local draft and, after restart, the prior accepted cover remains readable from the canonical API. This qualifies the tested cover action path only; other Workspace operations and native behavior remain open.


### Exact worktree qualification — 2026-12-05

Run against the current dirty worktree at branch `feat/local-direct-home-dev-20261114`, HEAD `cecf9431` (not a clean release candidate). Current inventory before the final 2026-12-05 policy additions: 717 Python `tests/test_*.py` files, 166 browser journey scripts, and 44 GitHub workflow files. Pytest collected 4,475 cases. The complete Python suite passed: **4,468 passed, 7 skipped, 4 subtests passed, 77 warnings** in 1,159.72 seconds. The targeted desktop inventory, task reminder, and product truth checks passed 10/10. The Direct Home config/session suite passed 33/33.

Fresh isolated loopback Direct Home browser checks on this worktree:

- `direct_home_secondary_route_accessibility_browser.mjs`: 30 route families at 1440px and 390px (60 route/viewport states), zero axe violations, no horizontal overflow.
- `direct_home_main_modules_browser.mjs`: Home and all 19 primary modules passed.
- `direct_home_mobile_control_reachability_browser.mjs`: 300 controls across 22 phone-width surfaces; zero blocked controls. Disabled controls are reported separately.
- `direct_home_access_bypass_browser.mjs`: Home opened with a trusted synthetic local session; owner creation, recovery, profile, sign-in, and account device approval stayed unavailable.
- `direct_home_workspace_server_restart_browser.mjs`: offline profile/section/create, Project link, Conversation unlink, Archive, cover creation, retry/discard/removal paths survived server outages; canonical changes followed review and owner-authorized API acceptance.
- `direct_home_skills_lab_browser.mjs`: 83 registered actions, controlled model/manual drafts, revision, qualification, simulation-only run, and evidence-preserving revocation passed without external model calls.
- `direct_home_product_component_preview_live_browser.mjs`: local llama3.2 preview returned an unpersisted draft and made no external browser requests.
- `direct_home_agent_skill_assignment_browser.mjs`: verified code-free package assigned to an unpromoted Agent candidate and tried in simulation without action execution.
- `direct_home_projects_task_flow_browser.mjs`: task dependencies persisted, execution was blocked/released by the dependency state, and phone-width edit/archive/restore used canonical APIs.
- `direct_home_project_approval_flow_browser.mjs`: required change comments, visible revision/resubmission with retained history, and approval that did not start the linked task.
- `direct_home_task_reminder_delivery_browser.mjs`: a due canonical Project task appeared in the trusted in-app notification list.
- `direct_home_notifications_live_browser.mjs`: a real scheduled Workflow event reached the inbox; search, mark-read, pin, confirmed device-scoped dismiss, source preservation, and phone-width layout passed.
- `direct_home_scheduled_workflow_live_browser.mjs`: due one-time schedule executed a local Set step and persisted its result, consumed its next-run time, supported edit and pause/resume, and ran a separate owner-authenticated manual workflow.
- `direct_home_data_storage_policy_browser.mjs`: all global placement choices and the Project-specific policy persisted across refresh; visible write failure/retry, unchanged data counts/cloud/backup flags, secret-free provider view, and phone layout passed.
- `direct_home_data_entity_policy_browser.mjs`: the Files module saved and read back all nine entity-type policies; counts, cloud/backup flags, and public-network isolation assertions passed.
- Android debug Direct Home: Gradle built the companion with explicit loopback opt-in and the focused `androidDirectHomeUsesPlainBrowserIntentForTheValidatedLoopbackUrl` instrumentation test passed 1/1 on an API 37 emulator. The server confirmed Direct Home while creation/restore/recovery/passkey/password/enrollment were disabled. A separate actual activity-to-browser handoff remained inconclusive because the emulator was concurrently showing another app; the temporary APK install, adb forwarding, server, and profile were removed. A release-configuration probe was also run with the same explicit development flags; generated Release BuildConfig remained `VISHNU_DIRECT_HOME_DEV = false` and `VISHNU_DIRECT_HOME_URL = ""`. Physical-phone acceptance remains open.

The 8 listed browser journeys are targeted evidence, not execution of all 166 scripts. The 44 CI workflows, physical Android/iOS acceptance, physical Sensorium qualification, live hosted-provider/third-party consent, release signing, and production exact-SHA qualification were not run in this local verification. Static desktop control inventory is also not proof that each callback produces the intended outcome. No deployment was made; all temporary loopback servers and isolated data directories from these runs were stopped and removed.

### Per-entity storage policy enforcement — 2026-12-05

Added `test_entity_type_policy_applies_to_every_supported_entity_type` to `tests/test_data_plane_authority.py`. It assigns distinct placement policies across all nine supported entity types, registers a new item for each type through the canonical manager, and verifies both returned and persisted policy values. The Data Plane authority and owner API suites passed: **25 passed**. This proves manager policy selection and storage readback for the supported types; it does not by itself prove each domain-specific create API, native/mobile client, or remote provider transfer path.

The Project API now has an authenticated integration test that creates a Project with a task and milestone, uploads a Project file, and verifies four distinct entity-type policies are reflected in canonical Data Plane records. Combined Project and Data Plane authority/owner API suites passed **53 tests and 8 subtests**. The test exercises Project, task, milestone, and Project-file creation paths; it does not qualify Knowledge, Memory, Product, Sensorium, native/mobile, or remote-provider behavior.

Governed Memory approval now verifies per-type inheritance when the global default differs, and existing owner-product coverage continues to verify sensitive Memory remains device-only with remote access disabled. The combined Memory, owner-product, Project, and Data Plane suite passed **64 tests**. Knowledge, Product and Sensorium API creation remain unverified for per-type inheritance.

### Knowledge per-type policy enforcement — 2026-12-05

Extended `test_new_knowledge_and_memory_items_use_policy_without_backfilling_existing_data` to set the global policy to `device_only` and `knowledge_document` to `sync_everywhere`, create a Knowledge note through the authenticated API, and verify inheritance. The same journey confirms the private Knowledge override remains `device_only`, clearing the per-type setting changes policy for newly created records without moving the earlier note, and the existing normal/sensitive Memory checks remain intact. Focused test: **1 passed**.

### Product registration and Sensorium local-only policy — 2026-12-05

Product creation and Project promotion now register each new Product in the canonical Data Plane as bounded metadata, using the configured `product` policy. Product names, descriptions, and client names remain in `ProductStore`. `tests/test_products_data_plane_api.py` verifies both routes under a per-type override.

Sensorium episodes already enforce `device_only` and deny remote access at creation. To make that invariant visible and impossible to misconfigure, the owner settings API now rejects a conflicting `sensorium_episode` policy, and the Files UI renders that control disabled at `device_only` with a plain-language reason. The live journey asserts that fixed state alongside the other eight configurable entity types.

### Expanded Direct Home browser qualification — 2026-12-05

At branch `feat/local-direct-home-dev-20261114`, HEAD `cecf9431` with a dirty worktree, the isolated Windows loopback runner passed **78/78 routine Direct Home journeys**. The optional installed private model `llama3.2:latest` passed **8/8 distinct model-backed journeys** after focused reruns. Six more specialty workflows passed: Mission Control, Notifications, Products, Workspace Studio, governed Skills Lab (with its explicit local opt-in), and Workspace work-evidence (with the local model). All **185** test `.mjs` files pass syntax checks; the inventory counts **169** browser journey/qualification scripts and excludes the Visualize helper runner. The initial aggregate had 92 runtime passes; four additional specialty journeys have since passed (local voice, local media, microphone, and Workspace server restart), bringing the Direct Home-only aggregate to **96/97**. The cross-device session journey is intentionally excluded from that Direct Home matrix because its authenticated Security UI is hidden there; it has now passed separately in a fresh normal-auth runtime through the real one-use recovery login, actual owner-password re-verification, remote revoke, and canonical refresh. The authenticated API suite and session-control browser handler passed separately as well. The Products journey first exposed a Windows path-length issue and concurrent build handling; after shortening local artifact paths and serializing execution per build, the end-to-end Products journey passed using an ephemeral test-only signing key. Focused Product artifact-builder tests pass **9/9**. The exact cases, ports, outcomes, omitted list, and environment are recorded in `artifacts/direct-home-qualification/final-2026-12-05.json`, `artifacts/direct-home-qualification/authenticated-session-browser-live-2026-12-05.json`, `artifacts/direct-home-qualification/test-mjs-syntax-2026-12-05.json`, and its source-run JSON files.

The 8 optional local-model journeys verify real private-model conversation persistence, Knowledge source Q&A, Agent chat safe hold, WorkPlan generation and its prerequisite-based safe hold, Product component preview without persistence, Skills Lab data-only draft, Workspace chat persistence, and Workspace recommendation. The WorkPlan check intentionally asserts that an order remains `BLOCKED`, has no action/result, and exposes no execution control when `p3.permissions` and `p3.automation` are unproven. Two initial test failures were test defects (stream body read after navigation and an assertion that expected execution despite missing governance prerequisites); their corrected versions passed.

During the routine matrix, seven additional cases needed focused rechecks after triage; all seven passed. Product fixes were made for Command Center workspace-context restoration, the Direct Home AI Providers explanation, stale Activities responses overwriting Skills Lab, and verified Product artifact generation. The current Direct Home aggregate has one browser journey outside its runtime matrix: cross-device session management requires authenticated Security UI, which Direct Home intentionally hides. That journey now passes in a fresh normal-auth runtime using the actual recovery and owner-password re-verification routes. The authenticated backend suite passed **8/8**, including remote device/session listing and fresh-owner-reauthentication before revocation; the browser handler test also passed the remote verification ordering and current-session safeguards. Four later specialty journeys (local voice, local media, microphone, Workspace server restart) passed and are in the refreshed 96/97 Direct Home aggregate. This is not all 169 repository browser scripts and does not close clean-candidate, native/mobile, physical hardware, provider-consent, CI, or release gates. No deployment or commit was performed.

### Updated full Python regression — 2026-12-05

After the Product artifact path and per-build concurrency changes, `python -m pytest -q --junitxml=artifacts/direct-home-qualification/python-full-2026-12-05.xml` completed on the same dirty branch/HEAD: **4,474 passed, 7 skipped, 8 subtests passed, 77 warnings** across **4,481 collected cases** in 870.81 seconds. The new concurrent artifact-build regression is included. This is broad regression evidence for the dirty worktree only; it does not close the exact clean release candidate or the five unrun Direct Home browser journeys.


### Current policy-control verification — 2026-12-05

Current inventory after the Data Plane policy additions: **718** Python test files, **166** browser journey scripts, **44** workflow files, and **4,478** collected pytest cases. The fresh isolated Direct Home browser journey passed with eight editable entity policies and the Sensorium episode policy visibly locked to device_only; save/readback, unchanged data counts and cloud/backup settings, and no public browser requests were verified. Product API registration and the Sensorium settings lock were included in the targeted backend checks. The full current-worktree regression run is reported below when complete.

### Full Python regression — 2026-12-05

On branch `feat/local-direct-home-dev-20261114`, HEAD `cecf9431`, with the current dirty Main Vishnu worktree and proxy variables unset for the test process, the full Python suite completed: **4,471 passed, 7 skipped, 8 subtests passed, 77 warnings in 1,033.72 seconds** across **4,478 collected tests**. This includes the current Product/Data Plane registration tests, Sensorium policy-lock tests, and the authenticated Project, Knowledge, and Memory policy-inheritance tests. It does not qualify all 166 browser scripts, 44 workflows, physical devices, remote provider acceptance, or production exact-SHA gates.

### Windows Direct Home fresh-profile verification — 2026-12-05

Current inventory after the desktop/browser regression additions: **720 Python test files, 4,480 collected cases, 169 browser journeys, and 44 workflows**. The complete Python run immediately above predates two new native Direct Home notice cases; it is not a full-suite result for all 4,480 current cases. The focused session, local root key, native notice, and desktop control inventory suites passed **20/20**. `tests/direct_home_access_bypass_browser.mjs` passed with service workers blocked and its first `/api/status` response deliberately returned as 401; the bounded entry-page retry obtained the loopback session and resumed only after authenticated status succeeded. It continued to verify account creation rejection and hidden owner/recovery/device-approval surfaces.

The native Windows WebView was relaunched with the local opt-in. Accessibility inspection confirmed Vishnu Home and the always-visible local-development warning, with no owner sign-in panel. Direct Home now uses an in-memory WebEngine profile so stale persisted browser workers/cookies cannot mask the fresh loopback session; regular mode keeps its existing persistent profile. This does not complete qualification of all 169 browser journeys, Windows native controls, other platforms, or production release gates.

### Full current Python regression after desktop profile change — 2026-12-05

The full suite was rerun after updating the desktop profile policy and its compatibility assertion. On the dirty worktree at branch `feat/local-direct-home-dev-20261114`, HEAD `cecf9431`, all **4,480 collected cases** completed: **4,473 passed, 7 skipped, 8 subtests passed, 77 warnings** in 978.28 seconds. The first run exposed one stale source assertion; it was updated to assert ephemeral Direct Home and persistent normal-mode profiles, the focused 30-test suite passed, and this full rerun passed. The working tree remains dirty, so this is not exact-clean-SHA release qualification. The 169 browser journeys, 44 workflows, native/mobile full acceptance, hosted provider consent, physical devices and production gates remain open.

### Browser failure triage and reruns — 2026-12-05

The earlier selected Direct Home batch reused one loopback data directory across journeys and reported 13/18 passing. Follow-up checks identified and resolved test setup/assumption problems in the five reported failures:

- `direct_home_project_card_browser.mjs` passed on fresh empty Project data; its precondition had been invalidated by the shared batch.
- `direct_home_skills_lab_optout_browser.mjs` passed with `-DisableIntelligenceLab`; the first attempt used the default Lab-enabled Direct Home launcher.
- `direct_home_project_file_upload_browser.mjs` passed end to end after two response/failure matchers were changed to compare URL paths, including requests with query strings.
- `direct_home_project_drive_refresh_browser.mjs` passed after activating Projects before opening a workspace and preserving the correct `/web/api` mocks.
- `direct_home_main_modules_browser.mjs` passed Home + 19 modules after the policy journey asserted the locked Sensorium `device_only` state, waited for menu focus before Escape, and started response waits next to the associated save action.

These are targeted browser checks on the current dirty worktree; some final reruns reused a runtime changed by earlier attempts. They do not constitute the required one-fresh-runtime-per-journey run, machine-readable qualification of all 169 browser scripts, or exact clean-SHA release acceptance. The verified corrections affect the test journeys; no production auth bypass or deployment was introduced.

### Focused desktop and Direct Home security rerun — 2026-12-05

On the current dirty worktree, `QT_QPA_PLATFORM=offscreen .venv\\Scripts\\python.exe -m pytest tests/test_pwa_session_middleware.py tests/test_local_dev_root_key.py tests/test_direct_home_native_notice.py tests/test_native_desktop_control_inventory.py tests/test_ios_direct_home_boundary.py <all tests/test_desktop*.py> -q` completed **136 passed in 48.44 seconds**. This covers focused web-session/local root-key behavior, visible native Direct Home notice/control inventory contracts, the iOS release boundary, and the desktop panel test set. It does not prove every desktop button against a live service, Android physical-device behavior, iOS physical-device behavior, or exact release-artifact lockout.

### Repeatable Windows Direct Home qualification — 2026-12-05

Added `.github/workflows/direct-home-qualification.yml` and `scripts/qualify_direct_home.ps1`. The Windows workflow installs locked runtime/browser dependencies, syntax-checks every Direct Home browser script, starts each selected case with an independent temporary data directory and a free loopback port, and uploads machine-readable JSON plus server logs. It runs 35 runtime journeys spanning the normal authentication gate and local bypass boundary; Home/primary modules; desktop and phone accessibility; mobile control reachability; Skills Lab and Agent governance; Conversations; Data & Storage; Files; Projects; Workspaces and Studio; Notifications and workflow scheduling; Knowledge; Memory; and navigation.

- `direct_home_normal_auth_browser.mjs` without the Direct Home switch — verifies the protected owner API returns 401, Home stays gated, the local warning is hidden, and no trusted-device/session cookie is minted.
- `direct_home_access_bypass_browser.mjs` — Home opens while owner creation, recovery, profile, sign-in and device approval stay unavailable.
- `direct_home_main_modules_browser.mjs` — Home and all 19 primary modules, plus selected storage-policy persistence and operational refresh actions.
- `direct_home_secondary_route_accessibility_browser.mjs` — 30 route families at 1440px and 390px; the latest run reported zero axe violations and no horizontal overflow across all 60 route/viewport states.
- `direct_home_mobile_control_reachability_browser.mjs` — 292 controls inspected across 22 phone-width surfaces in the latest run; zero blocked controls and one transient control explicitly reported as skipped. The report distinguishes skipped controls from enabled/disabled controls actually inspected.
- `direct_home_skills_lab_optout_browser.mjs` — runs separately with `-DisableIntelligenceLab`; API stays absent and the UI explains the opt-out.

The complete local runner passed **35/35** and Node syntax checks passed for all **97** Direct Home browser scripts. Machine-readable results in `artifacts/direct-home-qualification/full-core-results.json` list the exact runtime cases and the other 62 Direct Home journeys still needing execution; tests that need a live local model/media fixture, cross-device state, or a server-restart harness remain outside this deterministic CI matrix. The workflow file is present in the repository's current count of **45** workflows; GitHub execution is still pending. This does not qualify all 97 Direct Home scripts at runtime or the full 169 browser scripts.

### Focused PWA notifications and primary journeys — 2026-12-05

The P2-03 Today, P2-04 Live Voice, P2-05 History, P2-06 Global Search, P2-07 Notifications, and P2-08 Command Center browser journeys passed **6/6** with screenshots written to temporary folders. P2-07 exposed missing desktop source-navigation controls; the desktop action card now exposes only verified WorkOrder, Today, Workflow, and Automation references, matching its mobile actions. Its browser fixture was corrected to include the six-notification-plus-approval list count, serve n6 details, and await the asynchronously loaded Today detail before clicking. These focused runs do not change the full 169-browser or 45-workflow gates.

### Full deterministic Direct Home matrix — 2026-12-05

The final consolidated report `artifacts/direct-home-qualification/expanded-matrix-final-78.json` parses all **97** Direct Home browser scripts and records **78/78** selected runtime cases passed, each run with isolated loopback data. It consolidates results from multiple batches and recovered reruns; it is not one uninterrupted post-fix 78-case batch. The settings accessibility journey initially failed because the saved large-text state was checked before it had applied after reload, then passed after the journey waited for the expected state. The report also lists seven recovered journeys and records their source result files. Nineteen of the 97 Direct Home scripts are outside this 78-case runtime matrix; specialty local-model, media, authenticated cross-device, and restart checks have separate evidence, but the full 97-script Direct Home matrix and all 169 repository browser journeys have not each been run in one clean release qualification. The qualification used isolated temporary data and no model qualification for the 78-case set. Overall clean-candidate, all-169-browser and all-45-workflow gates remain open.

### Windows keyring-first Direct Home startup — 2026-12-05

After `cdeeb892`, `tests/test_local_dev_root_key.py` passed **3/3**. On Windows PowerShell 5.1, `scripts/start_web_dev.ps1 -DirectHome` then started with a new temporary data directory and no `PERSONAL_AI_ROOT_KEY` supplied by the launcher shell. The server log reported local, non-hosted storage; `GET /web/api/access/options` reported `direct_home_dev=true`, `creation_available=false`, and `restore_available=false`. The temporary smoke-test server was stopped after verification. This covers the keyring-first local web startup path and Direct Home access flags; it is not a desktop installer or full platform release qualification.
### Optional local-model and media journeys — 2026-12-05

The optional Direct Home browser matrix was run with its local-model and specialty-workflow switches enabled. The initial isolated batch passed 14/17 cases. Its Home local-model chat, Live Voice, and local media failures were rerun individually; each scenario subsequently passed. The Home chat passed on two isolated retries. Live Voice passed with local speech and screen fixtures after making its transcript assertion punctuation-tolerant. The local media journey passed with generated speech/video fixtures after correcting the test video duration so the sampled OCR frame contained the marker text. The other 14 scenarios passed in the initial batch. This is evidence that all 17 distinct optional scenarios passed across runs, not a single clean 17/17 batch; the reports and generated fixtures are local and are not committed. These results do not qualify physical microphones/cameras, hosted models/providers, or production behavior.
