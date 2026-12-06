# Vishnu Product Completion Test Checklist

This checklist separates tests that already exist from tests that still need a qualifying run. It is an execution plan, not a claim that the product is complete. Use the Main Vishnu repository only; exclude Vishnu V1.0. Record the branch, exact commit, dirty/clean state, command, environment, artifacts, and pass/fail for every release run.

## Current test inventory

- [x] Current Python inventory at commit `01301482`: **720** `tests/test_*.py` files and **4,491** collected pytest cases (collection-only confirmed).
- [x] Current browser journey inventory: **169** browser journey scripts.
- [x] All **185** test `.mjs` files passed `node --check` recursively; the repository inventory convention counts 169 browser journey/qualification scripts and excludes one helper runner. This is parse-only evidence; it does not count as a runtime journey pass. Result: `artifacts/direct-home-qualification/test-mjs-syntax-2026-12-05.json`.
- [x] CI workflow inventory: **45** GitHub workflow files, including the new Windows Direct Home qualification workflow.
- [x] Previous dirty-worktree Python regression snapshot: **4,473 passed, 7 skipped, 8 subtests passed**, 77 warnings across **4,480 cases**, on branch `feat/local-direct-home-dev-20261114`, HEAD `cecf9431` before the new Product concurrency regression case.
- [x] Prior 2026-12-05 full Python regression: **4,475 passed, 8 skipped, 8 subtests passed, 78 warnings** across **4,483 collected cases** on commit `1b75601b`; JUnit result is `artifacts/direct-home-qualification/python-full-2026-12-05-1b75601b.xml` (8 subtests are represented separately in JUnit). Focused launcher/engineering checks after the run: **38 passed**.
- [x] Full Python suite on current pushed source `70b04f8b519c240bc5cbda8e1f4b0565d9cd9ee6`: **4,475 passed, 8 skipped, 8 subtests passed, 78 warnings** in 18:17 (4,483 collected; JUnit reports 4,491 entries including subtests). Report: `artifacts/direct-home-qualification/python-full-2026-12-06-70b04f8b.xml`. The checkout was dirty with generated local artifacts; the source commit under test was exact.
- [x] Focused Direct Home config/session checks: **33/33**.
- [x] Focused Direct Home security boundaries, native desktop UI, and iOS release-boundary tests: **136 passed** on the current worktree.
- [x] Recent loopback browser qualification: Home + 19 primary modules; 30 secondary route families at desktop and phone sizes; 292 controls inspected over 22 phone-width surfaces in the latest run (one transient Agent control is reported as skipped). Five initially failing journeys were individually rerun and passed after correcting test setup/assumptions or URL matching. This remains a selected subset, not all 169 scripts; the original batch reused data between journeys.
- [x] Current-source focused browser qualification on `70b04f8b`: 4/4 passed (Direct Home guard, Home + 19 primary modules, control inventory, and 30 secondary route families at desktop/phone widths). The named checks reported zero accessibility violations, zero overflow and zero unlabeled visible controls. Report: `artifacts/direct-home-qualification/current-70b04f8b/route-security-matrix.json`. This is a focused rerun, not the full 169-journey matrix.
- [x] Repeatable Windows Direct Home qualification runner: **78/78** routine isolated loopback browser journeys passed with a fresh data directory per journey; all **97** Direct Home browser scripts passed Node syntax checks. Results: `artifacts/direct-home-qualification/expanded-matrix-final-78.json`.
- [x] Optional private local-model qualification: **8/8** distinct model-backed journeys passed with installed `llama3.2:latest`, including canonical Home chat persistence, Knowledge Q&A, WorkPlan safety hold, Skills Lab draft, Workspace chat/recommendations, Agent chat, and Product preview. Two initially failed assertions were corrected to capture a streamed response before navigation and to require the correctly blocked WorkOrder when P3 prerequisites are unproven; both corrected journeys passed on rerun. Results: `artifacts/direct-home-qualification/local-model-8.json`, with successful reruns recorded in `local-model-rechecks.json` and `local-model-workplan-recheck.json`.
- [x] Additional live Direct Home workflow checks: Mission Control, Notifications, Workspace Studio, governed Skills Lab, and Workspace work-evidence passed after rerunning two checks with their required explicit local opt-ins/model. The runner supports these opt-in checks through `-WithLiveWorkflows`.
- [x] Fresh offline local voice and media journeys on source commit `73b974077f4ec81f900df66a01b9bf5c0b9d3958`: Live Voice passed local transcription, canonical voice turn, consented screen capture and local OCR; Knowledge media passed local audio transcript search, chat audio ingestion, video frame OCR, and the one-second timestamped citation. Reports: `artifacts/direct-home-qualification/current-73b97407/voice-media-recheck-zira.json` (contains the passing voice case and an earlier media-fixture failure) and `artifacts/direct-home-qualification/current-73b97407/media-timing-recheck.json` (media-only final pass). These are optional local journeys and do not replace the full release matrix or change feature-completion status.
- [x] Project WorkOrder no-tool execution gate, based on branch `feat/local-direct-home-dev-20261114` at `4b4aa6e9` with a dirty worktree: removed the misleading Start action when a ready WorkOrder has no governed tool/action, surfaced an execution-scope message and detail action, and versioned the dynamic UI asset plus service-worker cache (`v93`). Focused tests: **22 passed** across WorkOrder detail, Projects UI, global work awareness and canonical work visualization; **55 passed** in `test_p3_iphone_pwa.py`; four edited JavaScript files passed `node --check`; `git diff --check` passed. The live local Vishnu screen was refreshed and visibly showed “Execution scope required.” The existing generic plan remains at 0 active / 0 complete; this UI fix does not execute it or prove repository self-coding is operational.
- [x] **96/97** browser journeys pass in the Direct Home runtime matrix, with all **97** scripts syntax checked and zero syntax failures. Four specialty journeys passed after the initial aggregate: local voice, local media, microphone, and Workspace server restart. The cross-device session journey is intentionally excluded from the Direct Home runtime because its authenticated Security UI is hidden there; it passed separately in a fresh normal-auth runtime through one-use recovery login, actual owner-password re-verification, remote revoke, and canonical refresh. Its authenticated backend and UI-handler checks also passed (**8** `test_pwa_security_api.py` cases and `pwa_session_management_browser.mjs`). Results are in `artifacts/direct-home-qualification/final-2026-12-05.json`, `authenticated-session-browser-live-2026-12-05.json`, `session-security-focused-2026-12-05.json`, source-run JSONs, and `workspace-server-restart-live-2026-12-05.log`. The Products live journey initially exposed Windows path-length and concurrent-build handling gaps; after fixes, it passed end-to-end with an ephemeral test-only signing key. Focused artifact-builder tests pass **9/9**. All 169 repository browser journeys have not been run as one clean release matrix.
- [ ] No exact clean commit/release candidate has yet passed the complete release matrix. The above full Python run is on a dirty worktree and is not production qualification.

