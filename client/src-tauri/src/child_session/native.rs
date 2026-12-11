//! 桌面分身：Windows 会话与 RDP 宿主的原生封装。
//!
//! 对应 BGI 的 `BetterGenshinImpact/Service/ChildSession/ChildSessionNativeMethods.cs`。
//! 这里只做「调 Win32」这一层，不含任何状态机与界面逻辑：
//!
//! - `wtsapi32` 的 Child Session 三件套（启用、查询、注销）：桌面分身的本质是
//!   Windows 的多会话能力，`WTSEnableChildSessions` 打开后，本机可以通过 RDP
//!   回环建立第二个登录会话；
//! - RDP 监听端口读取：RDP ActiveX 要显式设置 `RDPPort`，系统可能被改成非 3389；
//! - RDP ActiveX 的输入窗口（窗口标题固定为 `Input Capture Window`）查找与禁用：
//!   「观看模式」就是把这个子窗口 `EnableWindow(FALSE)`，画面照常渲染但键鼠不再进入。

#![allow(non_snake_case)]

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::{Mutex, OnceLock};

/// Win32 `HWND`。统一用裸指针，避免和 `windows` crate 的类型来回转换。
pub type Hwnd = *mut c_void;

/// RDP 默认监听端口，注册表读不到时使用。
const DEFAULT_RDP_PORT: u16 = 3389;

/// `WTSGetChildSessionId` 在没有子会话时返回 `u32::MAX` 且不报错。
const NO_CHILD_SESSION_ID: u32 = u32::MAX;

/// `WTSGetChildSessionId` 在完全没有子会话时可能返回的 Win32 错误码（找不到元素）。
const ERROR_NOT_FOUND: i32 = 1168;

/// RDP 监听端口所在注册表位置。
const RDP_TCP_KEY: &str =
    "SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp";

/// TermService 的 `ServiceDll` 覆盖项所在位置（RDP 破解工具会改这里）。
const TERMSERVICE_PARAMS_KEY: &str = "SYSTEM\\CurrentControlSet\\Services\\TermService\\Parameters";

/// `HKEY_LOCAL_MACHINE` 预定义句柄。
const HKEY_LOCAL_MACHINE: usize = 0x8000_0002;
/// `HKEY_CURRENT_USER` 预定义句柄。
pub const HKEY_CURRENT_USER: usize = 0x8000_0001;
/// `HKEY_USERS` 预定义句柄。
pub const HKEY_USERS: usize = 0x8000_0003;

/// `RegGetValueW` 的类型过滤标志。
const RRF_RT_REG_SZ: u32 = 0x0000_0002;
const RRF_RT_REG_DWORD: u32 = 0x0000_0010;
const RRF_RT_REG_MULTI_SZ: u32 = 0x0000_0020;

/// `RegSetValueExW` 的 `REG_*` 类型。
pub const REG_SZ: u32 = 1;
pub const REG_EXPAND_SZ: u32 = 2;
pub const REG_DWORD: u32 = 4;
pub const REG_MULTI_SZ: u32 = 7;

/// `RegCreateKeyExW` 的处置结果。
const REG_OPTION_NON_VOLATILE: u32 = 0;

/// `KEY_*` 访问权限。
pub const KEY_QUERY_VALUE: u32 = 0x0001;
pub const KEY_SET_VALUE: u32 = 0x0002;
pub const KEY_ENUMERATE_SUB_KEYS: u32 = 0x0008;
pub const KEY_READ: u32 = 0x2_0019;
pub const KEY_WRITE: u32 = 0x2_0006;
pub const KEY_ALL_ACCESS: u32 = 0xF_003F;

