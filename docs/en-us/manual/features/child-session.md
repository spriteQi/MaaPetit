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