## Completion gates

### 1. Build identity, configuration, and security

- [ ] Capture clean commit SHA, clean worktree, dependency lock state, and build provenance.
- [x] Prove `VISHNU_DIRECT_HOME_DEV` defaults off and accepts only the explicit local-development opt-in. Config tests verify unset means false, explicit true opts in, malformed local values remain off, and malformed hosted opt-in fails.
- [x] Prove Direct Home refuses non-loopback/public binding and hosted/production runtime; first-run owner creation, password setup, recovery-code regeneration, passkey registration, and protected session routes remain governed. Normal owner setup and authentication paths still pass their independent tests.
- [ ] Prove web, Windows, Android, and iOS release configurations compile with Direct Home disabled; verify release artifacts contain no local bypass endpoint or trusted local session.
- [ ] Review authentication, authorization, CSRF/session, owner-boundary, capability, approval, secret, audit, migration, and data retention changes for regressions.
- [ ] Verify no auth/security code was deleted, migrations/data were not reset, and no production deployment or secret was used.

### 2. Python/backend regression — 4,491 collected cases

- [x] The full Python suite passed against source commit `1b75601b` on a worktree with generated screenshot artifacts dirty: **4,475 passed, 8 skipped, 8 subtests passed, 78 warnings** across **4,483 collected cases** (JUnit records 4,491 entries including subtests). Result: `artifacts/direct-home-qualification/python-full-2026-12-05-1b75601b.xml`. After that run, the Windows launcher root-order fix and regression assertion passed focused checks (**38 passed**) and PowerShell parsing. Re-run the full suite on the resulting clean candidate before release qualification.
- [ ] Run database/store tests against supported SQLite/Postgres configurations and validate migration forward/rollback compatibility with representative existing data.
- [ ] Exercise API authentication/authorization for each route family: anonymous, signed-in owner, wrong owner, revoked session/device, invalid input, conflict, retry, and server error.
- [ ] Verify persistence/readback, audit records, idempotency, concurrency, restart recovery, data isolation, retention/deletion, and backup/restore for each domain store.
- [ ] Exercise external provider adapters with deterministic fakes and separately consented sandbox credentials; cover timeouts, rate limits, malformed responses, revocation, unavailable providers, and secret redaction.
- [ ] Run static type/lint/security/dependency checks required by project CI and resolve actionable findings.

