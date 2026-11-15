# Vishnu OS Screens 16–20 — actual implementation and remaining qualification

**Status: draft foundation. Not complete. Not merged. Not deployed.**

This PR adds a real vertical slice for the supplied visual references. Reference images are targets, NOT screenshots of running software. A passing package build never proves visual parity.

## Architecture

- Web UI hooks into the canonical /iphone PWA shell, reusing the authenticated Vishnu conversation bridge.
- New owner-scoped, versioned SQLite Workspace registry stores organization metadata, validated Project/Knowledge references, reviewed section settings, and saved Studio layout references.
- Project authority remains the existing ProjectStore / ProjectWorkforceStoreAdapter. No duplicate Project, Agent, Work, approval, device, memory, knowledge or capability runtime is created.
- Read-only work and attention data come from the existing canonical projections.
- Command Center only navigates or initiates existing user interfaces. It does NOT parse and execute privileged arbitrary commands.
- Existing Genesis and earlier Vishnu screens remain the core application; one short-landscape Home layout fix is included.

## Feature truth table

| Screen | Implemented first slice | Missing / not qualified |
|---|---|---|
| 16 Command Center | Keyboard entry, responsive modal/sheet, command filtering, Workspace search, phrase-based suggestions for allowlisted destinations, review-before-navigation, owner-scoped persisted recents | Contextual/AI intent, governed privileged command execution, voice |
| 17 Workspaces Library | Owner-scoped listing, cards and uploaded covers, query across Workspace and linked canonical Project name/description/goal, pinned/status filters, select/inspect, pin/archive, file/agent counts | Full resource graph, broader resource-type search |
| 18 Workspace Creation | Nine templates, name/description, reviewable template-based section recommendations, persisted section choices, optional validated cover upload, persistent create, idempotent request retry, contextual AI prompt | AI-generated setup recommendations; automatic modules beyond the reviewed template configuration |
| 19 Workspace Overview | Linked real Projects and Knowledge references; create Markdown notes from Workspace through the canonical Knowledge editor; linked Knowledge opens the canonical detail or Markdown editor, and Workspace references follow immutable Knowledge updates while preserving the original unlink identity; read-only canonical Work and Attention; Files and Agent memberships from linked Projects; direct references to files within already-linked Projects; Activity feed scoped to linked Projects; context and navigation | Activity from other linked resource types and broader direct resource linking |
| 20 2D Studio | Panel reference layout; add Project, metadata-only Knowledge, versioned Project Code and structured Diagram panels; close/reorder by button or drag-and-drop/focus; responsive grid, list and saved split modes with a keyboard and pointer resizer (30–70% left pane) and phone stacking; linked Project panels show canonical task, milestone and file metadata and open the Project's existing Plan/Files editors; Knowledge panels open canonical Knowledge without copying content; Code and Diagram editors use bounded Project deliverables and preserve immutable versions. Diagram preview validates a versioned JSON graph (1–50 nodes, at most 100 edges), escapes SVG text, supports pointer and keyboard node movement, node add/rename/delete, directed connection creation, and connection selection/label edit/deletion; deleting a node removes attached edges. Source stays synchronized as validated JSON and saves through the linked Project boundary. A read-only 3D projection reuses canonical Visualize Project Maps; Workspace stores only Project and visualization references, verifies the Project is linked on restore, and fetches the visualization through owner-authorized APIs. The live Direct Home browser journey verifies node and connection actions, split resize by keyboard and pointer, saved ratio persistence, phone stacking, 3D preview creation, immutable source history, and saved panel restore. Workspace summaries expose file media types only, not file contents. | Docking and collaboration; document content remains in the canonical Knowledge editor. Native desktop/mobile embedding and reference screenshot parity remain unqualified |

## Platform truth

- Web/PWA: actual code wired through the first-served /iphone shell; test with authenticated owner and real API.
- Windows/macOS/Linux desktop: existing product is PyQt6; canonical reference UI is NOT yet embedded. Native installation and screenshot qualification missing.
- Android: existing companion uses Chrome Custom Tabs. Full in-app Vishnu OS shell is NOT implemented.
- iOS: existing companion uses SwiftUI and Safari. Full in-app Vishnu OS shell is NOT implemented.
- Tablet/iPad: responsive design exists; device-specific screenshot qualification pending.

Do not drop authenticated pages into unrestricted WKWebView/Android WebView merely to say the design appears inside the native app. First define safe session/OAuth/passkey bridging, trusted origins, permission boundaries, cookie handling and lifecycle recovery. Preserve native Sensorium and DeviceGateway capabilities.

## Security gaps and merge gates

1. User authentication, trusted device and ai:chat scope are checked for Workspace API. Project links require a canonical Project; Knowledge links require knowledge:read and filter by the device's allowed access classes, including knowledge:private for private records. File references are accepted only from an already-linked active Project and expose metadata only; file contents remain in the canonical Project store. Other link categories remain blocked until authorization exists.
2. Workspace name/description currently live in a separate SQLite file; optional covers are stored as local image files. Complete classification, encryption-at-rest and backup/restore review before storing regulated or sensitive information. Cover files are local to this runtime and are not synchronized to another device.
3. Layouts reference bounded resource IDs; they are NOT independent resource read permissions. Every future panel must reauthorize actual content on open.
4. Implement data-plane placement policy before allowing Workspace metadata sync across devices. Local-runtime storage is not cross-device synchronization.
5. All visible placeholder/unsupported functions must indicate their unavailability rather than fake outputs.
6. Never merge until exact-head CI, security, responsive/browser, standalone API, and platform qualification all pass.
7. Compare screenshots of the real running UI to all approved desktop/mobile references. The current branch has NOT been fully visually compared.
8. Validate backup, restore, concurrent create, migration, keyboard/screen reader, offline/error states, session revocation and native installed paths.
9. Do not deploy or merge without owner approval.

## Acceptance evidence expected

Actual build screenshots at agreed viewport sizes, UI comparison ledger, working navigation/API contract screenshots, backend tests, owner auth and safety tests, browser E2E, Android emulator, iOS Simulator, Windows/macOS/Linux packaging and installed UI verification.

This is a FOUNDATION PR. Its open work should be continued in bounded follow-up PRs, not misreported as finished.
