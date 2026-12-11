# Desktop Avatar (Child Session)

The desktop avatar runs the game in a second Windows logon session on the same PC. The avatar window only shows that session's screen and forwards your input, so automation does not borrow the local mouse and keyboard and the game window never steals focus.

This feature is ported from the `ChildSession` module of [better-genshin-impact](https://github.com/babalae/better-genshin-impact) (BGI below). Behaviour, UI copy, and error handling follow upstream so both sides stay in sync.

## How it works

```text
Root instance (your current session)
├─ Avatar window: AtlAxWin100 from atl.dll hosts the RDP ActiveX control
├─ Named pipe: receives registration and heartbeats from the avatar instance
└─ Temporary scheduled task: starts the avatar instance as the current user,
   with the highest privileges, using an interactive token

Child session
└─ Avatar instance: MaaPetit --child-session; capture, recognition, input, and
   task execution all happen here
```

Three things are required:

1. **Child session API**: `WTSEnableChildSessions` from `wtsapi32`, available since Windows 10 1803.
2. **Remote Desktop Service (TermService)**: it creates the child session. A disabled or stopped service, or a `termsrv.dll` hijacked by a multi-session patch, breaks the connection.
3. **The `ConnectToChildSession` extended property of the RDP client control**: a plain `mstsc.exe` to `localhost` takes over your current session; only a client that sets this property creates a child session and renders it locally. This is why an embedded ActiveX control is required instead of an external RDP client.

## Mapping to BGI

| This repository | BGI |
| --- | --- |
| `client/src-tauri/src/child_session/native.rs` | `Service/ChildSession/ChildSessionNativeMethods.cs` |
| `client/src-tauri/src/child_session/service_native.rs` | `Service/ChildSession/ChildSessionServiceNativeMethods.cs` |
| `client/src-tauri/src/child_session/rdp_host.rs` | `View/Controls/ChildSession/RdpActiveXHost.cs` |
| `client/src-tauri/src/child_session/launcher.rs` | `Service/ChildSession/ChildSessionProcessLauncher.cs` |
| `client/src-tauri/src/child_session/credential.rs` | `Service/ChildSession/ChildSessionCredentialStore.cs` |
| `client/src-tauri/src/child_session/environment.rs` | `Service/ChildSession/ChildSessionEnvironmentCheck.cs` |
| `client/src-tauri/src/child_session/fixer.rs` | `Service/ChildSession/ChildSessionEnvironmentFixer.cs` |
| `client/src-tauri/src/child_session/ipc.rs` | `Service/Instance/*` and `Docs/design/multi-instance-ipc.md` |
| `client/src-tauri/src/child_session/mod.rs` | `Service/ChildSession/ChildSessionService.cs` |
| `client/src-tauri/src/commands/child_session.rs` | Commands of `ViewModel/Windows/ChildSessionWindowViewModel.cs` |
| `client/src/components/ChildSessionApp.tsx` | `View/Windows/ChildSessionWindow.xaml` |
| `client/src/components/ChildSessionDiagnosticsApp.tsx` | `View/Windows/ChildSessionDiagnosticsWindow.xaml` |

### Deliberate differences

- **Control CLSID fallback chain**: BGI always uses `MsRdpClient10`. Some Windows 10 LTSC images do not register that class (`CLASS_E_CLASSNOTAVAILABLE`), so this port tries `MsRdpClient10`, then `9`, then `7`, then `MsTscAxNotSafeForScripting`.
- **Child instance switch**: BGI uses `--instance childSession`. In MaaPetit `--instance <name>` already selects the task preset for autostart, so the avatar instance uses `--child-session`.
- **IPC protocol**: only five messages (`hello`, `status`, `ping`, `shutdown`, `mouseMove`), sent as line-delimited JSON instead of BGI's binary framing. `mouseMove` carries relative motion for game mouse mode and is only sent when the root instance captures motion. Parts of the BGI protocol unrelated to the avatar (WebView unicast, cross-instance task dispatch) are not ported.
- **Password entry**: BGI shows `CredUIPromptForWindowsCredentials`; this port uses an in-app dialog and stores the secret in the same Windows Credential Manager entry.
- **Service state wording**: BGI prints raw English enums in the "not triggered" summary (`start type: Manual`, `state: Stopped`); this port prints localized text. The decisions never read those strings, only the registry `Start` value and `dwCurrentState`, so behaviour matches while the wording differs.
- **Keyword list**: aligned word for word with the 15 upstream markers, including `autoupdate.bat` (it catches renamed tasks that still point at RDP Wrapper Autoupdate). The `tool_keywords_match_upstream` test guards the table.

## Syncing upstream changes

Upstream changes stay inside a small set of files. Keep a partial clone of BGI outside this repository (for example `E:\bot\fork_MaaPetit\_ref\bgi`):

```powershell
git clone --filter=blob:none --no-checkout https://github.com/babalae/better-genshin-impact.git bgi
cd bgi
git config http.sslBackend openssl   # required when schannel fails on this machine
git sparse-checkout init --no-cone
git sparse-checkout set "/BetterGenshinImpact/**/*.cs" "/BetterGenshinImpact/**/*.xaml" "/Test/**/*.cs" "/Docs/**/*.md"
git checkout
```

The anchor commit this port was aligned with:

```text
5d99958ea5c985605798c173b10802345aa5ee12
```

> [!IMPORTANT]
> The anchor comes from the upstream `refactor/20260930` branch, which is the reference for syncing. Upstream `main` is older for this module (compared on 2026-12-10: `Service/ChildSession` has 51 fewer and 8 more lines on `main`), so syncing from `main` would pull a stale implementation.

List the commits that touched avatar files since the anchor with the sync script (it carries the file mapping and can create the clone with `-Clone`):

```powershell
pwsh scripts/sync_bgi_child_session.ps1
pwsh scripts/sync_bgi_child_session.ps1 -Anchor 4118e28      # what changed since an older anchor
pwsh scripts/sync_bgi_child_session.ps1 -RefRoot D:\ref\bgi -Clone
```

The script looks for the clone at `_ref\bgi` next to the repository, then inside it.

Walk through each diff, apply it to the Rust file from the table above, then update the anchor on this page.

> [!TIP]
> Commits that only touch UI copy can be copied straight into the `childSession` block of `client/src/i18n/locales/*.ts`. Commits that change decision logic must be applied to both `environment.rs` and `fixer.rs`.

## Safety boundaries of diagnostics

Among the ten checks, `hello-only` only reports the raw `DevicePasswordLessBuildVersion` value and never triggers on any machine. The other nine behave exactly like BGI.

Repair rules:

- Back up before writing and read back afterwards; a successful write is not a successful change.
- Confirm there is no active avatar session before restarting the remote desktop service.
- Only append service dependencies; when replacing the whole list, carry `DependOnGroup` back as `+group`.
- Integrity of `termsrv.dll` is decided solely by the `sfc /verifyfile` exit code. No hash, version, or signature check is used because the file only has a catalog signature.
- Never kill `sfc`: a `/verifyfile` timeout may terminate it (read-only check), a `/scanfile` timeout may only stop waiting, otherwise the repair turns into a pending boot-time repair.

## First-compile risk list

This module was written on a machine without a Rust toolchain. The places below are the most likely to fail the first `cargo check` because of API shapes, ordered by risk, with the fix to apply.

1. **`launcher.rs` (the only file that uses `windows` crate generated bindings)**. It uses `Win32::System::TaskScheduler`:
   - `CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)` for `ITaskService`;
   - `RegisterTaskDefinition(path, &definition, flags, user, password, logon_type, sddl)` takes `&BSTR` / `&VARIANT` in 0.61; pass an empty `BSTR` for the password;
   - `RunEx(params, flags, session_id, user)` takes `i32` for flags and the session id;
   - `VARIANT_BOOL::from(bool)` for the `SetEnabled` style switches.

   If those signatures differ, keep the change inside this file: replace the failing calls with hand-written vtables (the same technique as `rdp_host.rs`). No rewrite of other modules is needed.

   The call surface is deliberately minimal: only `ITaskService::{Connect, GetFolder, NewTask}`, `ITaskDefinition::{Principal, Actions}`, `IPrincipal::{SetUserId, SetLogonType, SetRunLevel}`, `IActionCollection::Create`, `IExecAction::{SetPath, SetArguments, SetWorkingDirectory}`, `IFolder::{RegisterTaskDefinition, DeleteTask}`, and `IRegisteredTask::RunEx`, 15 call sites in total. Registration info (author, description) and task settings (hidden, battery switches, execution limit) are useless for a task that is registered and deleted immediately, so they are intentionally not called; `TASK_CREATE` is passed as the literal `2` instead of the enum.

2. **Hand-written COM in `rdp_host.rs`**. It only depends on the C ABI, but note:
   - `static EVENT_SINK_VTBL` requires every function item to match the `IDispatchVtbl` field types exactly (`unsafe extern "system" fn`);
   - `std::mem::transmute` converts `GetProcAddress` results into `AtlAxWinInitFn` / `AtlAxGetControlFn`; both signatures must match byte for byte;
   - `const _: () = assert!(size_of::<Variant>() == 24);` must hold; a 32-bit target fails to compile (this module is x64 only).

3. **`&'static Service` in `mod.rs`**. The service is a `OnceLock<Service>` singleton; `start_ticker` / `start_mouse_flusher` take `&'static self`, and `AppHandle` must be `Send + Sync` (true in Tauri 2).

4. **Exit confirmation dialog in `commands/child_session.rs`**. It uses `tauri_plugin_dialog::{DialogExt, MessageDialogButtons}`: `app.dialog().message(..).title(..).buttons(OkCancel).show(|confirmed: bool| {..})`. If the plugin's `show` callback signature differs, switch to `blocking_show()` and adjust the call site.

5. **Child processes in `environment.rs` / `fixer.rs`**. `.creation_flags(CREATE_NO_WINDOW)` needs `use std::os::windows::process::CommandExt;`; `std::path::absolute` needs Rust 1.79 or later (this repo pins 1.99, fine).

6. **Handle ownership in `ipc.rs`**. `File::from_raw_handle` needs `std::os::windows::io::{FromRawHandle, RawHandle}`; once the pipe handle is owned by `File`, do not call `CloseHandle` on it manually. The client side opens the device path directly with `OpenOptions::open(r"\\.\pipe\<name>")`, which works: the path starts with `\\`, so Rust treats it as UNC and passes it to `CreateFileW` unchanged instead of prefixing the current directory. The server opens with `PIPE_ACCESS_DUPLEX | PIPE_REJECT_REMOTE_CLIENTS` to keep remote clients from impersonating an avatar instance; the user SID in the pipe name only prevents cross-user mix-ups, the real access control comes from the creating process's default security descriptor.

> [!TIP]
> Start with `cargo test -p mxu child_session`: the 29 pure-logic cases need no administrator rights and touch neither the registry nor system services, so a single run proves both "it compiles" and "the decisions are right". Only the `sfc` and scheduled-task paths in `environment` need elevation.

## Verification order once a toolchain is available

1. `cargo test -p mxu child_session`: the 33 pure-logic cases need no administrator rights and touch neither the registry nor system services, so one run proves both compilation and the decision logic.
2. `cargo check --locked`: the first full compile. Match errors against the risk list above; fixes for `launcher.rs` should stay inside that file.
3. `cargo clippy -p mxu -- -D warnings` (optional): mostly checks that `unsafe` blocks are documented.
4. Real-machine checks (administrator rights, Windows 10 1803 or later):
   - open the desktop avatar, start and connect, confirm the child session picture appears and its id shows in the status line;
   - run one task inside the avatar and confirm the local mouse, keyboard, and desktop are unaffected;
   - confirm watch mode keeps input local, then leave it and check Win+D and Win+Tab are delivered;
   - toggle "send system shortcuts" and audio, confirm the settings take effect after the automatic RDP reconnect;
   - in game mouse mode confirm the camera follows the hand, and holding Alt returns control to the local cursor;
   - close the avatar and confirm the child session is logged off (`query session` no longer lists it);
   - open the diagnostics panel and confirm all ten checks report a conclusion and that the `termsrv.dll` check reports "matches the component store".

## Known limitations

- The child session and the root session **share one user profile** (Windows loads user profiles per account, not per session). Any app that assumes a single writer for its data can corrupt it when opened in both sessions at once; Chromium-based browsers are the classic case — across sessions their single-instance window is invisible, so both write the same `Preferences` and cookie store, which shows up as **extensions disabled and cookies lost**. This is inherent to shared profiles across sessions and unrelated to this module; see the manual's troubleshooting entry for workarounds.
- Windows 10 1803 or later only.
- The avatar instance shares the same configuration file as the root instance; close the avatar before exiting the root.
- Game mouse mode runs `Raw Input capture -> named pipe -> SendInput relative motion in the child session`. Unlike BGI it does not hide the local cursor; hold Alt to stop forwarding temporarily.