### 3. Browser/PWA journeys — 169 scripts

- [ ] Run each of the 169 scripts on fresh isolated loopback data and capture a machine-readable result; current evidence covers 96/97 Direct Home journeys plus the authenticated cross-device UI journey in its separate normal-auth harness, and syntax-checks all 97 Direct Home scripts. Do not infer completion from route rendering or handler presence.
- [ ] Repeat the selected browser set with a separate fresh data directory per journey and machine-readable results. The five initial failures were: primary modules, project file upload, Skills Lab opt-out, Drive snapshot refresh, and Home project card. Follow-up outcomes: primary modules, project file upload, Drive refresh, and Home project card passed after test corrections; Skills Lab opt-out passed under the explicit disabled-Lab launcher. These reruns do not replace the full 169-script gate.
- [ ] Verify every visible enabled control produces the intended visible result, canonical API request, persisted/read-back state, audit event, or safe error/retry. Check hidden menus, modals, empty/loading/error/permission states too.
- [ ] Cover Home, Chat/Conversations, Today, Memory, Knowledge, Files, Projects, Workspaces, Agents, Skills/Labs, Automations/Workflows, Inbox/Notifications, Settings, Security, Products, Visualization, Apps/Tools, and all secondary routes.
- [ ] For every data-changing action, verify cancel/no-op, validation, success, server rejection, retry, refresh, and persistence after restart.
- [ ] At minimum qualify desktop 1440×1000, tablet portrait/landscape, phone 390×844 and small phone 320×568; repeat representative workflows at keyboard-only, screen reader naming, zoom, high contrast, and reduced motion.
- [ ] Verify WCAG 2.1 A/AA scan, keyboard focus/order, accessible names, dialog focus management, contrast, touch target/reachability, and no horizontal overflow; review findings rather than treating zero automated findings as full accessibility acceptance.
- [ ] Verify offline, slow network, API 4xx/5xx, stale cache/service-worker update, browser refresh, and local server stop/restart flows.
- [ ] Confirm no public network requests occur in local Direct Home workflows unless the user explicitly starts a separately authorized integration.

### 4. Native desktop

- [ ] Run existing native Python/UI suites and generated control inventory checks (inventory is wiring evidence, not action success).
- [ ] Open Windows app on supported Windows versions; verify local warning appears only in explicit Direct Home, Home opens, navigation and every native control works, and normal mode retains auth gates.
- [ ] Test keyboard, accessibility tree, screen scaling, minimum window size, high contrast, appearance preferences, notification permissions, restart, crash recovery, and safe shutdown.
- [ ] Verify local data directory selection, permissions, backup/restore, updates, and uninstall/reinstall do not silently lose or expose user data.
- [ ] Verify packaged release is signed as required, launches normally, and cannot enter Direct Home even if a user sets the development flag.

### 5. Mobile clients

