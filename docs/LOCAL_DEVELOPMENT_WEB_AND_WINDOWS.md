# Local Vishnu development: Web + Windows

Use this workflow to run Vishnu in Chrome and its Windows desktop window against one isolated local development data directory. The desktop embeds the same web application shown in Chrome, so both surfaces use the same layout and UI updates. It does not connect to production and does not use the repository's existing `.local-data` directory.

From the VS Code PowerShell terminal, use `npm.cmd run dev` to start the web runtime and `npm.cmd run desktop` to start the Windows desktop app. (`npm.ps1` may be blocked by the machine's PowerShell policy; `npm.cmd` avoids changing that policy.) Both use the same default isolated development folder. To select another folder, pass the same `-DataDirectory` argument to both npm scripts, for example `npm.cmd run dev -- -DataDirectory 'E:\Vishnu 2.0\dev-data'` and `npm.cmd run desktop -- -DataDirectory 'E:\Vishnu 2.0\dev-data'`. Start the web runtime first if you want Chrome and desktop open at the same time; the desktop reuses that local server.

Both local launchers use Ollama's `nomic-embed-text` for memory retrieval embeddings when `EMBEDDING_MODEL` is unset. An explicit `EMBEDDING_MODEL` environment value is preserved. This is separate from the chat model setting and keeps local retrieval from accidentally requesting a cloud-only embedding model.

## Optional Direct Home mode

To skip welcome, owner setup, sign-in, passkey, device approval, and recovery screens for local UI development, explicitly pass `-DirectHome` to either local launcher:

```powershell
npm.cmd run dev -- -DirectHome
```

This shortcut is accepted only when the runtime is not detected as hosted, is bound to loopback, insecure HTTP is enabled by the local launcher, and the connecting client is loopback with no forwarded-proxy headers. Hosted-provider markers include Railway, Render, Vercel, Netlify, Fly.io, Heroku, Cloud Run, Azure Functions, and AWS Lambda. The server refuses to create its synthetic development device in a detected hosted runtime even if the flag is set. It creates a temporary local development device/session so Home APIs work; that device and its sessions are revoked on the next startup when the flag is off or the loopback safeguards do not pass. Direct Home does not create or alter an owner account, password, passkey, recovery code, or production configuration. It hides the first-run access screen, marks owner creation and restore unavailable, and rejects all first-run mutation APIs for requests accepted as Direct Home. Restart without `-DirectHome` to use the unchanged normal owner setup and recovery flows. The launchers turn this flag off by default and set it on only when `-DirectHome` is supplied. The public access-options response reports Direct Home only when the full startup guard accepted it, matching the session middleware. If the guard rejects startup, the normal first-run/sign-in flow stays in place even when the environment flag is set. Omit the switch to return to the normal first-run/sign-in flow. Never set this flag for a hosted runtime.

Starting with `-DirectHome` also attaches the isolated Intelligence Lab in **SIMULATE** mode so Skills Lab is usable during local product development. Lab state is written under the selected development data directory in its own `intelligence-lab` folder. Simulation never invokes Core tool handlers, and any governed Core action remains subject to normal owner approval. Use `-DisableIntelligenceLab` with `-DirectHome` to keep the Lab off for a particular local run. Without Direct Home, the Lab remains off.

## Start the web app

Open a PowerShell terminal in `E:\Vishnu 2.0` and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start_web_dev.ps1 -DirectHome
```

Keep this terminal open. Visit:

- Web app: <http://127.0.0.1:8771/web/>
- Screens 11â€“15 sample preview: <http://127.0.0.1:8771/web/campaign-demo>

The sample preview is for visual review and uses local fixture data. With -DirectHome, the normal web app opens Vishnu Home directly in the isolated local development runtime. Without the switch, the regular welcome and owner setup flow remains active; on a fresh runtime, create the local owner in the browser and save the one-time recovery codes.

If the setup page asks for a **Local runtime setup code**, it is not being served with the local-development settings. Stop the web server currently using port 8771, then start it with the command above and reload `http://127.0.0.1:8771/web/`. The local loopback flow never needs a hosted runtime bootstrap code. Do not paste a production/hosted secret into local browser setup.

If setup was interrupted after the owner account was created, the welcome screen resumes the final Phase 1 flow at the server-confirmed checkpoint. It does not create a duplicate owner. Recovery codes are shown only once; if setup resumes at recovery and you no longer have them, choose **Generate New Codes**, save the new set, then confirm and continue. Generating a fresh set invalidates the old codes.

The setup-only browser claim is renewed from the already enrolled first device when it expires, so a long pause does not require recreating the owner or resetting local data.

If the web app says this browser is not trusted or its saved sign-in credential is invalid, the browser's trusted-device session is missing or no longer valid. This does not mean the Vishnu account or its local data was deleted. Return to the welcome screen and choose **I already have Vishnu** to sign in with the owner method you configured. Do not choose **Create my Vishnu** again; that would attempt to create another owner instead of restoring this browser's access.

In the current Phase 1 flow, **Restore Vishnu** opens recovery options and verification. Recovery-code verification restores account access; it does not import a backup archive. Importing `.vdr` or `.paibackup` data remains a separate data-restore operation. Web sign-in from an untrusted browser creates a pending device-join request; approve it from an existing trusted web session under **Settings → Trusted Devices**. Approval currently requires the configured owner password, so passkey-only owners need another approved owner-verification path before using this join screen.

During maintenance restore, existing SQLite databases are updated through SQLite's online backup API instead of replacing their files. This avoids Windows file-sharing errors when a database handle is still open and allows SQLite to coordinate readers. Continuation authority is host-local: portable imports preserve the target ledger and reconstruct only the authenticated checkpoint/transfer grant; an already-initialized target is rejected before any restore writes.

## Start the Windows app

After the web app has started, open a second PowerShell terminal in `E:\Vishnu 2.0` and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start_windows_dev.ps1 -DirectHome
```

The desktop app opens a native window that hosts the same local web interface. If the web server is already running on the selected port, the desktop reuses it. Otherwise, the desktop starts the local web runtime itself with the selected mode. Chrome and the desktop then share the same runtime and data directory.

## What is and is not shared

Chrome and the embedded desktop window connect to the same local web runtime. Screens 11â€“15 remain a web preview and do not represent native Windows or mobile-specific layouts. The Android companion has a debug-only, server-confirmed loopback Direct Home route. The iOS companion now has the same opt-in source path; it still needs an Xcode build and simulator/device qualification. Mobile builds are not qualified by the checks below.

The development data directory defaults to `%TEMP%\vishnu-owner-fresh-20261023`. Both launchers use port 8771 and the same folder. The Windows app stores its trusted-browser cookies in that folder so the first-device setup can resume securely after an app restart. To use a different isolated folder, pass the same `-DataDirectory` value to both launchers. Do not point these launchers at `.local-data` or another owner-data directory.

Stop each app with `Ctrl+C` in its terminal or close the desktop window. Stopping does not remove development data. The `-ExecutionPolicy Bypass` option applies only to that PowerShell invocation; it does not change the machine's policy.

## Useful checks

From the repository root:

```powershell
node tests/campaign_demo_live_browser.mjs
python -m pytest tests/test_web_path_compat.py tests/test_genesis_native_ui_contract.py -q
```
### Local image and scanned-PDF OCR

Knowledge image and scanned-PDF extraction uses an approved local OCR provider. On Windows, install Tesseract separately or point `VISHNU_TESSERACT_CMD` to its `tesseract.exe` before starting Vishnu. `TesseractOcrProvider(command=...)` takes precedence, followed by `VISHNU_TESSERACT_CMD`, then the `tesseract` executable on `PATH`. Vishnu checks that the engine and at least one language pack are usable before advertising image-upload support; if readiness fails, image upload remains unavailable and no external OCR fallback is used.