extern "system" {
    // wtsapi32.dll：Child Session 与 RDP 会话
    fn WTSEnableChildSessions(enable: i32) -> i32;
    fn WTSIsChildSessionsEnabled(enabled: *mut i32) -> i32;
    fn WTSGetChildSessionId(session_id: *mut u32) -> i32;
    fn WTSLogoffSession(server: *mut c_void, session_id: u32, wait: i32) -> i32;

    // user32.dll：RDP ActiveX 的输入窗口
    fn EnumChildWindows(
        parent: Hwnd,
        callback: unsafe extern "system" fn(Hwnd, isize) -> i32,
        lparam: isize,
    ) -> i32;
    fn GetWindowTextW(window: Hwnd, text: *mut u16, max_count: i32) -> i32;
    fn SetFocus(window: Hwnd) -> Hwnd;
    fn GetFocus() -> Hwnd;
    fn IsWindow(window: Hwnd) -> i32;
    fn IsChild(parent: Hwnd, window: Hwnd) -> i32;
    fn EnableWindow(window: Hwnd, enable: i32) -> i32;
    fn GetWindowRect(window: Hwnd, rect: *mut NativeRect) -> i32;
    fn GetClientRect(window: Hwnd, rect: *mut NativeRect) -> i32;
    fn ClientToScreen(window: Hwnd, point: *mut NativePoint) -> i32;
    fn ClipCursor(rect: *const NativeRect) -> i32;
    fn GetWindowThreadProcessId(window: Hwnd, process_id: *mut u32) -> u32;
    fn ShowCursor(show: i32) -> i32;
    fn SetCursorPos(x: i32, y: i32) -> i32;
    fn GetCursorPos(point: *mut NativePoint) -> i32;

    // kernel32.dll
    fn GetLastError() -> u32;
    fn ProcessIdToSessionId(process_id: u32, session_id: *mut u32) -> i32;
    fn GetCurrentProcessId() -> u32;

    // advapi32.dll：注册表
    fn RegGetValueW(
        hkey: usize,
        sub_key: *const u16,
        value: *const u16,
        flags: u32,
        value_type: *mut u32,
        data: *mut c_void,
        data_size: *mut u32,
    ) -> i32;
    fn RegOpenKeyExW(
        hkey: usize,
        sub_key: *const u16,
        options: u32,
        sam: u32,
        result: *mut usize,
    ) -> i32;
    fn RegCreateKeyExW(
        hkey: usize,
        sub_key: *const u16,
        reserved: u32,
        class: *const u16,
        options: u32,
        sam: u32,
        security_attributes: *mut c_void,
        result: *mut usize,
        disposition: *mut u32,
    ) -> i32;
    fn RegSetValueExW(
        hkey: usize,
        value_name: *const u16,
        reserved: u32,
        value_type: u32,
        data: *const u8,
        data_size: u32,
    ) -> i32;
    fn RegDeleteValueW(hkey: usize, value_name: *const u16) -> i32;
    fn RegDeleteKeyW(hkey: usize, sub_key: *const u16) -> i32;
    fn RegCloseKey(hkey: usize) -> i32;
    fn RegEnumKeyExW(
        hkey: usize,
        index: u32,
        name: *mut u16,
        name_size: *mut u32,
        reserved: *mut u32,
        class: *mut u16,
        class_size: *mut u32,
        last_write_time: *mut u64,
    ) -> i32;
    fn RegEnumValueW(
        hkey: usize,
        index: u32,
        value_name: *mut u16,
        value_name_size: *mut u32,
        reserved: *mut u32,
        value_type: *mut u32,
        data: *mut u8,
        data_size: *mut u32,
    ) -> i32;
}

/// 把 Rust 字符串转成以 NUL 结尾的宽字符串。
pub fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 读取「上一次 Win32 错误」并拼成带中文前缀的错误信息。
pub fn last_error_message(operation: &str) -> String {
    let code = unsafe { GetLastError() } as i32;
    format!("{operation}（Win32 错误 {code}）")
}

// ---------------------------------------------------------------------------
// Child Session
// ---------------------------------------------------------------------------

/// 系统是否已启用 Child Session。
pub fn is_child_sessions_enabled() -> Result<bool, String> {
    let mut enabled: i32 = 0;
    let ok = unsafe { WTSIsChildSessionsEnabled(&mut enabled) };
    if ok == 0 {
        return Err(last_error_message("无法读取 RDP Child Session 状态"));
    }
    Ok(enabled != 0)
}

/// 启用 Child Session。需要管理员权限，且 TermService 正在运行。
pub fn enable_child_sessions() -> Result<(), String> {
    let ok = unsafe { WTSEnableChildSessions(1) };
    if ok == 0 {
        return Err(last_error_message("无法启用 RDP Child Session"));
    }
    Ok(())
}

/// 取当前存在的子会话 ID；没有子会话时返回 `None`。
pub fn try_get_child_session_id() -> Option<u32> {
    let mut session_id: u32 = 0;
    let ok = unsafe { WTSGetChildSessionId(&mut session_id) };
    if ok == 0 || session_id == NO_CHILD_SESSION_ID {
        return None;
    }
    Some(session_id)
}