- [ ] Run full Android unit, instrumentation, emulator matrix, release build, and clean install/upgrade/data migration checks.
- [ ] Run full iOS unit/UI suite and supported-device simulator matrix; verify release configuration and signing.
- [ ] Repeat physical Android and iPhone acceptance for onboarding/auth, deep links, offline/resume, permissions, notifications, accessibility, rotation, backgrounding, data plane, and recovery.
- [ ] Prove Direct Home is restricted to the explicitly configured local debug path; release binaries keep it disabled.
- [ ] Test mobile-to-desktop continuity and owner/device approval only in the normal authenticated mode.

### 6. Data, workspaces, and migrations

- [ ] Test all supported entity classes (Project, task, milestone, Project file, Knowledge, Memory, Product, Sensorium, and remaining registered types) across each storage policy and verify canonical records.
- [ ] Verify changing a policy affects new writes only unless the user explicitly invokes a governed move; never silently move existing data.
- [ ] Verify sensitive Memory and Sensorium remain device-only; cloud sync and backup remain explicit independent opt-ins.
- [ ] Test import/export, versioned backups, malformed/oversized/duplicate inputs, restore to a separate workspace, conflicts, partial failure, retry, and audit trail.
- [ ] Test Workspace create/edit/archive/restore/link/unlink/cover/profile/sections, offline drafts, explicit owner review, restart recovery, and file bytes/readback.
- [ ] Test upgrade from representative existing databases with realistic volume and interrupted migrations; confirm data counts, integrity, rollback strategy, and backup recovery.

### 7. Modules, capabilities, providers, and labs

- [ ] Maintain an acceptance row for every item in `FEATURE_INVENTORY.md` and `UI_SCREEN_INVENTORY.md`: implemented surface, service/API, persistence, permission, tests, known gaps, owner, status.
- [ ] For every listed module, test real end-to-end success and failure, not just availability or a demo/fixture response.
- [ ] Test each registered skill/tool/workspace/lab action: discovery, permissions, approval, execution, observable result, evidence, revocation, and recovery. Keep simulation clearly distinct from real execution.
- [ ] Test all supported model/provider/connector integrations with documented consent and sandbox accounts, plus unavailable/revoked/timeout states. Record capabilities that are experimental or not supported.
- [ ] Verify outbound actions (email, browser, files, code, devices, workflows, payments if any) require the right approval and produce audit evidence; test cancellation and emergency stop.
- [ ] Test Sensorium only on supported physical hardware with explicit consent; simulated sensor feeds do not qualify physical behavior.

### 8. CI, performance, operations, and release

- [ ] Execute and record all **45** workflow files on the exact candidate; verify required branch protections and no skipped release gate.
- [ ] Load, soak, memory, startup, shutdown, and resource tests at documented single-user and expected scale; test degraded disk/network/provider conditions.
- [ ] Validate logging, metrics, alerts, redaction, crash reports, support bundle privacy, and incident/restore runbooks.
- [ ] Perform dependency/SBOM, vulnerability, secret, license, and packaged artifact scans; review and resolve exceptions.
- [ ] Verify install, upgrade, rollback, backup recovery, signed artifacts, version metadata, and support documentation on a clean machine.
- [ ] Require independent product/security review of the exact release candidate and explicit sign-off for all residual partial/experimental/blocked items.
- [ ] Only after all gates pass, consider a separately authorized release; this checklist does not authorize deployment.

## What “100% complete” means here

There is no defensible single percentage from test counts. Passing 4,491 collected Python cases does not mean all 169 browser scripts, 45 CI workflows, every native/mobile control, physical hardware, hosted providers, and release security have passed. Call the product complete only when every inventory row has an accepted requirement, implementation evidence, passing tests on the exact clean candidate, and no unresolved release-blocking gap. Mark unsupported or experimental capabilities explicitly rather than counting them as complete.

## Latest source-exact full-suite result

