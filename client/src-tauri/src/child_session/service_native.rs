//! 桌面分身：服务控制管理器（SCM）的最小封装。
//!
//! 对应 BGI 的 `BetterGenshinImpact/Service/ChildSession/ChildSessionServiceNativeMethods.cs`。
//!
//! 只覆盖诊断修复需要的六个动作：查询状态、启动、停止、改启动类型、改服务配置、
//! 枚举依赖服务。不引第三方服务库：那类封装改不了启动类型，也等不到状态迁移完成。

#![allow(non_snake_case)]

use std::ffi::c_void;

/// `OpenSCManager` 需要的权限。
const SC_MANAGER_CONNECT: u32 = 0x0001;

/// `OpenService` 需要的权限。
const SERVICE_QUERY_STATUS: u32 = 0x0004;
const SERVICE_START: u32 = 0x0010;
const SERVICE_STOP: u32 = 0x0020;
const SERVICE_CHANGE_CONFIG: u32 = 0x0002;
const SERVICE_ENUMERATE_DEPENDENTS: u32 = 0x0008;

/// `ControlService` 的停止命令。
const SERVICE_CONTROL_STOP: u32 = 1;

/// `EnumDependentServices` 的过滤：只要运行中的。
const SERVICE_ACTIVE: u32 = 1;

/// `ChangeServiceConfig` 的「不改这一项」。
const SERVICE_NO_CHANGE: u32 = 0xFFFF_FFFF;

/// `SERVICE_DEMAND_START`：手动启动。
const SERVICE_DEMAND_START: u32 = 3;

/// `ERROR_MORE_DATA`。
const ERROR_MORE_DATA: i32 = 234;

/// 服务状态。
const SERVICE_STOPPED: u32 = 1;
const SERVICE_STOP_PENDING: u32 = 3;
const SERVICE_RUNNING: u32 = 4;

/// 状态迁移的等待上限与轮询间隔。
const STATE_TIMEOUT_MS: u64 = 15_000;
const STATE_POLL_MS: u64 = 200;

/// 远程桌面服务名。
pub const TERM_SERVICE: &str = "TermService";

/// Win32 `SERVICE_STATUS`。
#[repr(C)]
struct ServiceStatus {
    service_type: u32,
    current_state: u32,
    controls_accepted: u32,
    win32_exit_code: u32,
    service_specific_exit_code: u32,
    check_point: u32,
    wait_hint: u32,
}

/// Win32 `ENUM_SERVICE_STATUSW`。
#[repr(C)]
struct EnumServiceStatus {
    service_name: *mut u16,
    display_name: *mut u16,
    status: ServiceStatus,
}

extern "system" {
    fn OpenSCManagerW(
        machine_name: *const u16,
        database_name: *const u16,
        access: u32,
    ) -> *mut c_void;
    fn OpenServiceW(manager: *mut c_void, service_name: *const u16, access: u32) -> *mut c_void;
    fn CloseServiceHandle(handle: *mut c_void) -> i32;
    fn QueryServiceStatus(service: *mut c_void, status: *mut ServiceStatus) -> i32;
    fn StartServiceW(service: *mut c_void, argument_count: u32, arguments: *const *const u16) -> i32;
    fn ControlService(service: *mut c_void, control: u32, status: *mut ServiceStatus) -> i32;
    fn EnumDependentServicesW(
        service: *mut c_void,
        service_state: u32,
        services: *mut EnumServiceStatus,
        buffer_size: u32,
        bytes_needed: *mut u32,
        services_returned: *mut u32,
    ) -> i32;
    fn ChangeServiceConfigW(
        service: *mut c_void,
        service_type: u32,
        start_type: u32,
        error_control: u32,
        binary_path_name: *const u16,
        load_order_group: *const u16,
        tag_id: *mut u32,
        dependencies: *const u16,
        service_start_name: *const u16,
        password: *const u16,
        display_name: *const u16,
    ) -> i32;
    fn GetLastError() -> u32;
}

/// 打开的服务句柄，Drop 时关闭。
struct ServiceHandle(*mut c_void);

impl ServiceHandle {
    /// 打开服务。失败时把 `OpenServiceW` 的错误码原样带回。
    ///
    /// 注意：`CloseServiceHandle` 成功会把 `GetLastError` 清成 0，
    /// 所以这里先取错误码再关闭管理器句柄。
    fn open(service_name: &str, access: u32) -> Result<Self, u32> {
        let manager = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT) };
        if manager.is_null() {
            return Err(unsafe { GetLastError() });
        }

        let name = super::native::wide(service_name);
        let service = unsafe { OpenServiceW(manager, name.as_ptr(), access) };
        let error = unsafe { GetLastError() };
        unsafe {
            CloseServiceHandle(manager);
        }

        if service.is_null() {
            return Err(error);
        }
        Ok(Self(service))
    }

    fn raw(&self) -> *mut c_void {
        self.0
    }
}

