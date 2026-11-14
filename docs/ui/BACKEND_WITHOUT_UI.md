# Backend Without Adequate UI

**Discovery baseline:** `4ec735de327f2bab6dccb774e2a9c28ef4fc44af` (the rows below are reconciled with the later implementation evidence in [`MISSING_SCREEN_REPORT.md`](MISSING_SCREEN_REPORT.md)).

This report includes backend capability only when the owner reasonably needs to see, configure, authorize, revoke, recover or understand it. Infrastructure that is correctly internal is listed separately.

| Capability | Backend authority/evidence | Owner need | Recommended surface | Full page? | Priority | UI truth |
|---|---|---|---|---|---|---|
| First-run data placement | `data_plane/`; PWA/Desktop first-run expose `device_only`, `progress_only`, `sync_everywhere`, `on_demand` | Know/control where data may live before creation completes | ONB-005 Data Placement Policy | Wizard step | P1 | PARTIAL — canonical Data Plane writes exist; native parity and interruption/restart acceptance remain open |
| Final setup review | identity, device, recovery, privacy, provider and data-policy authorities | Verify what was selected before entering Home | ONB-008 Setup Review & Completion | Wizard step | P1 | PARTIAL — PWA/Desktop review exists; native parity and full acceptance remain open |
| Storage-provider detail | `data_plane/storage_fabric.py`, provider detail projection and governed movement capability | Understand destination, consent, verification and transfer status | DAT-002 under Data & Storage | Yes/detail | P1 | PARTIAL — owner-gated PWA read detail exists; full lifecycle and failure/retry qualification remain open |
| Accessibility organization/parity | Desktop and PWA persist high contrast/reduced motion; PWA also supports text size | Discover and control supported accommodations consistently | SET-005 Accessibility | Settings subsection | P1 | PARTIAL — owner controls exist; whole-product keyboard, screen-reader and platform acceptance remains open |
| Sensorium provider status/evidence | Sensorium native/emulator/simulator/VM provider and evidence APIs | Inspect availability/qualification without low-level command access | SEN-002 Advanced Sensorium Status | Advanced page | P2 | PARTIAL — advanced PWA status/evidence projection exists; live availability and physical-device qualification are unverified |
| Self-update/release status | `updates/`, packaging/release/signature/reproducibility systems | Know installed version, release authority and safe restart/recovery | SYS-003 Updates | Settings page | P3 | PARTIAL — PWA status surface exists; no signed in-app installer is connected |
| Product/about identity | build/version/license/third-party notice data exists in packaging/docs | See current Vishnu version, proprietary license and notices | SYS-004 About | Settings page | P3 | PARTIAL — PWA About and notices surfaces exist; cross-platform qualification remains open |
| Owner session management | PWA/native owner sessions, rotation/reauth and passkeys exist | See/revoke methods/sessions without viewing tokens | SEC-002 Sign-in Methods & Sessions | Security subsection | P2 | PARTIAL/fragmented |
| Recovery readiness | recovery codes, encrypted backup/package/restore authority exists | Know whether recovery is actually usable; link restore/lost-device revoke | REC-001 Recovery | Settings page | P1 | PARTIAL/fragmented |
| Device lifecycle detail | `DeviceRegistry`, `DeviceGateway`, scopes/revocation/last-seen | Rename/inspect scopes/revoke/mark lost and understand continuity | DEV-002 Device Detail | Yes/detail | P1/P2 | PARTIAL |
| Capability governance | OpenAPI/MCP catalog, approvals, vault, audit, revocation | Inspect risk/credentials/history/revoke | CAP-001/002 | Yes | P1 | PARTIAL; strongest existing UI |
| Security/audit history | owner audit/security-events APIs | Understand sensitive actions without secrets | SEC-003 | Yes/Advanced | P2 | PWA present; desktop gap |
| Approval queue | ApprovalManager + approvals-center APIs/events | See pending decisions consistently | APR-001 / Inbox | Page/context | P1 | PWA strongest; desktop gap |
| Computer/browser control status | computer/browser operators + policy/approval authorities | Know whether control is enabled, target device/profile and stop it | CTL-001 | Settings/Advanced | P2 | Desktop partial; PWA gap |
| Project/work authority | projects + WorkOrder aggregate/evidence/claims/recovery APIs | Track long-running work and proof | WRK/PRJ screens | Existing PWA | P2 | Present but needs visual/E2E acceptance |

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
