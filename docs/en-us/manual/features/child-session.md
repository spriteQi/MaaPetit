# Desktop Avatar

The desktop avatar runs the game in a second Windows logon session on this PC. Automation happens there, so your mouse, keyboard, and current desktop stay untouched: keep working or watching videos while tasks run, and the game window never jumps to the front.

## Requirements

- Windows 10 1803 or later.
- Administrator rights: creating a child session and restarting the remote desktop service both need elevation.
- A working Remote Desktop Service (TermService). If the first connection fails, open "Diagnose and repair" and follow the listed items.

## Open and connect

1. Go to "Settings -> Desktop Avatar" and click "Open desktop avatar".
2. Click "Start and connect" in the window. The first child session takes a few dozen seconds; the window shows "Creating the desktop avatar..." meanwhile.
3. Once connected, the middle of the window is the child session desktop, and a MaaPetit avatar instance is started inside it automatically. Connect the game and run tasks there as usual.

> [!NOTE]
> The avatar instance shares the same configuration file as the main instance. Quitting the main program asks you to close the avatar first, otherwise the programs inside the child session are closed too.

## Title bar and control center

The title bar holds start, hide, switch window, mouse mode, control center, audio, always on top, minimize, and close.

The control center contains:

- **Run the MaaPetit avatar instance**: start one manually when the child session has none.
- **Small window**: shrink the window for background use, click again to restore.
- **Watch mode**: keep the picture but keep your input on this desktop.
- **Fit to window / 1 : 1 display**: stretch to the window or show raw pixels.
- **Keep aspect ratio**: constrain window resizing to 16:9.
- **Send system shortcuts to the avatar**: Alt+Tab and the Windows key go to the avatar; the RDP connection reconnects once when toggled.
- **Send Win+D / Win+Tab**: show the avatar desktop or open its task view.
- **Run as administrator...**: start any `.exe` inside the child session with elevation.
- **Save logon password... / Clear the saved logon password**: for environments that ask for a password on every connection. The password goes to Windows Credential Manager, never to the configuration file.
- **Diagnose and repair**: see below.
- **Close the desktop avatar**: disconnect RDP and log off the child session.

## Game mouse mode

When enabled, pointer motion is forwarded as relative movement, so the camera follows your hand without hitting window edges. Hold `Alt` to stop forwarding temporarily. Unlike BGI, the local cursor stays visible.

## Diagnose and repair

The avatar depends on three system capabilities, and a broken one only shows up as "cannot connect". The panel checks each of them:

| Check | What it looks at | Auto repair |
| --- | --- | --- |
| System too old | Whether the child session API exists | No, upgrade Windows |
| Remote desktop service disabled / stopped | Start type and state of TermService | Yes |
| Remote desktop host disabled | Registry `fDenyTSConnections` | Yes for local setting, no when set by group policy |
| Service taken over by a third-party patch | Whether `ServiceDll` still points to the native `termsrv.dll` | Yes |
| Broken `ServiceDll` value | Missing, empty, or not `REG_EXPAND_SZ` | Yes |
| Service key overwritten | `ImagePath`, `ObjectName`, and dependencies vs defaults | Yes |
| Leftover boot entries | Multi-session patch remnants in scheduled tasks and Run keys | Yes |
| `termsrv.dll` differs from the component store | Compared with `sfc /verifyfile` | Yes |

"Not triggered (all checks)" lists the healthy items, so you can tell "nothing wrong here" from "not checked here".

Repairs back up the old value and read it back after writing. Before restarting the remote desktop service the panel confirms no avatar session is active. `termsrv.dll` restoration first tries the backup left by the patch and rolls back when verification fails; if no backup works it repairs that single file with `sfc`, and only then falls back to a full scan in a new console window (5 to 15 minutes; do not close it).

## Troubleshooting

**Stuck at "Creating the desktop avatar..."**: usually the remote desktop service or `termsrv.dll` was modified. Open "Diagnose and repair" and look at "Needs attention".

**It asks for a password every time**: save it once with "Save logon password...". A rejected password is cleared automatically to avoid locking the account.

**Connected but the picture is black**: make sure the child session actually reached its desktop. If the session exists without an instance, use "Run the MaaPetit avatar instance".

**Want to stop it completely**: use "Close the desktop avatar". Closing the window only hides the picture; it does not log off the session.

**After using the avatar, my browser lost some cookies and all extensions are disabled**

The avatar did not change any browser settings. Windows child sessions **share the same user profile**: the avatar and your desktop run as the same account, so `C:\Users\<name>` (including `%LOCALAPPDATA%`) is one directory. Chromium-based browsers (Chrome, Edge, 360 Chrome, QQ Browser, ...) keep their extension list, cookies, and `Preferences` there and assume only one process writes that profile at a time. Across sessions their single-instance check cannot see the other session's process, so both read and write the same profile; a truncated `Preferences` makes the browser think the profile is damaged and reset it — which shows up as **all extensions disabled and some cookies gone**.

Ways to avoid it (pick one):

- Do not open the same browser inside the avatar. If you need browsing there, use another browser or give the avatar its own profile:
  `"C:\...\360Chrome.exe" --user-data-dir="%LOCALAPPDATA%\360Chrome-avatar"`.
- Keep it to one side: fully quit the browser on your desktop before opening it inside the avatar, and vice versa.
- After the avatar logs in, close any browser or browser background service that auto-started there (the child session also runs the account's startup items).

If the profile is already damaged, re-enable the extensions in the browser; cookies require signing in again. This feature never modifies browser files itself.

**The thorough fix: give the avatar its own account**

Startup items in a child session (Run keys, logon scheduled tasks, services) are executed by Windows **per account at logon**; raising MaaPetit's own privileges does not stop other software from starting, and `HKCU\...\Run` is shared by both sessions — Windows has no "disable startup items for the child session only" switch.

What does work is **logging the child session in as a different local account**: create one (for example `MaaPetitAvatar`) and enter its user name and password in "Save logon password". The avatar then uses a **separate user profile** and a **separate (empty) startup list**, so both the browser profile conflict and 360-style autostarts disappear. The cost is one extra account, and the game and tools must be usable under it.