/// 注销子会话。
///
/// `expected` 用于防止旧界面操作误伤新会话：BGI 在用户点「关闭」到真正执行之间
/// 会话可能已经变化，因此这里先校验再注销。
/// 返回被注销的会话 ID；没有子会话时返回 `Ok(None)`。
pub fn terminate_child_session(expected: Option<u32>, wait: bool) -> Result<Option<u32>, String> {
    let mut session_id: u32 = 0;
    let ok = unsafe { WTSGetChildSessionId(&mut session_id) };
    if ok == 0 {
        let code = unsafe { GetLastError() } as i32;
        // 完全没有子会话时系统会回「找不到元素」，这与「调用失败」是两回事。
        if code == ERROR_NOT_FOUND {
            return Ok(None);
        }
        return Err(format!("无法取得 RDP Child Session ID（Win32 错误 {code}）"));
    }

    if session_id == NO_CHILD_SESSION_ID {
        return Ok(None);
    }

    if let Some(expected_id) = expected {
        if expected_id != session_id {
            return Err(format!(
                "桌面分身会话已从 {expected_id} 变更为 {session_id}，已取消注销操作。"
            ));
        }
    }

    let ok = unsafe { WTSLogoffSession(std::ptr::null_mut(), session_id, i32::from(wait)) };
    if ok == 0 {
        return Err(last_error_message(&format!("无法注销 Child Session {session_id}")));
    }

    Ok(Some(session_id))
}

/// 当前进程所在的 Windows 会话 ID。根实例与分身实例靠它区分。
pub fn current_session_id() -> u32 {
    let mut session_id: u32 = 0;
    let pid = unsafe { GetCurrentProcessId() };
    let ok = unsafe { ProcessIdToSessionId(pid, &mut session_id) };
    if ok == 0 {
        return 0;
    }
    session_id
}

// ---------------------------------------------------------------------------
// 注册表
// ---------------------------------------------------------------------------

/// 读 `REG_DWORD`，键或值不存在时返回 `None`。
pub fn reg_read_dword(sub_key: &str, value_name: &str) -> Option<u32> {
    let sub_key_w = wide(sub_key);
    let value_w = wide(value_name);
    let mut data: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let mut value_type: u32 = 0;
    let rc = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            sub_key_w.as_ptr(),
            value_w.as_ptr(),
            RRF_RT_REG_DWORD,
            &mut value_type,
            &mut data as *mut u32 as *mut c_void,
            &mut size,
        )
    };
    if rc != 0 {
        return None;
    }
    Some(data)
}

/// 读 `REG_SZ` / `REG_EXPAND_SZ`，键或值不存在时返回 `None`。
pub fn reg_read_string(sub_key: &str, value_name: &str) -> Option<String> {
    let sub_key_w = wide(sub_key);
    let value_w = wide(value_name);

    // 先探长度：缓冲区不足时 RegGetValueW 回 ERROR_MORE_DATA(234) 并写回所需字节数。
    let mut size: u32 = 0;
    let mut value_type: u32 = 0;
    let rc = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            sub_key_w.as_ptr(),
            value_w.as_ptr(),
            RRF_RT_REG_SZ,
            &mut value_type,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if rc != 0 || size == 0 {
        return None;
    }

    let mut buffer = vec![0u8; size as usize];
    let rc = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            sub_key_w.as_ptr(),
            value_w.as_ptr(),
            RRF_RT_REG_SZ,
            &mut value_type,
            buffer.as_mut_ptr() as *mut c_void,
            &mut size,
        )
    };
    if rc != 0 {
        return None;
    }

    let units: Vec<u16> = buffer
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .take_while(|unit| *unit != 0)
        .collect();
    String::from_utf16(&units).ok()
}