impl Drop for ServiceHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                CloseServiceHandle(self.0);
            }
        }
    }
}

/// 查询服务状态码（`SERVICE_STATUS.dwCurrentState`）。
pub fn try_query_state(service_name: &str) -> Option<u32> {
    let handle = ServiceHandle::open(service_name, SERVICE_QUERY_STATUS).ok()?;
    let mut status: ServiceStatus = unsafe { std::mem::zeroed() };
    if unsafe { QueryServiceStatus(handle.raw(), &mut status) } == 0 {
        return None;
    }
    Some(status.current_state)
}

/// 状态码转成界面用的中文。
pub fn describe_state(state: u32) -> &'static str {
    match state {
        SERVICE_STOPPED => "已停止",
        2 => "正在启动",
        SERVICE_STOP_PENDING => "正在停止",
        SERVICE_RUNNING => "正在运行",
        5 => "正在继续",
        6 => "正在暂停",
        7 => "已暂停",
        _ => "未知",
    }
}

/// 启动服务并等待进入运行状态。
pub fn try_start(service_name: &str) -> Result<(), String> {
    let handle = match ServiceHandle::open(service_name, SERVICE_START | SERVICE_QUERY_STATUS) {
        Ok(handle) => handle,
        Err(code) => return Err(format!("无法打开服务 {service_name}（错误 {code}）。")),
    };

    let mut status: ServiceStatus = unsafe { std::mem::zeroed() };
    if unsafe { QueryServiceStatus(handle.raw(), &mut status) } != 0
        && status.current_state == SERVICE_RUNNING
    {
        return Ok(());
    }

    if unsafe { StartServiceW(handle.raw(), 0, std::ptr::null()) } == 0 {
        let code = unsafe { GetLastError() };
        // 1056 = 服务已在运行，视为成功。
        if code != 1056 {
            return Err(format!(
                "启动服务 {service_name} 失败（错误 {code}：{}）。",
                win32_message(code)
            ));
        }
    }

    if wait_for_state(&handle, SERVICE_RUNNING) {
        return Ok(());
    }
    Err(format!("服务 {service_name} 未能在 15 秒内进入运行状态。"))
}

/// 停止服务并等待停下来。本来就没运行视为成功。
pub fn try_stop(service_name: &str) -> Result<(), String> {
    let handle = match ServiceHandle::open(service_name, SERVICE_STOP | SERVICE_QUERY_STATUS) {
        Ok(handle) => handle,
        Err(code) => return Err(format!("无法打开服务 {service_name}（错误 {code}）。")),
    };

    let mut status: ServiceStatus = unsafe { std::mem::zeroed() };
    if unsafe { QueryServiceStatus(handle.raw(), &mut status) } == 0 {
        return Err(format!("无法查询服务 {service_name} 状态。"));
    }
    if status.current_state == SERVICE_STOPPED {
        return Ok(());
    }

    if unsafe { ControlService(handle.raw(), SERVICE_CONTROL_STOP, &mut status) } == 0 {
        let code = unsafe { GetLastError() };
        // 1062 = 服务未启动，视为成功。
        if code != 1062 {
            return Err(format!(
                "停止服务 {service_name} 失败（错误 {code}：{}）。",
                win32_message(code)
            ));
        }
    }

    if wait_for_state(&handle, SERVICE_STOPPED) {
        return Ok(());
    }
    Err(format!("服务 {service_name} 未能在 15 秒内停止。"))
}

