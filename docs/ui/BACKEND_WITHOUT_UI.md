# Backend Without Adequate UI

**Discovery baseline:** `4ec735de327f2bab6dccb774e2a9c28ef4fc44af` (the rows below are reconciled with the later implementation evidence in [`MISSING_SCREEN_REPORT.md`](MISSING_SCREEN_REPORT.md)).

This report includes backend capability only when the owner reasonably needs to see, configure, authorize, revoke, recover or understand it. Infrastructure that is correctly internal is listed separately.

| Capability | Backend authority/evidence | Owner need | Recommended surface | Full page? | Priority | UI truth |
|---|---|---|---|---|---|---|
| First-run data placement | `data_plane/`; PWA/Desktop first-run expose `device_only`, `progress_only`, `sync_everywhere`, `on_demand` | Know/control where data may live before creation completes | ONB-005 Data Placement Policy | Wizard step | P1 | PARTIAL — canonical Data Plane writes exist; native parity and interruption/restart acceptance remain open |
| Final setup review | identity, device, recovery, privacy, provider and data-policy authorities | Verify what was selected before entering Home | ONB-008 Setup Review & Completion | Wizard step | P1 | PARTIAL — PWA/Desktop review exists; native parity and full acceptance remain open |
| Storage-provider detail | `data_plane/storage_fabric.py`, provider detail projection and governed movement capability | Understand destination, consent, verification and transfer status | DAT-002 under Data & Storage | Yes/detail | P1 | PARTIAL — owner-gated PWA read detail exists; full lifecycle and failure/retry qualification remain open |
| Accessibility organization/parity | Desktop local Preferences persist high contrast, reduced motion, accent color, density and text size; PWA trusted-device preferences persist high contrast, reduced motion and text size | Discover and control supported accommodations consistently | SET-003 Appearance / SET-005 Accessibility | Settings subsection | P1 | PARTIAL — native shared-style consumers now read saved Appearance choices; independent native styles, whole-product keyboard, screen-reader and platform acceptance remain open |
| Sensorium provider status/evidence | Sensorium native/emulator/simulator/VM provider and evidence APIs | Inspect availability/qualification without low-level command access | SEN-002 Advanced Sensorium Status | Advanced page | P2 | PARTIAL — read-only Desktop/PWA status and evidence projections exist; live availability and physical-device qualification are unverified |
| Self-update/release status | `updates/`, packaging/release/signature/reproducibility systems | Know installed version, release authority and safe restart/recovery | SYS-003 Updates | Settings page | P3 | PARTIAL — PWA status surface exists; no signed in-app installer is connected |
| Product/about identity | build/version/license/third-party notice data exists in packaging/docs | See current Vishnu version, proprietary license and notices | SYS-004 About | Settings page | P3 | PARTIAL — PWA About and notices surfaces exist; cross-platform qualification remains open |
| Owner session management | PWA/native owner sessions, rotation/reauth and passkeys exist | See/revoke methods/sessions without viewing tokens | SEC-002 Sign-in Methods & Sessions | Security subsection | P2 | PWA and Android Universal Capabilities list browser/native sessions across active trusted devices for device-admin sessions; remote revocation requires fresh owner verification and cancels session-bound work. iOS UI and configured runtime acceptance remain open. |
| Recovery readiness | recovery codes, encrypted backup/package/restore authority exists | Know whether recovery is actually usable; link restore/lost-device revoke | REC-001 Recovery | Settings page | P1 | PARTIAL/fragmented |
| Device lifecycle detail | `DeviceRegistry`, `DeviceGateway`, scopes/revocation/last-seen | Inspect trust/presence/timestamps/scopes; edit scopes from an owner-verified session; revoke or mark lost and understand continuity | DEV-002 Device Detail | Yes/detail | P1/P2 | PARTIAL — PWA details and scope editing use canonical authorities; password/passkey reauthentication is now supported by canonical session-bound authorities; lost-device continuity and native qualification remain open |
| Capability governance | OpenAPI/MCP catalog, approvals, vault, audit, revocation | Inspect risk/credentials/history/revoke | CAP-001/002 | Yes | P1 | PARTIAL — Direct Home links to the real manager; live OpenAPI discovery, safe detail, dummy credential connect/rotate, confirmed revoke, and secret-redaction journeys pass; MCP, external execution, write approval, native parity, and broader outcomes remain open |
| Security/audit history | `SecurityHistoryProjection` over canonical audit rows | Understand sensitive actions without secrets | SEC-003 | Yes/Advanced | P2 | PARTIAL — PWA and desktop safe read-only listings exist; related-entity navigation and visual/accessibility qualification remain open |
| Owner security posture summary | `OwnerAccessStore`, `DeviceRegistry`, `BackupService`, `SecretVault`, `ToolRegistry`, `SecurityHistoryProjection` | See sign-in methods, trusted/revoked device counts, recovery artifact counts, vault availability, emergency-stop state, and recent safe security events together | SEC-001 | Desktop/PWA | P1 | PARTIAL — desktop overview now aggregates bounded read-only status and links to canonical owner controls/history; session-management and verified-restore readiness remain fragmented |
| Approval queue | `ApprovalManager`, `ApprovalsProjection` + approvals-center APIs/events | See pending decisions consistently | APR-001 Approvals / Inbox | Dedicated page and context | P1 | PARTIAL — dedicated Desktop and PWA queues use the canonical projection; visual/accessibility and decision-outcome parity remain open |
| Computer/browser control status | authenticated `/system/status`, `/devices`, ToolRegistry and emergency-stop authority | See registered control tools, current trusted device/scopes, risk and stop state; stop all tool actions when needed | CTL-001 | Settings → Computer & Browser Control | P2 | PWA status panel reads canonical runtime/device state and provides the confirmed global stop plus an independent local-runtime switch. The switch defaults off, persists locally, requires fresh owner verification, and does not grant the separate per-device computer:control scope; prepared actions recheck it. Direct Home browser and backend tests pass; native parity, exact-SHA visuals, and all outcome states remain open |
| Project/work authority | projects + WorkOrder aggregate/evidence/claims/recovery APIs | Track long-running work and proof | WRK/PRJ screens | Desktop/PWA | P2 | PARTIAL — Desktop and PWA expose Live Work and canonical Work detail; some project sections, full lifecycle journeys, and visual/E2E acceptance remain open |
| Everyday timeline | `EverydayIntelligence` task/reminder lifecycle and timeline API | See and manage today's saved tasks and reminders | ACT-001 Today | Desktop/PWA | P2 | PARTIAL — desktop lists persisted items and supports Complete/Snooze; source-item continuation and cross-platform visual acceptance remain open |
| Activity timeline | `ActivitiesProjection` over canonical audit rows | Review recent recorded actions, inspect safe detail, and find related work | ACT-002 Activities | Desktop/PWA | P2 | PARTIAL — desktop has category/status/time/search/project/system filters, cursor paging, redacted correlated detail and validated navigation to Project, Conversation, Knowledge, Memory and Today records; full event-source, visual and accessibility acceptance remains open |
| Workflow overview and run history | `AutomationEngine` + `AutomationWorkflowProjection` | Inspect saved schedules, workflow policy, and bounded run results | AUT-001 / AUT-002 | Desktop/PWA | P2 | PARTIAL — desktop now has a searchable, read-only workflow/detail/history page; mutations remain in the existing PWA workflow workspace and visual/runtime qualification remains open |

## Correctly internal — no dedicated page required

These systems should remain implementation authorities, with only owner-meaningful status/control exposed through other screens:

1. SQLite connection/migration mechanics.
2. Root key derivation/storage internals.
3. SecretVault envelope/nonce/AAD details.
4. ToolRegistry registration mechanics.
5. Approval durability/one-use token internals.
6. Event bus/signal transport.
7. conflict-resolution algorithm internals.
8. lease/replay-protection internals.
9. encrypted transport segment framing.
10. retry/backoff machinery.
11. audit hash-chain mechanics.
12. qualification/evidence persistence implementation.

A missing low-level developer console for these is **not** a product UI defect.