/// 读 `REG_MULTI_SZ`，返回所有非空项。
pub fn reg_read_multi_sz(sub_key: &str, value_name: &str) -> Option<Vec<String>> {
    let sub_key_w = wide(sub_key);
    let value_w = wide(value_name);

    let mut size: u32 = 0;
    let mut value_type: u32 = 0;
    let rc = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            sub_key_w.as_ptr(),
            value_w.as_ptr(),
            RRF_RT_REG_MULTI_SZ,
            &mut value_type,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if rc != 0 || size == 0 {
        return None;
    }

    let mut buffer = vec![0u8; size as usize];
    let rc = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            sub_key_w.as_ptr(),
            value_w.as_ptr(),
            RRF_RT_REG_MULTI_SZ,
            &mut value_type,
            buffer.as_mut_ptr() as *mut c_void,
            &mut size,
        )
    };
    if rc != 0 {
        return None;
    }

    let units: Vec<u16> = buffer
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    let mut items = Vec::new();
    let mut current: Vec<u16> = Vec::new();
    for unit in units {
        if unit == 0 {
            if current.is_empty() {
                // 双 NUL 结尾，列表结束。
                break;
            }
            if let Ok(text) = String::from_utf16(&current) {
                items.push(text);
            }
            current.clear();
        } else {
            current.push(unit);
        }
    }
    Some(items)
}

/// 写 `REG_DWORD`；键不存在时自动创建。
pub fn reg_write_dword(sub_key: &str, value_name: &str, value: u32) -> Result<(), String> {
    write_value(sub_key, value_name, REG_DWORD, &value.to_le_bytes())
}

/// 写 `REG_SZ`。
pub fn reg_write_string(sub_key: &str, value_name: &str, value: &str) -> Result<(), String> {
    let mut data: Vec<u8> = Vec::new();
    for unit in value.encode_utf16().chain(std::iter::once(0)) {
        data.extend_from_slice(&unit.to_le_bytes());
    }
    write_value(sub_key, value_name, REG_SZ, &data)
}

/// 写 `REG_EXPAND_SZ`（值里带 `%SystemRoot%` 这类变量时需要）。
pub fn reg_write_expand_string(sub_key: &str, value_name: &str, value: &str) -> Result<(), String> {
    let mut data: Vec<u8> = Vec::new();
    for unit in value.encode_utf16().chain(std::iter::once(0)) {
        data.extend_from_slice(&unit.to_le_bytes());
    }
    write_value(sub_key, value_name, REG_EXPAND_SZ, &data)
}

/// 写 `REG_MULTI_SZ`。空列表写成单个 NUL（系统按「无依赖」解释）。
pub fn reg_write_multi_sz(sub_key: &str, value_name: &str, values: &[String]) -> Result<(), String> {
    let mut data: Vec<u8> = Vec::new();
    for value in values {
        for unit in value.encode_utf16().chain(std::iter::once(0)) {
            data.extend_from_slice(&unit.to_le_bytes());
        }
    }
    data.extend_from_slice(&[0, 0]);
    write_value(sub_key, value_name, REG_MULTI_SZ, &data)
}

fn write_value(sub_key: &str, value_name: &str, value_type: u32, data: &[u8]) -> Result<(), String> {
    let sub_key_w = wide(sub_key);
    let value_w = wide(value_name);

    let mut handle: usize = 0;
    let rc = unsafe {
        RegCreateKeyExW(
            HKEY_LOCAL_MACHINE,
            sub_key_w.as_ptr(),
            0,
            std::ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE | KEY_QUERY_VALUE,
            std::ptr::null_mut(),
            &mut handle,
            std::ptr::null_mut(),
        )
    };
    if rc != 0 {
        return Err(format!(
            "无法打开注册表键 HKLM\\{sub_key} 以写入 {value_name}（Win32 错误 {rc}）"
        ));
    }

    let rc = unsafe {
        RegSetValueExW(
            handle,
            value_w.as_ptr(),
            0,
            value_type,
            data.as_ptr(),
            data.len() as u32,
        )
    };
    unsafe {
        RegCloseKey(handle);
    }

    if rc != 0 {
        return Err(format!(
            "写入注册表值 HKLM\\{sub_key}\\{value_name} 失败（Win32 错误 {rc}）"
        ));
    }
    Ok(())
}

/// 删除注册表值；值不存在也算成功。
pub fn reg_delete_value(sub_key: &str, value_name: &str) -> Result<(), String> {
    reg_delete_value_at(HKEY_LOCAL_MACHINE, sub_key, value_name)
}