- [x] Commit 112af3af257a45dfc031cd8a11d42ecbfb1260f0: python -m pytest -q --disable-warnings completed with **4,477 passed, 8 skipped, 8 subtests passed, 78 warnings** in 18:13. Source files matched the commit; unrelated generated screenshots, qualification artifacts and scratch directories remained dirty. This verifies the Python suite only; browser, native, platform, provider and release gates remain open.

- [x] GitHub Actions on exact code commit 01a407cf62a74863c6571dbb0857d95eca139ab: full Python suite **4,481 passed, 5 skipped, 8 subtests passed, 77 warnings** in 4:20; all **7/7** workflow checks succeeded. The run includes the Linux Qt runtime and cross-platform inventory fixes. This is whole-suite and CI evidence, not proof that all browser journeys, native/physical-device flows, external providers, or release gates are complete.

### 2026-12-06 continuation verification (local, not release qualification)

- [x] On branch `feat/local-direct-home-dev-20261114`, the changed Skills Lab validation prompt/repair behavior and regression test passed focused coverage: `pytest -q tests/test_intelligence_lab_phase2.py tests/test_intelligence_lab_skills_api.py tests/test_pwa_session_middleware.py tests/test_direct_home_native_notice.py` (**41 passed**).
- [x] The malformed-placeholder regression also passed against the local model in the browser harness (**1/1**). The model produced invalid input placeholders on its first response; the repair prompt returned a validated data-only draft on retry. No real action executed.
- [x] Fresh local-media fixtures were used to rerun the previously fixture-blocked live voice and media browser journeys; both passed. Across the prior 95-case browser batch and these targeted reruns, all 3 initial failures passed after code or fixture corrections; one scheduled reminder journey remains time-gated/skipped. This is not one clean 95/95 batch and does not close the full 169-script gate.
- [x] Full Python suite on source committed as `3c7c04232b38ebc99ca839da0170293229e42eee`: **4,480 passed, 7 skipped, 8 subtests passed, 77 warnings** in **18:32**. The run completed immediately before commit with the same tracked source contents; generated artifacts remained outside the commit. This does not replace the clean-checkout/release qualification, full browser matrix, native/mobile/device, provider, migration, or release gates above.

- [x] Exact pushed code commit `01301482da2cf0e61ae755bb1d9b9798278c4e77` on 2026-12-06: GitHub CI full Python suite passed **4,486**, skipped **5**, passed **8 subtests**, with **77 warnings**, from **4,491 collected cases**. UI inventory consistency passed; six of seven workflow checks succeeded. Direct Home Windows run `47607469315` was still executing its qualification step at the time of this update, so the 78-journey result is not yet known.
- [x] Local exact-source focused verification: Direct Home session/config regression tests passed **36/36**; `direct_home_normal_auth_browser` and `direct_home_access_bypass_browser` passed **2/2** on two isolated runs (4 observed runs). The normal run returned 401, kept Home gated, and issued no trusted cookie; explicit loopback opt-in opened Home while owner setup, recovery, profile, sign-in, and device approval remained unavailable.
- [x] Inventory consistency checks on the pushed source: `validate_ui_truth.py` covers 64 required screen IDs with **58 partial, 6 experimental, 0 missing** statuses; `validate_product_truth.py` validates 39 capability rows (**1 complete, 28 partial, 6 experimental, 4 blocked**). These validators confirm inventory consistency, not full runtime behavior. This checklist currently has **77 gates: 27 checked, 50 open**; a checked inventory line does not close a product capability or release gate.

### 2026-12-06 follow-up on current feature branch

- [x] Commit `343c77a2cdb86421094a7513e6b6ace6938a2d30` on `feat/local-direct-home-dev-20261114` warmed the SQLite notification store before measuring steady-state batches. The prior CI sample showed one cold first write at 2,168 ms, followed by 84 ms and 114 ms; the 2,000 ms threshold is for steady-state batch throughput, not first-file initialization.
- [x] Focused local regression on that exact source: `python -m pytest -q tests/test_config_strict.py tests/test_direct_home_native_notice.py tests/test_ios_direct_home_boundary.py tests/test_p3_iphone_pwa.py tests/test_pwa_session_middleware.py tests/test_pwa_sessions.py tests/test_worker_registry.py tests/test_project_work_api.py tests/test_project_autonomy_runtime.py tests/test_project_autonomy_api.py tests/test_work_performance_qualification.py` — **137 passed**, one existing deprecation warning, 1:42.
- [ ] No GitHub Actions run was associated with commit `343c77a2` when checked. The focused local pass is not a replacement for branch CI or the clean-candidate release matrix; product-completion gates above remain open.

