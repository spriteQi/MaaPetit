"""Build-time transforms for the notepad++ headless Windows build.

The synced branch stays close to upstream main.  This script is applied in
the Actions runner before compiling so upstream merges stay conflict-free.
It:
  * renames the maapetit-web crate to notepad_protable;
  * removes the MaaPetit branding from user-visible strings;
  * turns the headless daemon into a single-process tray shell;
  * generates a neutral icon and favicon.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKIP_DIRS = {".git", ".github", "node_modules", "target", ".build", "artifacts", ".venv"}
SKIP_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".icns", ".bmp",
    ".zip", ".gz", ".tar", ".7z", ".exe", ".dll", ".so", ".dylib", ".pdb",
    ".onnx", ".ttf", ".otf", ".woff", ".woff2", ".mp3", ".wav", ".ogg",
    ".pdf", ".bin", ".dat", ".pyc", ".pyo", ".pyd", ".db",
}
URL_RE = re.compile(r"https?://[^\s\"'<>)\]}]+")


def walk_files(exts: set[str] | None = None):
    for current, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            path = Path(current) / name
            if path.suffix.lower() in SKIP_EXTS:
                continue
            if exts is not None and path.suffix.lower() not in exts:
                continue
            try:
                data = path.read_bytes()
            except OSError:
                continue
            if b"\0" in data:
                continue
            yield path, data


def replace_text(path: Path, old: str, new: str) -> bool:
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return False
    if old not in text:
        return False
    path.write_text(text.replace(old, new), encoding="utf-8")
    return True


def replace_brand_outside_urls(text: str, *, include_lower: bool = False) -> str:
    """Replace brand occurrences while keeping URLs intact."""
    parts = []
    pos = 0
    for match in URL_RE.finditer(text):
        chunk = text[pos:match.start()]
        parts.append(_replace_brand_plain(chunk, include_lower))
        parts.append(match.group(0))
        pos = match.end()
    parts.append(_replace_brand_plain(text[pos:], include_lower))
    return "".join(parts)


def _replace_brand_plain(text: str, include_lower: bool) -> str:
    text = text.replace("MaaPetit", "notepad++")
    if include_lower:
        text = text.replace("maapetit", "notepad++")
    return text


def brand_file(path: Path, *, include_lower: bool = False) -> None:
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return
    updated = replace_brand_outside_urls(text, include_lower=include_lower)
    if updated != text:
        path.write_text(updated, encoding="utf-8")


def rename_web_crate() -> None:
    """maapetit-web / maapetit_web -> notepad_protable."""
    for path, data in list(walk_files()):
        if b"maapetit-web" in data or b"maapetit_web" in data:
            text = data.decode("utf-8")
            text = text.replace("maapetit-web", "notepad_protable")
            text = text.replace("maapetit_web", "notepad_protable")
            path.write_text(text, encoding="utf-8")
    old_dir = ROOT / "client/src-tauri/crates/maapetit-web"
    new_dir = ROOT / "client/src-tauri/crates/notepad_protable"
    if old_dir.is_dir():
        if new_dir.exists():
            shutil.rmtree(new_dir)
        old_dir.rename(new_dir)


def apply_branding() -> None:
    # interface.json: visible name/label and browser title.
    interface_path = ROOT / "interface.json"
    interface = json.loads(interface_path.read_text(encoding="utf-8"))
    interface["name"] = "notepad++"
    interface["label"] = "notepad++"
    interface["title"] = "notepad++"
    interface_path.write_text(
        json.dumps(interface, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    # Frontend visible text. Keep URLs (upstream attribution) untouched.
    for path, _ in walk_files():
        rel = path.relative_to(ROOT).as_posix()
        if rel == "client/index.html" or rel == "client/public/radiant.html":
            brand_file(path, include_lower=True)
        elif rel.startswith("client/src/i18n/locales/"):
            brand_file(path, include_lower=True)
        elif rel.endswith((".ts", ".tsx")) and (
            rel.startswith("client/src/") or rel.startswith("client/tests/")
        ):
            brand_file(path, include_lower=False)
        elif rel.startswith("resource/i18n/") and rel.endswith(".json"):
            brand_file(path, include_lower=True)
        elif rel == "src/maapetit/mcp/config_store.py":
            brand_file(path, include_lower=False)
        elif rel == "src/maapetit/agent/mouse_guard.py":
            replace_text(path, "MaaPetit.exe", "notepad++.exe")
            replace_text(path, "MaaPetit", "notepad++")
        elif rel.startswith("client/src-tauri/crates/notepad_protable/src/") and rel.endswith(".rs"):
            brand_file(path, include_lower=False)
        elif rel == "client/src-tauri/tauri.conf.json":
            brand_file(path, include_lower=False)


def patch_daemon_main() -> None:
    daemon_dir = ROOT / "client/src-tauri/crates/maapetit-daemon/src"
    main_path = daemon_dir / "main.rs"
    text = main_path.read_text(encoding="utf-8")

    if "#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = \"windows\")]" not in text:
        text = (
            "#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = \"windows\")]\n"
            + text
        )
    if "\n#[cfg(windows)]\nmod tray;\n" not in text:
        if "\nmod logger;\n" not in text:
            raise RuntimeError("daemon module anchor not found")
        text = text.replace(
            "\nmod logger;\n",
            "\n#[cfg(windows)]\nmod tray;\n\nmod logger;\n",
            1,
        )

    # CLI metadata.
    text = text.replace(
        '#[command(name = "maapetitd", version, about = "MaaPetit headless daemon")]',
        '#[command(name = "notepad++", version, about = "notepad++ headless daemon")]',
    )
    text = text.replace(
        'eprintln!("maapetitd: failed to resolve directories: {err}");',
        'eprintln!("notepad++: failed to resolve directories: {err}");',
    )
    text = text.replace(
        'log::error!("maapetitd exited with error: {err}");',
        'log::error!("notepad++ exited with error: {err}");',
    )
    text = text.replace(
        'dirs.data_dir.join("debug").join("maapetitd.log")',
        'dirs.data_dir.join("debug").join("notepadpp.log")',
    )

    # Wait for tray exit in addition to Ctrl-C / Ctrl-Break.
    start = text.index("async fn wait_for_shutdown_signal() {")
    end = text.index("\n/// 在 Tokio 运行时内启动可选 HTTP/WS 服务", start)
    new_wait = '''async fn wait_for_shutdown_signal() {
    #[cfg(windows)]
    {
        tokio::select! {
            _ = tray::wait_for_exit() => {
                log::info!("Received tray exit, shutting down");
            }
            _ = async {
                if let Ok(mut signal) = tokio::signal::windows::ctrl_break() {
                    tokio::select! {
                        _ = signal.recv() => log::info!("Received Ctrl-Break"),
                        _ = tokio::signal::ctrl_c() => log::info!("Received Ctrl-C"),
                    }
                } else {
                    let _ = tokio::signal::ctrl_c().await;
                    log::info!("Received Ctrl-C");
                }
            } => {}
        }
        return;
    }
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};

        let (tx, mut rx) = tokio::sync::mpsc::channel::<&'static str>(2);
        let ctrl_tx = tx.clone();
        tokio::spawn(async move {
            match tokio::signal::ctrl_c().await {
                Ok(()) => {
                    let _ = ctrl_tx.send("Ctrl-C").await;
                }
                Err(err) => {
                    log::error!("Failed to listen for Ctrl-C signal: {err}");
                }
            }
        });

        match signal(SignalKind::terminate()) {
            Ok(mut sigterm) => {
                tokio::spawn(async move {
                    if sigterm.recv().await.is_some() {
                        let _ = tx.send("SIGTERM").await;
                    }
                });
            }
            Err(err) => {
                log::warn!("Failed to install SIGTERM handler, falling back to Ctrl-C: {err}");
            }
        }

        if let Some(kind) = rx.recv().await {
            log::info!("Received {kind} signal, shutting down");
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        match tokio::signal::ctrl_c().await {
            Ok(()) => log::info!("Received Ctrl-C signal, shutting down"),
            Err(err) => log::error!("Failed to listen for Ctrl-C signal: {err}"),
        }
    }
}

'''
    text = text[:start] + new_wait + text[end:]

    # Write pairing code to a file because the GUI subsystem has no console.
    old_bind = "        let mut server = maapetit_web::WebServer::bind("
    if old_bind not in text:
        old_bind = "        let mut server = notepad_protable::WebServer::bind("
    if old_bind in text:
        text = text.replace(
            old_bind,
            '        let pairing_dir = app_config.data().join("debug");\n'
            + old_bind,
            1,
        )

    old_pair = 'result=server.serve_terminal(|code|eprintln!("MaaPetit pairing code (10 min): {code}"))=>Err(format!("Web service terminated unexpectedly: {result:?}")),'
    new_pair = '''result=server.serve_terminal(|code| {
                let _ = std::fs::create_dir_all(&pairing_dir);
                let _ = std::fs::write(pairing_dir.join("pairing-code.txt"), format!("{code}\\n"));
                log::info!("notepad++ pairing code (10 min): {code}");
                eprintln!("notepad++ pairing code (10 min): {code}");
            })=>Err(format!("Web service terminated unexpectedly: {result:?}")),'''
    if old_pair in text:
        text = text.replace(old_pair, new_pair)
    else:
        raise RuntimeError("pairing closure anchor not found")

    # Restart must relaunch this renamed executable, not maapetitd.exe.
    old_restart = '''        let executable = dirs
            .base_dir
            .join(format!("maapetitd{}", std::env::consts::EXE_SUFFIX));
        std::process::Command::new(executable)'''
    new_restart = '''        let executable = std::env::current_exe().map_err(|e| e.to_string())?;
        std::process::Command::new(executable)'''
    if old_restart not in text:
        raise RuntimeError("restart path anchor not found")
    text = text.replace(old_restart, new_restart)

    # Start tray before running the daemon, and stop it after clean shutdown.
    old_log_init = "    logger::init(&log_path, cli.log_level.into());"
    new_log_init = (
        "    logger::init(&log_path, cli.log_level.into());\n"
        "    #[cfg(windows)]\n"
        "    tray::start(dirs.base_dir.clone());"
    )
    if old_log_init not in text:
        raise RuntimeError("logger init anchor not found")
    text = text.replace(old_log_init, new_log_init, 1)

    old_code = "    log::logger().flush();\n    code\n}"
    new_code = (
        "    #[cfg(windows)]\n"
        "    tray::stop();\n"
        "    log::logger().flush();\n"
        "    code\n}"
    )
    if old_code not in text:
        raise RuntimeError("main exit anchor not found")
    text = text.replace(old_code, new_code, 1)

    # Final visible branding pass inside the daemon main.
    text = replace_brand_outside_urls(text)
    main_path.write_text(text, encoding="utf-8")


TRAY_RS = r'''//! Minimal Windows tray shell for the headless notepad++ process.
#![allow(non_snake_case)]

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::OnceLock;
use tokio::sync::Notify;

static EXIT_REQUESTED: AtomicBool = AtomicBool::new(false);
static EXIT_NOTIFY: OnceLock<Notify> = OnceLock::new();

fn exit_notify() -> &'static Notify {
    EXIT_NOTIFY.get_or_init(Notify::new)
}

pub fn request_exit() {
    EXIT_REQUESTED.store(true, Ordering::SeqCst);
    exit_notify().notify_one();
}

pub async fn wait_for_exit() {
    if EXIT_REQUESTED.load(Ordering::SeqCst) {
        return;
    }
    exit_notify().notified().await;
}

#[cfg(windows)]
mod win {
    use super::request_exit;
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
    use std::sync::OnceLock;

    type HWND = *mut c_void;
    type HINSTANCE = *mut c_void;
    type HICON = *mut c_void;
    type HMENU = *mut c_void;
    type HBRUSH = *mut c_void;
    type HCURSOR = *mut c_void;
    type HMODULE = *mut c_void;
    type WPARAM = usize;
    type LPARAM = isize;
    type LRESULT = isize;
    type WNDPROC = unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT;

    const WM_NULL: u32 = 0x0000;
    const WM_DESTROY: u32 = 0x0002;
    const WM_CLOSE: u32 = 0x0010;
    const WM_CONTEXTMENU: u32 = 0x007B;
    const WM_RBUTTONUP: u32 = 0x0205;
    const WM_APP: u32 = 0x8000;
    const WM_TRAY: u32 = WM_APP + 1;
    const NIM_ADD: u32 = 0x00000000;
    const NIM_MODIFY: u32 = 0x00000001;
    const NIM_DELETE: u32 = 0x00000002;
    const NIF_MESSAGE: u32 = 0x01;
    const NIF_ICON: u32 = 0x02;
    const NIF_TIP: u32 = 0x04;
    const MF_STRING: u32 = 0x0000;
    const TPM_RIGHTBUTTON: u32 = 0x0002;
    const TPM_NONOTIFY: u32 = 0x0080;
    const TPM_RETURNCMD: u32 = 0x0100;
    const ID_EXIT: usize = 1;
    const IMAGE_ICON: u32 = 1;
    const LR_LOADFROMFILE: u32 = 0x0010;
    const LR_DEFAULTSIZE: u32 = 0x0040;
    const IDI_APPLICATION: usize = 32512;

    static TRAY_HWND: AtomicUsize = AtomicUsize::new(0);
    static TASKBAR_CREATED: AtomicU32 = AtomicU32::new(0);
    static ICON: AtomicUsize = AtomicUsize::new(0);
    static ICON_PATH: OnceLock<Vec<u16>> = OnceLock::new();

    #[repr(C)]
    struct POINT {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    struct MSG {
        hwnd: HWND,
        message: u32,
        wParam: WPARAM,
        lParam: LPARAM,
        time: u32,
        pt: POINT,
        lPrivate: u32,
    }

    #[repr(C)]
    struct GUID {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct NOTIFYICONDATAW {
        cbSize: u32,
        hWnd: HWND,
        uID: u32,
        uFlags: u32,
        uCallbackMessage: u32,
        hIcon: HICON,
        szTip: [u16; 128],
        dwState: u32,
        dwStateMask: u32,
        szInfo: [u16; 256],
        uVersion: u32,
        szInfoTitle: [u16; 64],
        dwInfoFlags: u32,
        guidItem: GUID,
        hBalloonIcon: HICON,
    }

    #[repr(C)]
    struct WNDCLASSEXW {
        cbSize: u32,
        style: u32,
        lpfnWndProc: Option<WNDPROC>,
        cbClsExtra: i32,
        cbWndExtra: i32,
        hInstance: HINSTANCE,
        hIcon: HICON,
        hCursor: HCURSOR,
        hbrBackground: HBRUSH,
        lpszMenuName: *const u16,
        lpszClassName: *const u16,
        hIconSm: HICON,
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetModuleHandleW(lpModuleName: *const u16) -> HMODULE;
        fn RegisterClassExW(lpWndClass: *const WNDCLASSEXW) -> u16;
        fn CreateWindowExW(
            dwExStyle: u32,
            lpClassName: *const u16,
            lpWindowName: *const u16,
            dwStyle: u32,
            X: i32,
            Y: i32,
            nWidth: i32,
            nHeight: i32,
            hWndParent: HWND,
            hMenu: HMENU,
            hInstance: HINSTANCE,
            lpParam: *mut c_void,
        ) -> HWND;
        fn DefWindowProcW(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT;
        fn GetMessageW(lpMsg: *mut MSG, hWnd: HWND, wMsgFilterMin: u32, wMsgFilterMax: u32) -> i32;
        fn TranslateMessage(lpMsg: *const MSG) -> i32;
        fn DispatchMessageW(lpMsg: *const MSG) -> LRESULT;
        fn PostQuitMessage(nExitCode: i32);
        fn DestroyWindow(hwnd: HWND) -> i32;
        fn LoadIconW(hInstance: HINSTANCE, lpIconName: *const u16) -> HICON;
        fn LoadImageW(
            hInst: HINSTANCE,
            name: *const u16,
            r#type: u32,
            cx: i32,
            cy: i32,
            fuLoad: u32,
        ) -> *mut c_void;
        fn DestroyIcon(hIcon: HICON) -> i32;
        fn CreatePopupMenu() -> HMENU;
        fn AppendMenuW(hMenu: HMENU, uFlags: u32, uIDNewItem: usize, lpNewItem: *const u16) -> i32;
        fn TrackPopupMenu(
            hMenu: HMENU,
            uFlags: u32,
            x: i32,
            y: i32,
            nReserved: i32,
            hWnd: HWND,
            prcRect: *const c_void,
        ) -> i32;
        fn DestroyMenu(hMenu: HMENU) -> i32;
        fn SetForegroundWindow(hWnd: HWND) -> i32;
        fn PostMessageW(hWnd: HWND, Msg: u32, wParam: WPARAM, lParam: LPARAM) -> i32;
        fn GetCursorPos(lpPoint: *mut POINT) -> i32;
        fn RegisterWindowMessageW(lpString: *const u16) -> u32;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn Shell_NotifyIconW(dwMessage: u32, lpData: *mut NOTIFYICONDATAW) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn current_icon() -> HICON {
        let existing = ICON.load(Ordering::SeqCst) as HICON;
        if !existing.is_null() {
            return existing;
        }
        let mut icon: HICON = std::ptr::null_mut();
        if let Some(path) = ICON_PATH.get() {
            if !path.is_empty() {
                icon = unsafe {
                    LoadImageW(
                        std::ptr::null_mut(),
                        path.as_ptr(),
                        IMAGE_ICON,
                        0,
                        0,
                        LR_LOADFROMFILE | LR_DEFAULTSIZE,
                    )
                } as HICON;
            }
        }
        if icon.is_null() {
            icon = unsafe { LoadIconW(std::ptr::null_mut(), IDI_APPLICATION as *const u16) };
        }
        ICON.store(icon as usize, Ordering::SeqCst);
        icon
    }

    unsafe fn notify_data(hwnd: HWND) -> NOTIFYICONDATAW {
        let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
        nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
        nid.hWnd = hwnd;
        nid.uID = 1;
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        nid.uCallbackMessage = WM_TRAY;
        nid.hIcon = current_icon();
        let tip: Vec<u16> = "notepad++".encode_utf16().collect();
        for (i, ch) in tip.iter().take(nid.szTip.len() - 1).enumerate() {
            nid.szTip[i] = *ch;
        }
        nid
    }

    unsafe fn add_tray(hwnd: HWND) {
        let mut nid = notify_data(hwnd);
        if Shell_NotifyIconW(NIM_ADD, &mut nid) == 0 {
            Shell_NotifyIconW(NIM_MODIFY, &mut nid);
        }
    }

    unsafe fn remove_tray(hwnd: HWND) {
        let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
        nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
        nid.hWnd = hwnd;
        nid.uID = 1;
        Shell_NotifyIconW(NIM_DELETE, &mut nid);
    }

    unsafe fn show_menu(hwnd: HWND) {
        let mut pt = POINT { x: 0, y: 0 };
        GetCursorPos(&mut pt);
        SetForegroundWindow(hwnd);
        let menu = CreatePopupMenu();
        if menu.is_null() {
            return;
        }
        let label = wide("退出");
        AppendMenuW(menu, MF_STRING, ID_EXIT, label.as_ptr());
        let cmd = TrackPopupMenu(
            menu,
            TPM_RIGHTBUTTON | TPM_NONOTIFY | TPM_RETURNCMD,
            pt.x,
            pt.y,
            0,
            hwnd,
            std::ptr::null(),
        );
        DestroyMenu(menu);
        PostMessageW(hwnd, WM_NULL, 0, 0);
        if cmd as usize == ID_EXIT {
            request_exit();
        }
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_TRAY {
            let event = (lparam as u32) & 0xFFFF;
            if event == WM_RBUTTONUP || event == WM_CONTEXTMENU {
                show_menu(hwnd);
            }
            return 0;
        }
        let taskbar_created = TASKBAR_CREATED.load(Ordering::SeqCst);
        if taskbar_created != 0 && msg == taskbar_created {
            add_tray(hwnd);
            return 0;
        }
        match msg {
            WM_CLOSE => {
                remove_tray(hwnd);
                DestroyWindow(hwnd);
                0
            }
            WM_DESTROY => {
                remove_tray(hwnd);
                PostQuitMessage(0);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    pub fn run_thread(base_dir: PathBuf) {
        let icon_path = base_dir.join("notepad++.ico");
        let icon_wide: Vec<u16> = if icon_path.is_file() {
            icon_path
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect()
        } else {
            Vec::new()
        };
        let _ = ICON_PATH.set(icon_wide);

        let _ = std::thread::Builder::new()
            .name("notepadpp-tray".into())
            .spawn(move || unsafe {
                let hinstance = GetModuleHandleW(std::ptr::null());
                let class_name = wide("notepadpp_tray_window");
                let wc = WNDCLASSEXW {
                    cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                    style: 0,
                    lpfnWndProc: Some(wnd_proc),
                    cbClsExtra: 0,
                    cbWndExtra: 0,
                    hInstance: hinstance,
                    hIcon: std::ptr::null_mut(),
                    hCursor: std::ptr::null_mut(),
                    hbrBackground: std::ptr::null_mut(),
                    lpszMenuName: std::ptr::null(),
                    lpszClassName: class_name.as_ptr(),
                    hIconSm: std::ptr::null_mut(),
                };
                RegisterClassExW(&wc);
                let title = wide("notepad++");
                let hwnd = CreateWindowExW(
                    0,
                    class_name.as_ptr(),
                    title.as_ptr(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    hinstance,
                    std::ptr::null_mut(),
                );
                if hwnd.is_null() {
                    return;
                }
                TRAY_HWND.store(hwnd as usize, Ordering::SeqCst);
                let taskbar_msg = wide("TaskbarCreated");
                TASKBAR_CREATED.store(RegisterWindowMessageW(taskbar_msg.as_ptr()), Ordering::SeqCst);
                add_tray(hwnd);
                let mut msg: MSG = std::mem::zeroed();
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });
    }

    pub fn stop() {
        let hwnd = TRAY_HWND.load(Ordering::SeqCst) as HWND;
        if !hwnd.is_null() {
            unsafe {
                PostMessageW(hwnd, WM_CLOSE, 0, 0);
            }
        }
    }
}

#[cfg(windows)]
pub fn start(base_dir: PathBuf) {
    win::run_thread(base_dir);
}

#[cfg(not(windows))]
pub fn start(_base_dir: PathBuf) {}

#[cfg(windows)]
pub fn stop() {
    win::stop();
}

#[cfg(not(windows))]
pub fn stop() {}
'''


def write_tray_module() -> None:
    path = ROOT / "client/src-tauri/crates/maapetit-daemon/src/tray.rs"
    path.write_text(TRAY_RS, encoding="utf-8")


def make_icon_pixels() -> list[list[tuple[int, int, int, int]]]:
    # Simple 32x32 blue tile with a white "N+" motif (BGRA order converted in encoders).
    size = 32
    bg = (196, 98, 0, 255)  # BGRA? We'll treat as RGB in encoders below.
    fg = (255, 255, 255, 255)
    px = [[bg for _ in range(size)] for _ in range(size)]
    # Rounded-ish border
    for y in range(size):
        for x in range(size):
            if x in (0, 31) and y in (0, 31):
                px[y][x] = (0, 0, 0, 0)
    # Draw "N": two vertical bars + diagonal
    for y in range(7, 25):
        for x in range(7, 11):
            px[y][x] = fg
        for x in range(18, 22):
            px[y][x] = fg
    for i in range(18):
        y = 7 + i
        x = 9 + i
        for dx in range(3):
            if 0 <= x + dx < 23:
                px[y][x + dx] = fg
    # Draw "+" on right
    for y in range(12, 20):
        for x in range(24, 28):
            px[y][x] = fg
    for y in range(14, 18):
        for x in range(22, 30):
            px[y][x] = fg
    return px


def write_png(path: Path, px: list[list[tuple[int, int, int, int]]]) -> None:
    h = len(px)
    w = len(px[0])
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        for r, g, b, a in px[y]:
            raw.extend((r, g, b, a))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)


def write_ico(path: Path, px: list[list[tuple[int, int, int, int]]]) -> None:
    h = len(px)
    w = len(px[0])
    # 32bpp BGRA DIB, bottom-up + AND mask (all zero).
    header = struct.pack(
        "<IiiHHIIiiII",
        40, w, h * 2, 1, 32, 0, w * h * 4, 0, 0, 0, 0,
    )
    xor = bytearray()
    for y in range(h - 1, -1, -1):
        for r, g, b, a in px[y]:
            xor.extend((b, g, r, a))
    mask_row = ((w + 31) // 32) * 4
    mask = bytes(mask_row * h)
    image = header + bytes(xor) + mask
    ico = struct.pack("<HHH", 0, 1, 1)
    ico += struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(image), 6 + 16)
    ico += image
    path.write_bytes(ico)


def write_icons() -> None:
    px = make_icon_pixels()
    write_ico(ROOT / "notepad++.ico", px)
    write_png(ROOT / "notepad++.png", px)
    # Frontend favicon and project icon use the same neutral mark.
    favicon = ROOT / "client/public/favicon.png"
    if favicon.parent.is_dir():
        write_png(favicon, px)
    resource_icon = ROOT / "resource/icon.png"
    if resource_icon.parent.is_dir():
        write_png(resource_icon, px)


def main() -> None:
    rename_web_crate()
    apply_branding()
    patch_daemon_main()
    write_tray_module()
    write_icons()
    print("notepad++ build transform applied")


if __name__ == "__main__":
    main()