/// 在指定根键下删除注册表值；值不存在也算成功。
pub fn reg_delete_value_at(root: usize, sub_key: &str, value_name: &str) -> Result<(), String> {
    let sub_key_w = wide(sub_key);
    let value_w = wide(value_name);

    let mut handle: usize = 0;
    let rc = unsafe { RegOpenKeyExW(root, sub_key_w.as_ptr(), 0, KEY_SET_VALUE, &mut handle) };
    if rc != 0 {
        // 键不存在时删除值本就无从谈起，视为成功。
        return Ok(());
    }

    let rc = unsafe { RegDeleteValueW(handle, value_w.as_ptr()) };
    unsafe {
        RegCloseKey(handle);
    }

    // 2 = ERROR_FILE_NOT_FOUND，值本来就不存在。
    if rc != 0 && rc != 2 {
        return Err(format!(
            "删除注册表值 {sub_key}\\{value_name} 失败（Win32 错误 {rc}）"
        ));
    }
    Ok(())
}

/// 删除整个子键（含其下的值）。用于清理工具残留的持久化项。
pub fn reg_delete_tree(sub_key: &str) -> Result<(), String> {
    let sub_key_w = wide(sub_key);
    let rc = unsafe { RegDeleteKeyW(HKEY_LOCAL_MACHINE, sub_key_w.as_ptr()) };
    // 2 = 键不存在。
    if rc != 0 && rc != 2 {
        return Err(format!(
            "删除注册表键 HKLM\\{sub_key} 失败（Win32 错误 {rc}）"
        ));
    }
    Ok(())
}