### 2026-12-06 Windows self-development readiness check

- [x] Inspected the running Main Vishnu Windows application and its local project task. The native window is open on Home and shows the Direct Home loopback warning. The project task “Complete and qualify Main Vishnu” recorded a start event and then failed; the current project overview reports 0% complete, no active work and no deliverables.
- [x] Inspected the separate canonical WorkPlan v1. It reports “Ready” at 100/100, but runtime state is 0 active and 0 verified complete. The scope order has no governed tool/action; the coding order is assigned `desktop_file_read`; verification is assigned `web_search_browser`; delivery is assigned `system_info`. No project source files are attached. This readiness score does not prove execution readiness.
- [x] Project autonomy remains Assisted. The owner Engineering Autonomy runtime is separately protected: its policy defaults to Analyze, and changing policy or executing an engineering WorkOrder requires a fresh trusted-owner verification. Direct Home has no fresh owner reauthentication, so the native app has not started repository self-coding. No permission or authentication gate was changed in this check.
- [ ] Enable bounded local repository coding only after the owner chooses the requested local-only opt-in or completes the existing owner verification flow. Keep production auth, V1.0, user data, migrations, push, merge and deployment outside the permission scope.
- [ ] Repair and re-qualify the WorkPlan so every implementation order has an explicit repository/path scope and a governed repository-mutation action; then execute and verify a real local candidate. The previously stored project task failure is not a successful work run.
- [x] Exact source state observed: branch `feat/local-direct-home-dev-20261114`, HEAD `96a4fb00bf01ae167f4b63424799ce486109d034`. Generated screenshots and qualification artifacts remain dirty and must not be swept into a source commit. The latest focused 137-test result is recorded above for commit `343c77a2`; GitHub Actions had no run associated with that commit when last checked. No new tests were run for this UI audit.

### 2026-12-06 guarded WorkPlan replan follow-up

- [x] Added a reviewed `Replan WorkPlan` action to the canonical Projects UI and a trusted-session-only `POST /iphone/api/projects/{project_id}/work/{plan_id}/replan` endpoint. It replans only the latest plan when its project goal and constraints still match; changed project inputs require a fresh WorkPlan.
- [x] The replan uses the existing hierarchical planner, readiness review, P10 versioned replan rules and WorkPlan delta/history projection. The server preserves completed work/evidence and rejects running, approval-pending, verifying, recovering, uncertain, terminal, or otherwise policy-blocked transitions. The UI disables replanning while guarded work is in flight. This adds no code-writing tool, execution permission, authentication bypass, or production behavior.
- [x] Exact pushed source commit: `27be18c0a7c4b38939886bffb271a2adadeb1957` on `feat/local-direct-home-dev-20261114` at `vishnu-v3/feat/local-direct-home-dev-20261114`. The remote ref was read back and matched. Only the 8 implementation/test files were included; pre-existing generated screenshots and qualification outputs remain outside the commit.
- [x] Focused Python coverage on the exact source: Projects Work API, hierarchical planning/worker review, versioned replanning and capability/playbook qualification — **36 passed, 1 existing Starlette deprecation warning**. The project API route test verifies unauthenticated replanning returns 401 without changing the plan; a trusted owner session reaches the existing reviewed planner.
- [x] `tests/projects_canonical_work_browser.mjs` passed at phone and desktop viewports, including disabled replan during pending approval and successful UI refresh to a new version when no guarded work is active. Node syntax checks passed for the Projects UI, its loaders, and service worker; `git diff --check` passed.
- [x] Reopened the running local Vishnu app: the current WorkPlan page now displays `Replan WorkPlan`, and the local Direct Home warning remains visible. Its task is still **not self-coding**: project autonomy is Assisted, live runtime shows 0 active / 1 ready / 0 approval / 0 blocked, the scope task lacks an executable governed action, implementation only has `desktop_file_read`, verification has `web_search_browser`, delivery has `system_info`, and there are no verified deliverables. The recorded project task remains failed.
- [ ] Owner must complete the app's existing fresh trusted-session verification before any engineering policy change or governed repository mutation. The project still needs a concrete repository/path scope and an approved write-capable coding action; do not treat readiness score or this planning-only replan as implementation. Production authentication, V1.0, user data, migrations, merge and deployment remain protected.
- [ ] No GitHub Actions run or full repository suite was run for `27be18c0`; native/mobile/provider/release qualification and the product gates above remain open.