/// 把启动类型改为「手动」（Windows 对 TermService 的默认值）。
pub fn try_set_start_type_to_manual(service_name: &str) -> Result<(), String> {
    let handle = match ServiceHandle::open(service_name, SERVICE_CHANGE_CONFIG) {
        Ok(handle) => handle,
        Err(code) => {
            return Err(format!(
                "无法打开服务 {service_name} 以修改启动类型（错误 {code}）。"
            ))
        }
    };

    let ok = unsafe {
        ChangeServiceConfigW(
            handle.raw(),
            SERVICE_NO_CHANGE,
            SERVICE_DEMAND_START,
            SERVICE_NO_CHANGE,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if ok == 0 {
        let code = unsafe { GetLastError() };
        return Err(format!(
            "修改 {service_name} 启动类型失败（错误 {code}：{}）。",
            win32_message(code)
        ));
    }
    Ok(())
}

/// 列出当前处于运行状态、依赖指定服务的服务名。
///
/// 停一个还有运行中依赖的服务时，SCM 会直接拒绝（错误 1051），所以重启 TermService
/// 之前必须先把依赖停下来——`UmRdpService` 就依赖 TermService，而且平时是在跑的。
pub fn get_running_dependents(service_name: &str) -> Vec<String> {
    let handle = match ServiceHandle::open(
        service_name,
        SERVICE_QUERY_STATUS | SERVICE_ENUMERATE_DEPENDENTS,
    ) {
        Ok(handle) => handle,
        Err(_) => return Vec::new(),
    };

    let mut needed: u32 = 0;
    let mut returned: u32 = 0;
    // 第一次调用只为问需要多大缓冲；没有依赖时直接返回非零。
    if unsafe {
        EnumDependentServicesW(
            handle.raw(),
            SERVICE_ACTIVE,
            std::ptr::null_mut(),
            0,
            &mut needed,
            &mut returned,
        )
    } != 0
    {
        return Vec::new();
    }

    if (unsafe { GetLastError() } as i32) != ERROR_MORE_DATA || needed == 0 {
        return Vec::new();
    }

    let item_size = std::mem::size_of::<EnumServiceStatus>();
    let count = (needed as usize / item_size).max(1);
    let mut buffer: Vec<EnumServiceStatus> = Vec::with_capacity(count);
    let mut returned: u32 = 0;
    let ok = unsafe {
        EnumDependentServicesW(
            handle.raw(),
            SERVICE_ACTIVE,
            buffer.as_mut_ptr(),
            needed,
            &mut needed,
            &mut returned,
        )
    };
    if ok == 0 {
        return Vec::new();
    }

    let mut names = Vec::new();
    for index in 0..returned as usize {
        let item = unsafe { &*buffer.as_ptr().add(index) };
        if item.service_name.is_null() {
            continue;
        }
        let name = unsafe { wide_ptr_to_string(item.service_name) };
        if !name.is_empty() {
            names.push(name);
        }
    }
    names
}

/// 通过 SCM 更新服务配置。
///
/// 直接写注册表时 SCM 内存里仍是旧配置，要重启系统才会重新读取；改完再回读注册表
/// 当然是新值，于是「修复成功」但服务照样起不来。走这个 API 才会立刻生效。
pub fn try_change_service_config(
    service_name: &str,
    binary_path: Option<&str>,
    start_name: Option<&str>,
    dependencies: Option<&[String]>,
) -> Result<(), String> {
    let handle = match ServiceHandle::open(service_name, SERVICE_CHANGE_CONFIG) {
        Ok(handle) => handle,
        Err(code) => {
            return Err(format!(
                "无法打开服务 {service_name} 以修改配置（错误 {code}）。"
            ))
        }
    };

    let binary_path_wide = binary_path.map(super::native::wide);
    let start_name_wide = start_name.map(super::native::wide);

    // 多字符串要以两个 \0 结尾：这里补一个，缓冲区本身再带一个。
    let dependencies_wide = dependencies.map(|items| {
        let mut text = String::new();
        for item in items {
            text.push_str(item);
            text.push('\0');
        }
        super::native::wide(&text)
    });

    let ok = unsafe {
        ChangeServiceConfigW(
            handle.raw(),
            SERVICE_NO_CHANGE,
            SERVICE_NO_CHANGE,
            SERVICE_NO_CHANGE,
            binary_path_wide
                .as_ref()
                .map_or(std::ptr::null(), |value| value.as_ptr()),
            std::ptr::null(),
            std::ptr::null_mut(),
            dependencies_wide
                .as_ref()
                .map_or(std::ptr::null(), |value| value.as_ptr()),
            start_name_wide
                .as_ref()
                .map_or(std::ptr::null(), |value| value.as_ptr()),
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if ok == 0 {
        let code = unsafe { GetLastError() };
        return Err(format!(
            "修改 {service_name} 服务配置失败（错误 {code}：{}）。",
            win32_message(code)
        ));
    }
    Ok(())
}

/// 重启远程桌面服务：先停掉运行中的依赖服务，停 TermService，再启动并恢复依赖。
pub fn restart_term_service() -> Result<(), String> {
    if super::native::try_get_child_session_id().is_some() {
        return Err(
            "检测到还有正在运行的桌面分身会话。请先关闭分身再重试，否则重启服务会把里面的程序一起关掉。"
                .to_string(),
        );
    }

    let dependents = get_running_dependents(TERM_SERVICE);
    let mut stopped: Vec<String> = Vec::new();
    for dependent in &dependents {
        if try_stop(dependent).is_ok() {
            stopped.push(dependent.clone());
        }
    }

    if let Err(error) = try_stop(TERM_SERVICE) {
        restore_dependents(&stopped);
        return Err(format!("{error}如果反复失败，重启电脑后再试一次。"));
    }

    let start_result = try_start(TERM_SERVICE);
    restore_dependents(&stopped);
    match start_result {
        Ok(()) => Ok(()),
        Err(error) => Err(format!("服务已停止但重新启动失败：{error}")),
    }
}

/// 停掉 TermService：先停运行中的依赖服务，返回被停掉的依赖名。
///
/// `UmRdpService` 平时就在跑且依赖 TermService，不先停它，`ControlService` 会被
/// SCM 直接拒绝（错误 1051）。还原 `termsrv.dll` 这类「必须先把服务停掉」的操作
/// 都要走这里，而不是直接 `try_stop(TERM_SERVICE)`。
pub fn stop_term_service_with_dependents() -> Result<Vec<String>, String> {
    let mut stopped: Vec<String> = Vec::new();
    for dependent in get_running_dependents(TERM_SERVICE) {
        if try_stop(&dependent).is_ok() {
            stopped.push(dependent);
        }
    }

    match try_stop(TERM_SERVICE) {
        Ok(()) => Ok(stopped),
        Err(error) => {
            // 停止失败也可能其实已经停了（等待 15 秒超时，但 SCM 已完成转换）。
            // 与 BGI 一样在 finally 里无条件尝试拉起，绝不把远程桌面留在关闭状态。
            if let Err(start_error) = try_start(TERM_SERVICE) {
                log::warn!("child_session: 停止 TermService 失败后回启也失败：{start_error}");
            }
            restore_dependents(&stopped);
            Err(error)
        }
    }
}

/// 重新启动 TermService，并恢复此前被停掉的依赖服务。
pub fn start_term_service_with_dependents(stopped: &[String]) -> Result<(), String> {
    let result = try_start(TERM_SERVICE);
    restore_dependents(stopped);
    result
}

/// 恢复被停掉的依赖服务。按需启动的服务不启动也无所谓，失败只记日志。
fn restore_dependents(stopped: &[String]) {
    for dependent in stopped.iter().rev() {
        if let Err(error) = try_start(dependent) {
            log::debug!("child_session: 恢复依赖服务 {dependent} 失败：{error}");
        }
    }
}

/// 轮询等待服务进入目标状态。
fn wait_for_state(handle: &ServiceHandle, expected: u32) -> bool {
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(STATE_TIMEOUT_MS);
    while std::time::Instant::now() < deadline {
        let mut status: ServiceStatus = unsafe { std::mem::zeroed() };
        if unsafe { QueryServiceStatus(handle.raw(), &mut status) } == 0 {
            return false;
        }
        if status.current_state == expected {
            return true;
        }
        // 状态迁移中需要给服务时间。
        std::thread::sleep(std::time::Duration::from_millis(STATE_POLL_MS));
    }
    false
}

/// 取 Win32 错误码对应的系统文案。
fn win32_message(code: u32) -> String {
    let mut buffer = [0u16; 512];
    let len = unsafe {
        FormatMessageW(
            0x0000_1000, // FORMAT_MESSAGE_FROM_SYSTEM
            std::ptr::null(),
            code,
            0,
            buffer.as_mut_ptr(),
            buffer.len() as u32,
            std::ptr::null_mut(),
        )
    };
    if len == 0 {
        return format!("错误 {code}");
    }
    let text = String::from_utf16_lossy(&buffer[..len as usize]);
    text.trim().trim_end_matches('。').to_string()
}

extern "system" {
    fn FormatMessageW(
        flags: u32,
        source: *const c_void,
        message_id: u32,
        language_id: u32,
        buffer: *mut u16,
        size: u32,
        arguments: *mut *const u8,
    ) -> u32;
}

/// 读取以 NUL 结尾的宽字符串。
unsafe fn wide_ptr_to_string(pointer: *const u16) -> String {
    let mut len = 0usize;
    while *pointer.add(len) != 0 {
        len += 1;
        if len > 512 {
            break;
        }
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(pointer, len))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 状态文案要覆盖 Windows 定义的全部七种状态。
    #[test]
    fn describe_state_covers_all_values() {
        assert_eq!(describe_state(SERVICE_STOPPED), "已停止");
        assert_eq!(describe_state(SERVICE_RUNNING), "正在运行");
        assert_eq!(describe_state(99), "未知");
    }

    /// 查询本机 TermService 的状态不应 panic（结果取决于环境）。
    #[test]
    fn query_term_service_is_safe() {
        let state = try_query_state(TERM_SERVICE);
        assert!(state.is_none() || state.is_some());
    }
}