/// 枚举某个键下的值名与类型（只取名称与类型，不取数据）。
pub fn reg_enum_values(sub_key: &str) -> Vec<(String, u32)> {
    let sub_key_w = wide(sub_key);
    let mut handle: usize = 0;
    let rc = unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            sub_key_w.as_ptr(),
            0,
            KEY_ENUMERATE_SUB_KEYS | KEY_QUERY_VALUE,
            &mut handle,
        )
    };
    if rc != 0 {
        return Vec::new();
    }

    let mut result = Vec::new();
    let mut index: u32 = 0;
    loop {
        let mut name_buffer = vec![0u16; 512];
        let mut name_size = name_buffer.len() as u32;
        let mut value_type: u32 = 0;
        let rc = unsafe {
            RegEnumValueW(
                handle,
                index,
                name_buffer.as_mut_ptr(),
                &mut name_size,
                std::ptr::null_mut(),
                &mut value_type,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if rc != 0 {
            break;
        }
        let name = String::from_utf16_lossy(&name_buffer[..name_size as usize]);
        result.push((name, value_type));
        index += 1;
    }

    unsafe {
        RegCloseKey(handle);
    }
    result
}

// ---------------------------------------------------------------------------
// 注册表（可指定根键）
// ---------------------------------------------------------------------------

/// 在指定根键下读 `REG_DWORD`。
pub fn reg_read_dword_at(root: usize, sub_key: &str, value_name: &str) -> Option<u32> {
    let sub_key_w = wide(sub_key);
    let value_w = wide(value_name);
    let mut data: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let mut value_type: u32 = 0;
    let rc = unsafe {
        RegGetValueW(
            root,
            sub_key_w.as_ptr(),
            value_w.as_ptr(),
            RRF_RT_REG_DWORD,
            &mut value_type,
            &mut data as *mut u32 as *mut c_void,
            &mut size,
        )
    };
    if rc != 0 {
        return None;
    }
    Some(data)
}

/// 在指定根键下读 `REG_SZ`。
pub fn reg_read_string_at(root: usize, sub_key: &str, value_name: &str) -> Option<String> {
    let sub_key_w = wide(sub_key);
    let value_w = wide(value_name);

    let mut size: u32 = 0;
    let mut value_type: u32 = 0;
    let rc = unsafe {
        RegGetValueW(
            root,
            sub_key_w.as_ptr(),
            value_w.as_ptr(),
            RRF_RT_REG_SZ,
            &mut value_type,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if rc != 0 || size == 0 {
        return None;
    }

    let mut buffer = vec![0u8; size as usize];
    let rc = unsafe {
        RegGetValueW(
            root,
            sub_key_w.as_ptr(),
            value_w.as_ptr(),
            RRF_RT_REG_SZ,
            &mut value_type,
            buffer.as_mut_ptr() as *mut c_void,
            &mut size,
        )
    };
    if rc != 0 {
        return None;
    }

    Some(decode_wide_bytes(&buffer))
}

/// 在指定根键下枚举字符串值（名 + 数据），用于扫描 Run / RunOnce 自启项。
pub fn reg_enum_string_values_at(root: usize, sub_key: &str) -> Vec<(String, String)> {
    let sub_key_w = wide(sub_key);
    let mut handle: usize = 0;
    let rc = unsafe {
        RegOpenKeyExW(root, sub_key_w.as_ptr(), 0, KEY_QUERY_VALUE, &mut handle)
    };
    if rc != 0 {
        return Vec::new();
    }

    let mut result = Vec::new();
    let mut index: u32 = 0;
    loop {
        let mut name_buffer = vec![0u16; 512];
        let mut name_size = name_buffer.len() as u32;
        let mut value_type: u32 = 0;
        let mut data_buffer = vec![0u8; 4096];
        let mut data_size = data_buffer.len() as u32;

        let rc = unsafe {
            RegEnumValueW(
                handle,
                index,
                name_buffer.as_mut_ptr(),
                &mut name_size,
                std::ptr::null_mut(),
                &mut value_type,
                data_buffer.as_mut_ptr(),
                &mut data_size,
            )
        };
        if rc != 0 {
            break;
        }
        index += 1;

        // 只关心字符串型命令行的自启项。
        if value_type != REG_SZ && value_type != 2 {
            continue;
        }
        let name = String::from_utf16_lossy(&name_buffer[..name_size as usize]);
        let data = decode_wide_bytes(&data_buffer[..data_size as usize]);
        result.push((name, data));
    }

    unsafe {
        RegCloseKey(handle);
    }
    result
}

/// 枚举某个键下的子键名（用于 `HKEY_USERS` 下找已加载的用户 SID）。
pub fn reg_enum_sub_keys(root: usize, sub_key: &str) -> Vec<String> {
    let sub_key_w = wide(sub_key);
    let mut handle: usize = 0;
    let rc = unsafe {
        RegOpenKeyExW(root, sub_key_w.as_ptr(), 0, KEY_ENUMERATE_SUB_KEYS, &mut handle)
    };
    if rc != 0 {
        return Vec::new();
    }

    let mut result = Vec::new();
    let mut index: u32 = 0;
    loop {
        let mut name_buffer = vec![0u16; 512];
        let mut name_size = name_buffer.len() as u32;
        let rc = unsafe {
            RegEnumKeyExW(
                handle,
                index,
                name_buffer.as_mut_ptr(),
                &mut name_size,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if rc != 0 {
            break;
        }
        result.push(String::from_utf16_lossy(&name_buffer[..name_size as usize]));
        index += 1;
    }

    unsafe {
        RegCloseKey(handle);
    }
    result
}

/// 把 UTF-16LE 字节解码成字符串（截到第一个 NUL）。
fn decode_wide_bytes(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .take_while(|unit| *unit != 0)
        .collect();
    String::from_utf16_lossy(&units)
}

// ---------------------------------------------------------------------------
// RDP 端口
// ---------------------------------------------------------------------------

/// 读取系统配置的 RDP 监听端口；读不到时回落 3389。
pub fn configured_rdp_port() -> u16 {
    match reg_read_dword(RDP_TCP_KEY, "PortNumber") {
        Some(port) if port > 0 && port <= u16::MAX as u32 => port as u16,
        _ => DEFAULT_RDP_PORT,
    }
}

/// TermService 当前加载的 `ServiceDll` 路径（未覆盖时为原生 `termsrv.dll`）。
pub fn service_dll_path() -> Option<String> {
    reg_read_string(TERMSERVICE_PARAMS_KEY, "ServiceDll")
}

// ---------------------------------------------------------------------------
// 相对鼠标注入（游戏鼠标模式的子会话侧）
// ---------------------------------------------------------------------------

/// `INPUT.type` 的鼠标类型。
const INPUT_MOUSE: u32 = 0;
/// `MOUSEEVENTF_MOVE`：相对位移。
const MOUSEEVENTF_MOVE: u32 = 0x0001;

/// Win32 `MOUSEINPUT`。
#[repr(C)]
struct MouseInput {
    dx: i32,
    dy: i32,
    mouse_data: u32,
    flags: u32,
    time: u32,
    extra_info: usize,
}

/// Win32 `INPUT`（只声明鼠标分支）。
#[repr(C)]
struct Input {
    input_type: u32,
    _padding: u32,
    mouse: MouseInput,
}

// x64 下 INPUT 必须是 40 字节，否则 SendInput 会按错位的结构读取。
const _: () = assert!(std::mem::size_of::<Input>() == 40);

/// 在**当前会话**注入相对鼠标位移。
///
/// 游戏鼠标模式下，根实例采集到的物理位移经命名管道送到子会话里的分身实例，
/// 由分身实例调用这个函数注入。相对位移不受光标位置影响，因此不会把本机光标
/// 拽进子会话，也不会被游戏窗口的边界钳制。
pub fn inject_relative_mouse(dx: i32, dy: i32) -> Result<(), String> {
    if dx == 0 && dy == 0 {
        return Ok(());
    }
    let input = Input {
        input_type: INPUT_MOUSE,
        _padding: 0,
        mouse: MouseInput {
            dx,
            dy,
            mouse_data: 0,
            flags: MOUSEEVENTF_MOVE,
            time: 0,
            extra_info: 0,
        },
    };

    let sent = unsafe {
        SendInput(
            1,
            &input as *const Input,
            std::mem::size_of::<Input>() as i32,
        )
    };
    if sent != 1 {
        return Err(last_error_message("注入相对鼠标位移失败"));
    }
    Ok(())
}

/// 当前前台窗口。
pub fn foreground_window() -> Hwnd {
    unsafe { GetForegroundWindow() }
}

/// 某个虚拟键当前是否按下（游戏鼠标模式下 Alt 用于临时释放光标）。
pub fn is_key_down(virtual_key: i32) -> bool {
    unsafe { (GetAsyncKeyState(virtual_key) as u16 & 0x8000) != 0 }
}

extern "system" {
    fn SendInput(count: u32, inputs: *const Input, size: i32) -> u32;
    fn GetForegroundWindow() -> Hwnd;
    fn GetAsyncKeyState(virtual_key: i32) -> i16;
}

// ---------------------------------------------------------------------------
// RDP ActiveX 的输入窗口
// ---------------------------------------------------------------------------

/// 输入窗口缓存：`AxHost` 每次重连都会新建子窗口，缓存需要随连接失效。
fn input_window_cache() -> &'static Mutex<HashMap<usize, usize>> {
    static CACHE: OnceLock<Mutex<HashMap<usize, usize>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 清掉某个宿主窗口对应的输入窗口缓存。
pub fn clear_rdp_input_window_cache(host: Hwnd) {
    if host.is_null() {
        return;
    }
    input_window_cache()
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .remove(&(host as usize));
}

/// 找到 RDP ActiveX 内部的输入捕获窗口。
///
/// RDP 控件把键鼠事件交给一个标题固定为 `Input Capture Window` 的子窗口处理，
/// 「观看模式」正是通过禁用该窗口实现的。
pub fn find_rdp_input_window(host: Hwnd) -> Hwnd {
    if host.is_null() {
        return std::ptr::null_mut();
    }

    if let Some(cached) = input_window_cache()
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .get(&(host as usize))
        .copied()
    {
        let cached = cached as Hwnd;
        if unsafe { IsWindow(cached) } != 0 && unsafe { IsChild(host, cached) } != 0 {
            return cached;
        }
        clear_rdp_input_window_cache(host);
    }

    struct Search {
        found: Hwnd,
    }

    unsafe extern "system" fn callback(window: Hwnd, lparam: isize) -> i32 {
        let search = &mut *(lparam as *mut Search);
        let mut buffer = [0u16; 128];
        let copied = GetWindowTextW(window, buffer.as_mut_ptr(), buffer.len() as i32);
        if copied <= 0 {
            return 1;
        }
        let text = String::from_utf16_lossy(&buffer[..copied as usize]);
        if text == "Input Capture Window" {
            search.found = window;
            return 0;
        }
        1
    }

    let mut search = Search {
        found: std::ptr::null_mut(),
    };
    unsafe {
        EnumChildWindows(host, callback, &mut search as *mut Search as isize);
    }

    if !search.found.is_null() {
        input_window_cache()
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .insert(host as usize, search.found as usize);
    }
    search.found
}

/// 禁用或恢复 RDP 输入窗口。窗口尚未创建时不做任何处理。
pub fn set_rdp_input_window_enabled(host: Hwnd, enabled: bool) {
    let input = find_rdp_input_window(host);
    if input.is_null() {
        return;
    }
    unsafe {
        EnableWindow(input, i32::from(enabled));
    }
}

/// 把键盘焦点切到 RDP 输入窗口。
pub fn try_focus_rdp_input_window(host: Hwnd) -> bool {
    let input = find_rdp_input_window(host);
    if input.is_null() {
        return false;
    }
    unsafe {
        SetFocus(input);
        GetFocus() == input
    }
}

/// RDP 输入窗口当前是否持有键盘焦点。
pub fn is_rdp_input_window_focused(host: Hwnd) -> bool {
    let input = find_rdp_input_window(host);
    if input.is_null() {
        return false;
    }
    unsafe { GetFocus() == input }
}

/// `RECT`。
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct NativeRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// `POINT`。
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct NativePoint {
    pub x: i32,
    pub y: i32,
}

/// 窗口客户区在屏幕坐标系里的矩形（`left, top, right, bottom`）。
pub fn client_rect_on_screen(window: Hwnd) -> Option<(i32, i32, i32, i32)> {
    if window.is_null() {
        return None;
    }
    let mut client = NativeRect::default();
    if unsafe { GetClientRect(window, &mut client) } == 0 {
        return None;
    }
    let mut origin = NativePoint::default();
    if unsafe { ClientToScreen(window, &mut origin) } == 0 {
        return None;
    }
    Some((
        origin.x,
        origin.y,
        origin.x + (client.right - client.left),
        origin.y + (client.bottom - client.top),
    ))
}

/// 把本地光标限制在屏幕矩形内。
pub fn clip_cursor_to(left: i32, top: i32, right: i32, bottom: i32) -> bool {
    let rect = NativeRect {
        left,
        top,
        right,
        bottom,
    };
    unsafe { ClipCursor(&rect) != 0 }
}

/// 解除光标限制。
pub fn release_clip_cursor() -> bool {
    unsafe { ClipCursor(std::ptr::null()) != 0 }
}

/// 已经调用过多少次 `ShowCursor(false)`，用于成对恢复显示计数。
static CURSOR_HIDE_CALLS: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);

/// 隐藏本地光标（`ShowCursor` 是计数器，必须一直调到负值）。
///
/// 与 BGI 一致：最多尝试 64 次，并记录实际调用次数，恢复时逐次加回，
/// 避免把系统的显示计数改乱。
pub fn hide_cursor() {
    use std::sync::atomic::Ordering;
    if CURSOR_HIDE_CALLS.load(Ordering::SeqCst) > 0 {
        return;
    }
    let mut calls = 0;
    loop {
        let count = unsafe { ShowCursor(0) };
        calls += 1;
        if count < 0 || calls >= 64 {
            break;
        }
    }
    CURSOR_HIDE_CALLS.store(calls, Ordering::SeqCst);
}

/// 恢复本地光标显示（按隐藏时的调用次数逐次加回）。
pub fn show_cursor() {
    use std::sync::atomic::Ordering;
    let calls = CURSOR_HIDE_CALLS.swap(0, Ordering::SeqCst);
    for _ in 0..calls {
        unsafe {
            ShowCursor(1);
        }
    }
}

/// 把光标移到屏幕坐标。
pub fn move_cursor_to(x: i32, y: i32) {
    unsafe {
        SetCursorPos(x, y);
    }
}

/// 当前光标屏幕坐标。
pub fn cursor_position() -> (i32, i32) {
    let mut point = NativePoint::default();
    if unsafe { GetCursorPos(&mut point) } == 0 {
        return (0, 0);
    }
    (point.x, point.y)
}
/// 前台窗口是否属于别的进程（即不是我们自己的窗口）。
///
/// 游戏鼠标模式的注入只在「原神在前台」时才有意义：分身实例收到位移时，
/// 如果前台还是我们自己的窗口，注进去只会让鼠标在界面里乱跑。
/// BGI 用 `IsGameOperable()` 判断，这里用「前台窗口不是本进程」做等价近似。
pub fn foreground_is_other_process() -> bool {
    let window = unsafe { GetForegroundWindow() };
    if window.is_null() {
        return false;
    }
    let mut process_id = 0u32;
    unsafe {
        GetWindowThreadProcessId(window, &mut process_id);
    }
    process_id != 0 && process_id != unsafe { GetCurrentProcessId() }
}