### 2026-12-06 live self-development recheck

- [x] A separate native Windows Vishnu run is now active from `scripts/start_windows_dev.ps1 -DirectHome -EnableSelfDevelopment`, using loopback port `8892` and isolated data directory `%TEMP%\vishnu-codex-selfdev-20261206a`. The public access-options endpoint confirms Direct Home and confirms owner setup, sign-in, recovery and enrollment are unavailable in this local run.
- [x] The trusted local Engineering summary confirms the runtime repository is `vaishnavsawant1994-stack/Vishnu-V3`, but owner Engineering Autonomy remains `analyze`; recent engineering work is **0** and the project list is **empty**. This run has therefore not started coding. It is separate from the prior 8891 local web runtime and its failed “Main Vishnu — Product Completion” task.
- [x] The requested local code-write policy change to `review_candidate` was not applied: automatic approval review rejected the persistent change because it would enable repository writes without fresh owner verification. The policy remains unchanged. The app still has no canonical project WorkOrder carrying an explicit V3 repository and path scope.
- [ ] Complete fresh owner verification in Vishnu before changing Engineering Autonomy to a write-capable mode. Then create a bounded WorkOrder with explicit repository/path scope, run it in the isolated candidate workspace, and verify its results. Existing remote push, merge, deployment, production authentication, V1.0, user data and migrations remain outside that task's authority.
- [ ] Exact source branch at recheck: `feat/local-direct-home-dev-20261114`, pushed HEAD `21e0278bbf229d75f231e09225527f12d9d412ba`. The 36 focused Python tests, responsive browser qualification and syntax checks for the replan feature are recorded above. No new source tests or GitHub CI run were performed during this live-process check.

### 2026-12-06 local WorkPlan repository-scope follow-up

- [x] The Projects WorkPlan creation view now accepts an optional list of exact relative repository file paths for local code work. The request is accepted only when Direct Home, the self-development launcher flag, loopback host, local repository root and the exact Main Vishnu V3 remote are all present; hosted-runtime markers disable it.
- [x] The server normalizes and validates each requested path, rejects traversal, Windows-style paths, globs, secret-bearing files and protected Engineering paths, and records only `vaishnavsawant1994-stack/Vishnu-V3` plus the explicit paths on the P10 goal. The P10-to-WorkPlan projection carries that same scope to every WorkOrder, including reviewed replans.
- [x] This is scope recording only. It does not change Engineering Autonomy from Analyze, satisfy fresh owner verification, grant code execution, or grant push/merge/deploy authority. Existing engineering runtime gates remain authoritative.
- [x] Focused Python regression on the implementation source: `tests/test_project_work_api.py`, `tests/test_projects_canonical_work_ui.py`, `tests/test_strategic_work_planner.py`, and `tests/test_project_autonomy_runtime.py` — **43 passed**. Coverage includes non-local/hosted rejection, unsafe paths, exact V3 scope propagation and scope preservation across replan.
- [x] `tests/projects_canonical_work_browser.mjs` passed at mobile and desktop sizes, including submission of two exact file paths. Node syntax checks passed for the modified UI, loaders, service worker and browser test; `git diff --check` passed.
- [ ] No repository coding task has been executed by the Vishnu Windows app. The owner must still complete the in-app fresh verification gate, create a scoped project WorkPlan in the self-development run, and authorize an engineering WorkOrder through the existing policy and review flow. Product completion and full release qualification remain open.

### 2026-12-06 coding-scope readiness gate

- [x] Deterministic WorkPlan review now holds any `coding` or `engineering` WorkOrder unless both the parent goal and the order carry explicit repository and file-path scopes. This prevents an unscoped code plan from being reported as ready, even if a planner proposes one.
- [x] Existing strategic planner fixtures now include a bounded V3 code path; a regression test proves an unscoped coding WorkOrder is held with explicit blockers. No tool, autonomy mode, owner verification, or engineering execution authority was added.
- [x] Focused Python regression across reviewer, strategic planning, Projects API/UI contract, project autonomy, Forge execution bridges, worker registry and engineering governance — **79 passed**. The responsive browser scope-submission run and JS syntax checks remain passing from the immediately preceding source state; no browser code changed in this follow-up.
- [ ] The app still has not produced or executed a real repository code WorkOrder. Fresh owner verification and a write-capable Engineering Autonomy mode remain mandatory; the full product and release checklist remain open.

### 2026-12-06 Direct Home security gate recheck

- [x] Against exact source commit `0da3f1d4cffc455eb12fbc0a09dd1a09780621d0`, ran `tests/test_config_strict.py`, `tests/test_pwa_session_middleware.py`, `tests/test_first_run_onboarding.py`, `tests/test_p3_iphone_pwa.py`, `tests/test_owner_access.py`, `tests/test_owner_access_atomicity.py`, `tests/test_owner_engineering_controls.py`, `tests/test_owner_engineering_api.py`, `tests/test_web_path_compat.py`, `tests/test_ios_direct_home_boundary.py`, and `tests/test_direct_home_native_notice.py` — **138 passed**.
- [x] The run covered default-off and explicit opt-in, malformed/hosted settings, public bind and proxy rejection, disabled owner setup/recovery/passkey routes in Direct Home, server session issuance/revocation, owner/password/recovery/passkey behavior, Engineering fresh-owner checks, loopback-only Windows launch configuration, and iOS debug-only Direct Home wiring.
- [ ] Release builds for web, Windows, Android, and iOS and packaged-artifact inspection remain open; this test result is not release qualification or proof that no production artifact can expose the bypass.

### 2026-12-06 exact pushed-source CI and inventory recheck

- [x] Re-read `feat/local-direct-home-dev-20261114` from GitHub and the local V3 checkout: exact HEAD is `86c53b208091bbf288ebe5b57d42e0c074b3f939` (`Record Direct Home security requalification`). No tracked source changes were present; generated screenshots, qualification outputs and temporary scratch directories remain outside this audit update.
- [x] GitHub Actions for that exact commit completed **6/6 workflows successfully**: CI run `47618895829`, Data Plane Qualification `47618895808`, Qualification Evidence Closure `47618895813`, Cybersecurity Assurance `47618895815`, Voice Lab Qualification `47618895781`, and Governed Release Authority `47618895799`. The CI job's `pytest -q` step and all other listed job steps completed successfully. The available job summary does not expose a test-case total, so none is inferred here.
- [x] Re-ran `scripts/validate_product_truth.py`: **39** capability rows validated (1 COMPLETE, 28 PARTIAL, 6 EXPERIMENTAL, 4 BLOCKED, 0 MISSING). Re-ran `scripts/validate_ui_truth.py`: **64** canonical screen IDs and **160** platform classifications passed consistency checks. These are inventory consistency results, not implementation/runtime acceptance.
- [ ] Overall completion remains unproven. All 169 browser journeys have not passed as one clean release matrix; exact clean-candidate release builds and package inspection, Android/iOS/device acceptance, hosted providers, migrations/data restore, all-feature action/error outcomes, and independent review remain open as listed above.
- [ ] The Windows Direct Home session remains analysis-only for engineering autonomy. The app has not executed a repository coding WorkOrder; fresh trusted-owner verification and a reviewed bounded write action are still required. This audit update does not grant the app new authority, change authentication, or authorize merge/deployment.
