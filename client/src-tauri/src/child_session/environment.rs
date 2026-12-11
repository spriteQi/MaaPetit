//! 桌面分身：环境检查。
//!
//! 对应 BGI 的 `BetterGenshinImpact/Service/ChildSession/ChildSessionEnvironmentCheck.cs`。
//!
//! 桌面分身依赖三样系统能力：`wtsapi32` 的 Child Session 接口、远程桌面服务
//! （TermService）以及一个没被第三方补丁接管的 `termsrv.dll`。任何一项被改坏，
//! 表现都只是「RDP 连不上」，看错误码根本定位不到原因，所以这里把每一项单独查一遍，
//! 给出可读结论与可执行的修复动作。
//!
//! 检查项共 10 条：其中 `hello-only` 只展示 `DevicePasswordLessBuildVersion` 的原始值，
//! 任何机器上都不判定、不触发，仅用于在「全部检查项」里说明「这里没检查」而不是「这里没问题」。

#![allow(non_snake_case)]

use std::collections::HashMap;
use std::ffi::c_void;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use super::native;
use super::service_native;

// ---------------------------------------------------------------------------
// 数据模型
// ---------------------------------------------------------------------------

/// 检查结论的严重级别。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Severity {
    /// 会阻塞或明显影响建立会话。
    Warning,
    /// 不阻塞启动，但会影响后续使用或让修复失效。
    Notice,
    /// 未触发，仅用于「全部检查项」视图。
    Normal,
}

/// 一条检查结论。
#[derive(Debug, Clone)]
pub struct Issue {
    pub id: &'static str,
    pub title: String,
    pub summary: String,
    pub detail: String,
    pub severity: Severity,
    pub can_auto_fix: bool,
}

impl Issue {
    fn new(
        id: &'static str,
        title: &str,
        summary: String,
        detail: String,
        severity: Severity,
        can_auto_fix: bool,
    ) -> Self {
        Self {
            id,
            title: title.to_string(),
            summary,
            detail,
            severity,
            can_auto_fix,
        }
    }
}

/// 检查项 ID。
pub mod ids {
    pub const CHILD_SESSION_API_MISSING: &str = "child-session-api-missing";
    pub const TERMSERVICE_DISABLED: &str = "termservice-disabled";
    pub const TERMSERVICE_STOPPED: &str = "termservice-stopped";
    pub const RDP_DISABLED: &str = "rdp-disabled";
    pub const HELLO_ONLY: &str = "hello-only";
    pub const RDP_WRAPPER: &str = "rdp-wrapper";
    pub const TERMSERVICE_DLL_TYPE: &str = "termservice-dll-type";
    pub const TERMSERVICE_KEY_BROKEN: &str = "termservice-key-broken";
    pub const RDP_TOOL_PERSISTENCE: &str = "rdp-tool-persistence";
    pub const TERMSRV_DLL_TAMPERED: &str = "termsrv-dll-tampered";
}

// ---------------------------------------------------------------------------
// 注册表路径与服务常量
// ---------------------------------------------------------------------------

const PASSWORDLESS_KEY: &str = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\PasswordLess\\Device";
const TERMINAL_SERVER_KEY: &str = "SYSTEM\\CurrentControlSet\\Control\\Terminal Server";
const TERMINAL_SERVER_POLICY_KEY: &str =
    "SOFTWARE\\Policies\\Microsoft\\Windows NT\\Terminal Services";
const TERM_SERVICE_KEY: &str = "SYSTEM\\CurrentControlSet\\Services\\TermService";
const TERM_SERVICE_PARAMETERS_KEY: &str = "SYSTEM\\CurrentControlSet\\Services\\TermService\\Parameters";

/// TermService 的期望配置。
const EXPECTED_IMAGE_PATH: &str = "%SystemRoot%\\System32\\svchost.exe -k NetworkService";
const EXPECTED_OBJECT_NAME: &str = "NT AUTHORITY\\NetworkService";

/// 破解工具特征关键词。
///
/// `autoupdate.bat` 看着通用，其实是 RDP Wrapper Autoupdate 的专用脚本名：
/// 它注册的任务就是 `cmd.exe /C "...\autoupdate.bat" -log`，而改名后的任务名不再含
/// `rdpwrap`，只查任务名会漏掉。与 BGI 的 15 个关键词保持一致。
const TOOL_KEYWORDS: [&str; 15] = [
    "rdpwrap",
    "rdp wrapper",
    "rdp-wrapper",
    "rdp_wrapper",
    "rdpwrapper",
    "superrdp",
    "termwrap",
    "umwrap",
    "endpwrap",
    "rdpwinst",
    "rdpwupdater",
    "rdp_cnc",
    "rdp-cnc",
    "autoupdate.bat",
    "rdpwrap.ini",
];

/// 工具留下的 termsrv.dll 备份文件名。
const TERMSRV_BACKUP_NAMES: [&str; 6] = [
    ".termsrv.dll",
    "termsrv.dll.bak",
    "termsrv.dll.orig",
    "termsrv.dll.rdpwrap",
    "termsrv.dll.uninstall_bak",
    "termsrv.dll.old",
];

/// 扫描缓存有效期。
const SCAN_CACHE_TTL: Duration = Duration::from_secs(30);
/// 已验证结论的有效期。
const VERIFIED_CACHE_TTL: Duration = Duration::from_secs(300);
/// 未能验证结论的有效期。
const UNVERIFIED_CACHE_TTL: Duration = Duration::from_secs(30);
/// sfc 校验超时。
const SFC_VERIFY_TIMEOUT: Duration = Duration::from_secs(180);

extern "system" {
    fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
    fn OpenProcessToken(process: *mut c_void, access: u32, token: *mut *mut c_void) -> i32;
    fn GetTokenInformation(
        token: *mut c_void,
        class: u32,
        information: *mut c_void,
        length: u32,
        returned: *mut u32,
    ) -> i32;
    fn CloseHandle(handle: *mut c_void) -> i32;
    fn GetCurrentProcess() -> *mut c_void;
    fn GetWindowsDirectoryW(buffer: *mut u16, size: u32) -> u32;
}

/// `TOKEN_QUERY`。
const TOKEN_QUERY: u32 = 0x0008;
/// `TokenElevation`。
const TOKEN_ELEVATION: u32 = 20;

/// 进程是否以管理员权限运行。
pub fn is_elevated() -> bool {
    unsafe {
        let mut token: *mut c_void = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let mut elevated: u32 = 0;
        let mut returned: u32 = 0;
        let ok = GetTokenInformation(
            token,
            TOKEN_ELEVATION,
            &mut elevated as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
            &mut returned,
        );
        CloseHandle(token);
        ok != 0 && elevated != 0
    }
}

/// `%SystemRoot%\System32`。与进程位数无关，永远是 System32。
pub fn system_directory() -> PathBuf {
    let mut buffer = [0u16; 260];
    let len = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) };
    if len == 0 {
        return PathBuf::from("C:\\Windows\\System32");
    }
    PathBuf::from(String::from_utf16_lossy(&buffer[..len as usize]))
}

/// `%SystemRoot%`。
fn windows_directory() -> PathBuf {
    let mut buffer = [0u16; 260];
    let len = unsafe { GetWindowsDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) };
    if len == 0 {
        return PathBuf::from("C:\\Windows");
    }
    PathBuf::from(String::from_utf16_lossy(&buffer[..len as usize]))
}

/// `termsrv.dll` 的原生路径。
pub fn termsrv_path() -> PathBuf {
    system_directory().join("termsrv.dll")
}

/// 系统 build 号（用于判断 Win11 才需要的 `StateRepository` 依赖）。
pub fn windows_build() -> u32 {
    native::reg_read_string(
        "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion",
        "CurrentBuildNumber",
    )
    .and_then(|text| text.trim().parse::<u32>().ok())
    .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// 环境检查入口
// ---------------------------------------------------------------------------

/// 只返回已触发的问题（供连接失败提示与日志使用），按采集顺序排列。
pub fn collect() -> Vec<Issue> {
    let mut issues = Vec::new();
    collect_child_session_api_issue(&mut issues);
    collect_term_service_issue(&mut issues);
    collect_rdp_host_issue(&mut issues);
    collect_rdp_wrapper_issue(&mut issues);
    collect_service_dll_type_issue(&mut issues);
    collect_service_key_issue(&mut issues);
    collect_tool_persistence_issue(&mut issues);
    collect_termsrv_issue(&mut issues);
    issues
}

/// 返回全部 10 项，未触发的补成 `Severity::Normal`，按声明顺序排列。
pub fn collect_all() -> Vec<Issue> {
    let triggered = collect();
    let mut result = Vec::with_capacity(10);

    for id in [
        ids::CHILD_SESSION_API_MISSING,
        ids::TERMSERVICE_DISABLED,
        ids::TERMSERVICE_STOPPED,
        ids::RDP_DISABLED,
        ids::HELLO_ONLY,
        ids::RDP_WRAPPER,
        ids::TERMSERVICE_DLL_TYPE,
        ids::TERMSERVICE_KEY_BROKEN,
        ids::RDP_TOOL_PERSISTENCE,
        ids::TERMSRV_DLL_TAMPERED,
    ] {
        match triggered.iter().find(|issue| issue.id == id) {
            Some(issue) => result.push(issue.clone()),
            None => result.push(normal_issue(id)),
        }
    }
    result
}

/// 结论汇总，用于日志与失败提示。
pub fn build_summary(issues: &[Issue]) -> String {
    if issues.is_empty() {
        return String::new();
    }
    let mut text = String::from("桌面分身环境检查发现以下问题：\n");
    for issue in issues {
        text.push_str(&format!("· {}：{}\n", issue.title, issue.summary));
    }
    text.trim_end().to_string()
}

/// 修复前的确认文案。
pub fn fix_hint(id: &str) -> &'static str {
    match id {
        ids::RDP_DISABLED => "这会打开本机的远程桌面监听并重启远程桌面服务。",
        ids::RDP_WRAPPER => {
            "这会把 TermService 还原成系统原生的 termsrv.dll，并清理相关开机任务；还原后多用户并发远程桌面的能力会失效。"
        }
        ids::TERMSERVICE_DISABLED => "这会把远程桌面服务的启动类型从「禁用」改回「手动」并启动它。",
        ids::TERMSERVICE_STOPPED => "这会启动远程桌面服务。",
        ids::TERMSERVICE_DLL_TYPE => "这会把 ServiceDll 写回原生路径与正确类型，然后重启服务。",
        ids::TERMSERVICE_KEY_BROKEN => "这会恢复 TermService 服务键的默认值（依赖只追加），然后重启服务。",
        ids::RDP_TOOL_PERSISTENCE => "这会导出备份后删除这些开机任务与自启项。",
        ids::TERMSRV_DLL_TAMPERED => {
            "这会先用工具留下的备份还原 termsrv.dll（还原后会复核，不通过自动回滚）；没有可用备份时，在服务停止的状态下用 sfc 只修这一个文件，几秒到几十秒、当场生效、不需要重启；连它都修不好才会弹出命令行窗口跑完整扫描（5~15 分钟）。"
        }
        _ => "这会修改系统设置。",
    }
}

/// 未触发项的展示形态。
fn normal_issue(id: &'static str) -> Issue {
    let (title, summary, detail) = match id {
        ids::CHILD_SESSION_API_MISSING => (
            "系统版本过低",
            "系统提供 Child Session 接口".to_string(),
            "检查项：wtsapi32 是否导出 WTSEnableChildSessions（Windows 10 1803 起提供）。"
                .to_string(),
        ),
        ids::TERMSERVICE_DISABLED => (
            "远程桌面服务已被禁用",
            format!(
                "启动类型：{}",
                query_term_service()
                    .map(|state| state.start_type)
                    .unwrap_or_else(|| "未知".to_string())
            ),
            "检查项：TermService 的启动类型是否为「禁用」。".to_string(),
        ),
        ids::TERMSERVICE_STOPPED => (
            "远程桌面服务未运行",
            format!(
                "运行状态：{}",
                query_term_service()
                    .map(|state| state.state)
                    .unwrap_or_else(|| "未知".to_string())
            ),
            "检查项：TermService 是否处于运行状态。".to_string(),
        ),
        ids::RDP_DISABLED => (
            "远程桌面主机已关闭",
            format!("fDenyTSConnections：{}", describe_rdp_deny_value()),
            "检查项：注册表 fDenyTSConnections 是否为 1（关闭远程桌面）。".to_string(),
        ),
        ids::HELLO_ONLY => (
            "Windows Hello 登录配置",
            format!(
                "DevicePasswordLessBuildVersion：{}（仅供参考）",
                native::reg_read_dword(PASSWORDLESS_KEY, "DevicePasswordLessBuildVersion")
                    .map(|value| value.to_string())
                    .unwrap_or_else(|| "未设置".to_string())
            ),
            "仅展示 DevicePasswordLessBuildVersion 的原始值，不能据此判断桌面分身是否可用。值为 2 的环境也可能正常连接，无需因此修改设置。若实际遇到密码登录失败，可到「设置 → 帐户 → 登录选项」核实 Windows Hello 登录设置。".to_string(),
        ),
        ids::RDP_WRAPPER => {
            let dll = service_dll_path();
            (
                "远程桌面服务被第三方补丁接管",
                format!(
                    "ServiceDll：{}",
                    dll.as_deref()
                        .map(|path| file_name_of(path))
                        .unwrap_or_default()
                ),
                format!(
                    "检查项：ServiceDll 是否指向原生 termsrv.dll（当前：{}）。",
                    dll.unwrap_or_else(|| "读取失败".to_string())
                ),
            )
        }
        ids::TERMSERVICE_DLL_TYPE => (
            "ServiceDll 的值已损坏",
            format!("值类型：{}", describe_service_dll_kind()),
            "检查项：ServiceDll 是否存在，且类型为 REG_EXPAND_SZ。".to_string(),
        ),
        ids::TERMSERVICE_KEY_BROKEN => (
            "服务注册表项被整体覆盖",
            format!(
                "异常字段：{}",
                describe_service_key_deviation_count(&service_key_deviations())
            ),
            "检查项：ImagePath / ObjectName / 依赖服务是否与系统默认一致。".to_string(),
        ),
        ids::RDP_TOOL_PERSISTENCE => (
            "存在破解工具的开机自启项",
            describe_tool_persistence_summary(),
            "检查项：计划任务与 Run 自启项中是否留有 RDP 破解工具（计划任务需要管理员权限才能读取）。"
                .to_string(),
        ),
        _ => {
            let state = termsrv_state();
            (
                "termsrv.dll 与系统组件库不一致",
                describe_termsrv_state(&state),
                "检查项：termsrv.dll 与系统组件库是否一致（sfc /verifyfile）。".to_string(),
            )
        }
    };

    Issue::new(
        id,
        title,
        format!("未触发 · {summary}"),
        detail,
        Severity::Normal,
        false,
    )
}

// ---------------------------------------------------------------------------
// 逐项采集
// ---------------------------------------------------------------------------

/// `wtsapi32` 是否导出 Child Session 接口。
pub fn child_session_api_available() -> bool {
    let name = native::wide("wtsapi32.dll");
    unsafe {
        let module = LoadLibraryW(name.as_ptr());
        if module.is_null() {
            return false;
        }
        let found = GetProcAddress(module, c"WTSEnableChildSessions".as_ptr() as *const u8);
        FreeLibrary(module);
        !found.is_null()
    }
}

extern "system" {
    fn LoadLibraryW(path: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
    fn FreeLibrary(module: *mut c_void) -> i32;
}

fn collect_child_session_api_issue(issues: &mut Vec<Issue>) {
    if child_session_api_available() {
        return;
    }
    issues.push(Issue::new(
        ids::CHILD_SESSION_API_MISSING,
        "系统版本过低",
        "当前系统不支持 Child Session，桌面分身无法使用。".to_string(),
        "桌面分身依赖 Windows 10 1803 起提供的 Child Session 接口（wtsapi32 的 WTSEnableChildSessions）。更早的系统没有这个导出，无法通过任何设置启用。\r\n\r\n处理：升级到 Windows 10 1803 或更新版本。".to_string(),
        Severity::Warning,
        false,
    ));
}

/// TermService 的启动类型与运行状态。
pub struct TermServiceState {
    pub start_type: String,
    pub state: String,
    /// 注册表 `Start` 是否为 4（禁用）。
    pub disabled: bool,
    /// `SERVICE_STATUS.dwCurrentState`。
    pub state_code: Option<u32>,
}

/// 查询 TermService 的启动类型与运行状态。
///
/// 注意：`Start` 值缺失或类型异常时按 `Unknown` 处理，两个分支都不触发，
/// 这是与 BGI 保持一致的行为（宁可漏报也不误报）。
pub fn query_term_service() -> Option<TermServiceState> {
    let start = native::reg_read_dword(TERM_SERVICE_KEY, "Start");
    let start_type = match start {
        Some(2) => "自动",
        Some(3) => "手动",
        Some(4) => "禁用",
        Some(_) => "未知",
        None => "未知",
    };
    let state_code = service_native::try_query_state(service_native::TERM_SERVICE);
    let state = state_code
        .map(service_native::describe_state)
        .unwrap_or("未知");

    Some(TermServiceState {
        start_type: start_type.to_string(),
        state: state.to_string(),
        disabled: start == Some(4),
        state_code,
    })
}

fn collect_term_service_issue(issues: &mut Vec<Issue>) {
    let Some(state) = query_term_service() else {
        return;
    };

    if state.disabled {
        issues.push(Issue::new(
            ids::TERMSERVICE_DISABLED,
            "远程桌面服务已被禁用",
            "TermService 的启动类型是「禁用」，分身无法建立会话。".to_string(),
            "远程桌面服务（TermService）被设为「禁用」后，系统不会启动它，RDP 监听器也就不存在，桌面分身必然连接失败。\r\n\r\n处理：把启动类型改回「手动」并启动服务。诊断面板可以直接修复。".to_string(),
            Severity::Warning,
            true,
        ));
        return;
    }

    if state.state_code == Some(1) {
        issues.push(Issue::new(
            ids::TERMSERVICE_STOPPED,
            "远程桌面服务未运行",
            "TermService 处于停止状态，分身无法建立会话。".to_string(),
            "远程桌面服务（TermService）当前没有运行。它通常是按需启动的，但如果启动失败，桌面分身就无法建立会话。\r\n\r\n处理：启动服务；若启动后立刻又停下，检查系统日志中 TermService 的错误。".to_string(),
            Severity::Warning,
            true,
        ));
    }
}

/// 读 `fDenyTSConnections`：策略值存在时优先，并标明来源。
pub struct RdpDenyState {
    pub deny: Option<u32>,
    pub by_policy: bool,
}

/// 读远程桌面是否被关闭。
pub fn read_rdp_deny_state() -> RdpDenyState {
    if let Some(policy) = native::reg_read_dword(TERMINAL_SERVER_POLICY_KEY, "fDenyTSConnections") {
        return RdpDenyState {
            deny: Some(policy),
            by_policy: true,
        };
    }
    RdpDenyState {
        deny: native::reg_read_dword(TERMINAL_SERVER_KEY, "fDenyTSConnections"),
        by_policy: false,
    }
}

fn describe_rdp_deny_value() -> String {
    let state = read_rdp_deny_state();
    match (state.deny, state.by_policy) {
        (Some(value), true) => format!("{value}（组策略）"),
        (Some(value), false) => value.to_string(),
        (None, _) => "未设置".to_string(),
    }
}

fn collect_rdp_host_issue(issues: &mut Vec<Issue>) {
    let state = read_rdp_deny_state();
    if state.deny != Some(1) {
        return;
    }

    let (summary, detail) = if state.by_policy {
        (
            "注册表 fDenyTSConnections = 1（组策略）。".to_string(),
            "注册表 fDenyTSConnections = 1，且来自组策略。本机 RDP 监听器不会启动，桌面分身可能无法建立会话。\r\n\r\n处理：该值由组策略下发，修改本机注册表会被覆盖。请在 gpedit.msc 的「计算机配置 - 管理模板 - Windows 组件 - 远程桌面服务 - 远程桌面会话主机 - 连接」中启用「允许用户通过使用远程桌面服务进行远程连接」，或联系域管理员。".to_string(),
        )
    } else {
        (
            "注册表 fDenyTSConnections = 1（本机设置）。".to_string(),
            "注册表 fDenyTSConnections = 1，本机 RDP 监听器不会启动，桌面分身可能无法建立会话。\r\n\r\n处理：诊断面板可以直接修复（改回 0 并重启远程桌面服务）。".to_string(),
        )
    };

    issues.push(Issue::new(
        ids::RDP_DISABLED,
        "远程桌面主机已关闭",
        summary,
        detail,
        Severity::Warning,
        !state.by_policy,
    ));
}

/// 读 `ServiceDll` 的值。
pub fn service_dll_path() -> Option<String> {
    native::reg_read_string(TERM_SERVICE_PARAMETERS_KEY, "ServiceDll")
}

/// `ServiceDll` 的读取结果（区分「不存在」「空值」「读不到」）。
pub struct ServiceDllEntry {
    pub exists: bool,
    pub unreadable: bool,
    pub value: Option<String>,
    pub kind: Option<u32>,
}

/// 读 `ServiceDll` 的值与类型。
pub fn service_dll_entry() -> ServiceDllEntry {
    let values = native::reg_enum_values(TERM_SERVICE_PARAMETERS_KEY);
    if values.is_empty() {
        // 键不存在时值列表也为空；用服务键本身是否可读来区分「不存在」与「读不到」。
        let service_key_readable = native::reg_read_dword(TERM_SERVICE_KEY, "Start").is_some()
            || native::reg_read_string(TERM_SERVICE_KEY, "ImagePath").is_some();
        return ServiceDllEntry {
            exists: false,
            unreadable: !service_key_readable,
            value: None,
            kind: None,
        };
    }

    match values
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("ServiceDll"))
    {
        Some((_, kind)) => ServiceDllEntry {
            exists: true,
            unreadable: false,
            value: service_dll_path(),
            kind: Some(*kind),
        },
        None => ServiceDllEntry {
            exists: false,
            unreadable: false,
            value: None,
            kind: None,
        },
    }
}

fn describe_service_dll_kind() -> String {
    let entry = service_dll_entry();
    match (entry.exists, entry.kind) {
        (false, _) => "值不存在".to_string(),
        (true, Some(native::REG_EXPAND_SZ)) => "REG_EXPAND_SZ".to_string(),
        (true, Some(native::REG_SZ)) => "REG_SZ".to_string(),
        (true, Some(native::REG_MULTI_SZ)) => "REG_MULTI_SZ".to_string(),
        (true, Some(other)) => format!("类型 {other}"),
        (true, None) => "读取失败".to_string(),
    }
}

/// `ServiceDll` 是否被第三方补丁接管。
///
/// 判据不是「文件名像 rdpwrap」，而是「展开环境变量后的绝对路径不等于原生 termsrv.dll」：
/// SuperRDP / EndpWrap 之类用的 DLL 名字各不相同，按名字匹配必然漏。
pub fn is_service_dll_hijacked(value: Option<&str>) -> bool {
    let Some(value) = value else {
        return false;
    };
    if value.trim().is_empty() {
        return false;
    }

    let expanded = expand_environment(value);
    let expected = termsrv_path();

    match normalize_path(&expanded) {
        Some(actual) => !actual.eq_ignore_ascii_case(&normalize_path_lossy(&expected)),
        // 路径畸形按可疑处理，不静默放行。
        None => true,
    }
}

/// 展开 `%VAR%` 形式的环境变量。
pub fn expand_environment(value: &str) -> String {
    let mut result = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(start) = rest.find('%') {
        result.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('%') {
            Some(end) => {
                let name = &after[..end];
                match std::env::var(name) {
                    Ok(value) => result.push_str(&value),
                    Err(_) => {
                        result.push('%');
                        result.push_str(name);
                        result.push('%');
                    }
                }
                rest = &after[end + 1..];
            }
            None => {
                result.push('%');
                rest = after;
            }
        }
    }
    result.push_str(rest);
    result
}

fn normalize_path(path: &str) -> Option<String> {
    let trimmed = path.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.replace('/', "\\").to_lowercase())
}

fn normalize_path_lossy(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\").to_lowercase()
}

fn file_name_of(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn collect_rdp_wrapper_issue(issues: &mut Vec<Issue>) {
    let dll = service_dll_path();
    if !is_service_dll_hijacked(dll.as_deref()) {
        return;
    }
    let value = dll.unwrap_or_default();
    issues.push(Issue::new(
        ids::RDP_WRAPPER,
        "远程桌面服务被第三方补丁接管",
        format!("ServiceDll 指向 {}，不是系统原版。", file_name_of(&value)),
        format!(
            "TermService 的 ServiceDll 当前是 {value}，不是系统的 termsrv.dll。这通常是 RDP Wrapper / SuperRDP 之类的多用户补丁留下的：它们替换了服务加载的模块，而桌面分身也依赖同一个服务，两者会互相干扰。\r\n\r\n处理：诊断面板可以还原原生模块并清理相关开机任务。注意还原后并发远程桌面（同一账户多会话）的能力会失效。"
        ),
        Severity::Warning,
        true,
    ));
}

fn collect_service_dll_type_issue(issues: &mut Vec<Issue>) {
    let entry = service_dll_entry();
    if entry.unreadable {
        return;
    }
    if entry.exists && is_service_dll_hijacked(entry.value.as_deref()) {
        return;
    }

    let empty_value = entry.exists
        && entry
            .value
            .as_deref()
            .map(|value| value.trim().is_empty())
            .unwrap_or(false);

    if entry.exists && !empty_value && entry.kind == Some(native::REG_EXPAND_SZ) {
        return;
    }

    let (summary, detail) = if !entry.exists {
        (
            "ServiceDll 值缺失。".to_string(),
            "TermService 的 Parameters 子键里没有 ServiceDll 值，服务不知道该加载哪个模块。".to_string(),
        )
    } else if empty_value {
        (
            "ServiceDll 的值是空字符串。".to_string(),
            "ServiceDll 的值是空字符串。类型虽然是 REG_EXPAND_SZ，但服务加载模块时拿到的是空路径，表现同样是「服务起不来」。".to_string(),
        )
    } else {
        (
            format!(
                "ServiceDll 的类型是 {}，应为 REG_EXPAND_SZ。",
                describe_service_dll_kind()
            ),
            format!(
                "ServiceDll 的值是 {}，但类型为 {}。写成 REG_SZ 时 %SystemRoot% 不会被展开，服务加载模块时会拿到字面量路径并失败，表现出来只是「服务起不来」，而 DLL 名字看起来完全正常。",
                entry.value.clone().unwrap_or_default(),
                describe_service_dll_kind()
            ),
        )
    };

    issues.push(Issue::new(
        ids::TERMSERVICE_DLL_TYPE,
        "ServiceDll 的值已损坏",
        summary,
        format!("{detail}\r\n\r\n处理：诊断面板可以写回原生路径与正确类型，然后重启服务。"),
        Severity::Warning,
        true,
    ));
}

/// 一个与系统默认不一致的服务键字段。
pub struct ServiceKeyDeviation {
    pub field: &'static str,
    pub current: String,
    pub expected: String,
}

/// 检查 TermService 服务键的三个关键字段。
///
/// `FailureActions` 刻意不动：默认值带着崩溃重启动作，删掉反而让服务崩了不自愈。
pub fn service_key_deviations() -> Vec<ServiceKeyDeviation> {
    let mut deviations = Vec::new();

    // 服务键整体不存在时交给「服务未运行」那条，这里不出结论。
    if native::reg_read_dword(TERM_SERVICE_KEY, "Start").is_none()
        && native::reg_read_string(TERM_SERVICE_KEY, "ImagePath").is_none()
    {
        return deviations;
    }

    let image_path = native::reg_read_string(TERM_SERVICE_KEY, "ImagePath");
    match image_path.as_deref() {
        None => deviations.push(ServiceKeyDeviation {
            field: "ImagePath",
            current: "（缺失）".to_string(),
            expected: EXPECTED_IMAGE_PATH.to_string(),
        }),
        Some(value) if value.trim().is_empty() => deviations.push(ServiceKeyDeviation {
            field: "ImagePath",
            current: "（缺失）".to_string(),
            expected: EXPECTED_IMAGE_PATH.to_string(),
        }),
        Some(value) if !looks_like_svchost_network_service(value) => {
            deviations.push(ServiceKeyDeviation {
                field: "ImagePath",
                current: value.to_string(),
                expected: EXPECTED_IMAGE_PATH.to_string(),
            })
        }
        _ => {}
    }

    let object_name = native::reg_read_string(TERM_SERVICE_KEY, "ObjectName");
    match object_name.as_deref() {
        None => deviations.push(ServiceKeyDeviation {
            field: "ObjectName",
            current: "（缺失）".to_string(),
            expected: EXPECTED_OBJECT_NAME.to_string(),
        }),
        Some(value) if value.trim().is_empty() => deviations.push(ServiceKeyDeviation {
            field: "ObjectName",
            current: "（缺失）".to_string(),
            expected: EXPECTED_OBJECT_NAME.to_string(),
        }),
        Some(value) if !is_network_service_account(value) => deviations.push(ServiceKeyDeviation {
            field: "ObjectName",
            current: value.to_string(),
            expected: EXPECTED_OBJECT_NAME.to_string(),
        }),
        _ => {}
    }

    let dependencies = native::reg_read_multi_sz(TERM_SERVICE_KEY, "DependOnService").unwrap_or_default();
    let expects_state_repository = windows_build() >= 22000;
    let expected_dependencies = if expects_state_repository {
        "RPCSS,StateRepository"
    } else {
        "RPCSS"
    };
    let has_rpcss = dependencies
        .iter()
        .any(|item| item.eq_ignore_ascii_case("RPCSS"));
    let has_state_repository = dependencies
        .iter()
        .any(|item| item.eq_ignore_ascii_case("StateRepository"));

    if dependencies.is_empty() {
        deviations.push(ServiceKeyDeviation {
            field: "DependOnService",
            current: "（缺失）".to_string(),
            expected: expected_dependencies.to_string(),
        });
    } else if !has_rpcss || (expects_state_repository && !has_state_repository) {
        deviations.push(ServiceKeyDeviation {
            field: "DependOnService",
            current: dependencies.join(","),
            expected: expected_dependencies.to_string(),
        });
    }

    deviations
}

fn describe_service_key_deviation_count(deviations: &[ServiceKeyDeviation]) -> String {
    if deviations.is_empty() {
        "无".to_string()
    } else {
        format!("{} 个字段异常", deviations.len())
    }
}

/// `ImagePath` 是否形如 `svchost.exe -k NetworkService`。
///
/// 不能只做子串匹配：`C:\Missing\svchost.exe -k NotNetworkService` 必须判异常。
pub fn looks_like_svchost_network_service(image_path: &str) -> bool {
    let expanded = expand_environment(image_path).trim().to_string();
    if expanded.is_empty() {
        return false;
    }

    let (executable, arguments) = match expanded.split_once(' ') {
        Some((head, tail)) => (head.trim().trim_matches('"'), tail.trim()),
        None => (expanded.trim().trim_matches('"'), ""),
    };

    let executable_path = Path::new(executable);
    let file_name = executable_path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    if !file_name.eq_ignore_ascii_case("svchost.exe") {
        return false;
    }
    if !executable_path.exists() {
        return false;
    }

    let tokens: Vec<&str> = arguments.split_whitespace().collect();
    for (index, token) in tokens.iter().enumerate() {
        if token.eq_ignore_ascii_case("-k") {
            if let Some(next) = tokens.get(index + 1) {
                if next.eq_ignore_ascii_case("NetworkService") {
                    return true;
                }
            }
        } else if token.eq_ignore_ascii_case("-kNetworkService") {
            return true;
        }
    }
    false
}

/// 运行账户是否就是 `NetworkService`。必须完整比较，子串会放过 `NotNetworkService`。
pub fn is_network_service_account(object_name: &str) -> bool {
    let trimmed = object_name.trim();
    trimmed.eq_ignore_ascii_case("NT AUTHORITY\\NetworkService")
        || trimmed.eq_ignore_ascii_case("NetworkService")
}

fn collect_service_key_issue(issues: &mut Vec<Issue>) {
    let deviations = service_key_deviations();
    if deviations.is_empty() {
        return;
    }

    let mut detail = String::from(
        "TermService 的服务键被整体覆盖后，服务可能连可执行映像都找不到。这类覆盖常见于用 .reg 文件批量还原的脚本。\r\n\r\n",
    );
    for deviation in &deviations {
        detail.push_str(&format!(
            "· {}：{}（应为 {}）\r\n",
            deviation.field, deviation.current, deviation.expected
        ));
    }
    detail.push_str("\r\n处理：诊断面板可以恢复默认值（依赖只追加，不会删掉本机已有的依赖）。");

    issues.push(Issue::new(
        ids::TERMSERVICE_KEY_BROKEN,
        "服务注册表项被整体覆盖",
        format!("{} 个字段与系统默认不一致。", deviations.len()),
        detail,
        Severity::Warning,
        true,
    ));
}

// ---------------------------------------------------------------------------
// 破解工具的开机自启项扫描
// ---------------------------------------------------------------------------

/// 命中项的类型。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PersistenceKind {
    /// 计划任务。
    Task,
    /// 注册表自启项。
    Run,
}

/// 一条命中项。
#[derive(Debug, Clone)]
pub struct PersistenceHit {
    pub kind: PersistenceKind,
    /// 计划任务路径，或 `HKLM\...\Run → 值名` 形式的展示串。
    pub target: String,
    /// 命中的原因（任务名 / 任务内容 / 命令行）。
    pub reason: String,
    /// 注册表自启项的根（`HKLM` / `HKCU` / `HKU`）。
    pub registry_root: String,
    pub registry_path: String,
    pub value_name: String,
}

/// 一次扫描的结果。
#[derive(Debug, Clone, Default)]
pub struct PersistenceScan {
    pub hits: Vec<PersistenceHit>,
    /// 计划任务目录是否有读不到的路径。
    pub task_scan_incomplete: bool,
    /// 计划任务目录是否整体读不到（通常是没有管理员权限）。
    pub task_scan_unreadable: bool,
}

struct PersistenceCache {
    scan: PersistenceScan,
    deep: bool,
    at: Option<Instant>,
    sticky_deep: bool,
}

fn persistence_cache() -> &'static Mutex<PersistenceCache> {
    static CACHE: OnceLock<Mutex<PersistenceCache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        Mutex::new(PersistenceCache {
            scan: PersistenceScan::default(),
            deep: false,
            at: None,
            sticky_deep: false,
        })
    })
}

fn termsrv_cache() -> &'static Mutex<Option<(VerifyState, Instant)>> {
    static CACHE: OnceLock<Mutex<Option<(VerifyState, Instant)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

/// 清掉扫描缓存。修复成功后调用；失败时不清，避免立刻重扫与后台 sfc 撞车。
pub fn invalidate_cache() {
    if let Ok(mut cache) = persistence_cache().lock() {
        cache.at = None;
    }
    if let Ok(mut cache) = termsrv_cache().lock() {
        *cache = None;
    }
}

/// 是否需要深扫（`termsrv.dll` 确认被篡改过）。
fn should_deep_scan() -> bool {
    let state = termsrv_state();
    if state.exists && state.verified && !state.intact {
        if let Ok(mut cache) = persistence_cache().lock() {
            cache.sticky_deep = true;
        }
    }
    persistence_cache()
        .lock()
        .map(|cache| cache.sticky_deep)
        .unwrap_or(false)
}

/// 扫描命中项。`force` 为真时忽略缓存。
pub fn tool_persistence_hits(force: bool) -> PersistenceScan {
    let deep = should_deep_scan();

    if !force {
        if let Ok(cache) = persistence_cache().lock() {
            let fresh = cache.at.map(|at| at.elapsed() < SCAN_CACHE_TTL).unwrap_or(false);
            // 浅扫结果不能回答深扫请求。
            if fresh && (!deep || cache.deep) {
                return cache.scan.clone();
            }
        }
    }

    let scan = scan_persistence(deep);

    if let Ok(mut cache) = persistence_cache().lock() {
        // 深扫干净且文件已确认还原时释放黏滞标志。
        if cache.sticky_deep && scan.hits.is_empty() {
            let state = termsrv_state();
            if state.exists && state.verified && state.intact {
                cache.sticky_deep = false;
            }
        }
        cache.scan = scan.clone();
        cache.deep = deep;
        cache.at = Some(Instant::now());
    }

    scan
}

fn contains_keyword(text: &str) -> bool {
    let lower = text.to_lowercase();
    TOOL_KEYWORDS
        .iter()
        .any(|keyword| lower.contains(&keyword.to_lowercase()))
}

fn scan_persistence(deep: bool) -> PersistenceScan {
    let mut scan = PersistenceScan::default();

    // 计划任务：显式逐目录遍历，任何一个目录读不到都只是标记不完整。
    let tasks_root = system_directory().join("Tasks");
    let mut stack = vec![tasks_root.clone()];
    let mut visited_any = false;

    while let Some(directory) = stack.pop() {
        let entries = match std::fs::read_dir(&directory) {
            Ok(entries) => {
                visited_any = true;
                entries
            }
            Err(_) => {
                scan.task_scan_incomplete = true;
                continue;
            }
        };

        for entry in entries.flatten() {
            let path = entry.path();
            let metadata = match entry.metadata() {
                Ok(metadata) => metadata,
                Err(_) => {
                    scan.task_scan_incomplete = true;
                    continue;
                }
            };

            if metadata.is_dir() {
                stack.push(path);
                continue;
            }

            let relative = path
                .strip_prefix(&tasks_root)
                .map(|rest| rest.to_string_lossy().replace('/', "\\"))
                .unwrap_or_default();
            let task_path = format!("\\{relative}");

            // 任务名本身命中就直接算。
            if contains_keyword(&relative) {
                scan.hits.push(PersistenceHit {
                    kind: PersistenceKind::Task,
                    target: task_path.clone(),
                    reason: "任务名包含破解工具特征".to_string(),
                    registry_root: String::new(),
                    registry_path: String::new(),
                    value_name: String::new(),
                });
                continue;
            }

            // 浅扫跳过系统自带的任务子树；深扫（文件确认被改过）才进去。
            if !deep && relative.to_lowercase().starts_with("microsoft\\") {
                continue;
            }

            match read_text_file(&path) {
                Ok(text) if contains_keyword(&text) => scan.hits.push(PersistenceHit {
                    kind: PersistenceKind::Task,
                    target: task_path,
                    reason: "任务内容指向破解工具".to_string(),
                    registry_root: String::new(),
                    registry_path: String::new(),
                    value_name: String::new(),
                }),
                Ok(_) => {}
                Err(_) => scan.task_scan_incomplete = true,
            }
        }
    }

    scan.task_scan_unreadable = !visited_any;

    // 注册表自启项。
    let run_locations: [(&str, usize, &str); 8] = [
        ("HKLM", 0x8000_0002, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run"),
        ("HKLM", 0x8000_0002, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\RunOnce"),
        ("HKLM", 0x8000_0002, "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run"),
        ("HKLM", 0x8000_0002, "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\RunOnce"),
        ("HKCU", native::HKEY_CURRENT_USER, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run"),
        ("HKCU", native::HKEY_CURRENT_USER, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\RunOnce"),
        ("HKLM", 0x8000_0002, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer\\Run"),
        ("HKCU", native::HKEY_CURRENT_USER, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer\\Run"),
    ];

    let mut locations: Vec<(String, usize, String)> = run_locations
        .iter()
        .map(|(label, root, path)| (label.to_string(), *root, path.to_string()))
        .collect();

    // 已加载的其他用户配置单元。
    for sid in native::reg_enum_sub_keys(native::HKEY_USERS, "") {
        if !sid.to_uppercase().starts_with("S-1-5-21-") {
            continue;
        }
        for suffix in [
            "Software\\Microsoft\\Windows\\CurrentVersion\\Run",
            "Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce",
        ] {
            locations.push((
                format!("HKU\\{sid}"),
                native::HKEY_USERS,
                format!("{sid}\\{suffix}"),
            ));
        }
    }

    for (label, root, path) in locations {
        for (name, data) in native::reg_enum_string_values_at(root, &path) {
            if data.trim().is_empty() {
                continue;
            }
            if contains_keyword(&name) || contains_keyword(&data) {
                let registry_root = if label.starts_with("HKU") {
                    "HKU".to_string()
                } else {
                    label.clone()
                };
                scan.hits.push(PersistenceHit {
                    kind: PersistenceKind::Run,
                    target: format!("{label}\\{path} → {name}"),
                    reason: data,
                    registry_root,
                    registry_path: path.clone(),
                    value_name: name,
                });
            }
        }
    }

    scan
}

/// 读文本文件，自动识别 UTF-16LE（计划任务 XML 常见）。
fn read_text_file(path: &Path) -> Result<String, std::io::Error> {
    let bytes = std::fs::read(path)?;
    if bytes.is_empty() {
        return Ok(String::new());
    }
    let is_utf16 = (bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE)
        || (bytes.len() >= 2 && bytes[0] == 0x3C && bytes[1] == 0x00);
    if is_utf16 {
        let start = if bytes[0] == 0xFF { 2 } else { 0 };
        let units: Vec<u16> = bytes[start..]
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        Ok(String::from_utf16_lossy(&units))
    } else {
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }
}

fn describe_tool_persistence_summary() -> String {
    let scan = tool_persistence_hits(false);
    if scan.task_scan_unreadable {
        return "计划任务未读取（需要管理员权限）".to_string();
    }
    if scan.task_scan_incomplete {
        return format!("命中项：{}；部分路径系统拒绝访问，扫描不完整", scan.hits.len());
    }
    format!("命中项：{}", scan.hits.len())
}

fn collect_tool_persistence_issue(issues: &mut Vec<Issue>) {
    let scan = tool_persistence_hits(false);
    if scan.hits.is_empty() {
        return;
    }

    let mut detail = String::from(
        "这些任务会在开机时把补丁写回系统。只还原 ServiceDll 而不清理它们，用户重启后问题会再次出现，看起来就像「修了没用」。\r\n\r\n",
    );
    for hit in &scan.hits {
        detail.push_str(&format!("· {} — {}\r\n", hit.target, hit.reason));
    }
    detail.push_str("\r\n处理：诊断面板可以导出备份后删除这些项。");

    let mut summary = format!("{} 个开机任务或自启项指向 RDP 破解工具。", scan.hits.len());
    if scan.task_scan_incomplete {
        summary.push_str("部分路径系统拒绝访问，扫描不完整。");
    }

    issues.push(Issue::new(
        ids::RDP_TOOL_PERSISTENCE,
        "存在破解工具的开机自启项",
        summary,
        detail,
        Severity::Notice,
        true,
    ));
}

// ---------------------------------------------------------------------------
// termsrv.dll 完整性（sfc /verifyfile）
// ---------------------------------------------------------------------------

/// `termsrv.dll` 的校验结论。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VerifyState {
    pub exists: bool,
    pub intact: bool,
    pub verified: bool,
}

/// 取缓存的校验结论；缓存过期时现验。
pub fn termsrv_state() -> VerifyState {
    if let Ok(cache) = termsrv_cache().lock() {
        if let Some((state, at)) = cache.as_ref() {
            let ttl = if state.verified {
                VERIFIED_CACHE_TTL
            } else {
                UNVERIFIED_CACHE_TTL
            };
            if at.elapsed() < ttl {
                return *state;
            }
        }
    }
    verify_termsrv_now()
}

/// 立即校验一次（不走缓存）。
pub fn verify_termsrv_now() -> VerifyState {
    let state = verify_termsrv_blocking();
    if let Ok(mut cache) = termsrv_cache().lock() {
        *cache = Some((state, Instant::now()));
    }
    state
}

fn verify_termsrv_blocking() -> VerifyState {
    let path = termsrv_path();
    if !path.exists() {
        return VerifyState {
            exists: false,
            intact: false,
            verified: false,
        };
    }

    // 非提权时 sfc 必然返回 1，当「被改过」会误报，所以直接标为「未验证」。
    if !is_elevated() {
        return VerifyState {
            exists: true,
            intact: false,
            verified: false,
        };
    }

    let exit_code = run_sfc_verify(&path);
    match exit_code {
        Some(0) => VerifyState {
            exists: true,
            intact: true,
            verified: true,
        },
        Some(1) => VerifyState {
            exists: true,
            intact: false,
            verified: true,
        },
        _ => VerifyState {
            exists: true,
            intact: false,
            verified: false,
        },
    }
}

/// 拼 `sfc /verifyfile=` 的参数。
///
/// 与上游一致用 `=` 连写的单参数形式（不是 `/verifyfile <path>` 两个参数）。
/// 路径恒在 `System32` 下、不含空格，因此不需要额外加引号。
fn sfc_verify_arg(path: &Path) -> String {
    format!("/verifyfile={}", path.display())
}

/// 跑 `sfc /verifyfile=<path>`。只看退出码，输出完全忽略（文案随系统语言变，不能作判据）。
fn run_sfc_verify(path: &Path) -> Option<i32> {
    let sfc = system_directory().join("sfc.exe");
    if !sfc.exists() {
        return None;
    }

    let mut child = Command::new(sfc)
        .arg(sfc_verify_arg(path))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .ok()?;

    let deadline = Instant::now() + SFC_VERIFY_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status.code().unwrap_or(-1)),
            Ok(None) => {
                if Instant::now() >= deadline {
                    // /verifyfile 是只读校验，超时可以直接结束进程。
                    let _ = child.kill();
                    let _ = child.wait();
                    return Some(-1);
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(_) => return None,
        }
    }
}

/// `CREATE_NO_WINDOW`：不弹控制台窗口。
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn describe_termsrv_state(state: &VerifyState) -> String {
    if !state.exists {
        return "文件不存在".to_string();
    }
    if !state.verified {
        return "暂时无法验证（需要管理员权限，或正在等待 sfc）".to_string();
    }
    if state.intact {
        "与系统组件库一致".to_string()
    } else {
        "与系统组件库不一致".to_string()
    }
}

/// 工具留下的 termsrv.dll 备份文件。
pub fn termsrv_backups() -> Vec<PathBuf> {
    let directory = system_directory();
    TERMSRV_BACKUP_NAMES
        .iter()
        .map(|name| directory.join(name))
        .filter(|path| path.exists())
        .collect()
}

fn collect_termsrv_issue(issues: &mut Vec<Issue>) {
    let state = termsrv_state();
    if state.exists && (!state.verified || state.intact) {
        return;
    }

    let backups = termsrv_backups();
    let backup_text = if backups.is_empty() {
        "未发现备份文件".to_string()
    } else {
        backups
            .iter()
            .map(|path| path.display().to_string())
            .collect::<Vec<_>>()
            .join("、")
    };

    let summary = if state.exists {
        "sfc 校验发现该文件被直接修改过。".to_string()
    } else {
        "termsrv.dll 不存在。".to_string()
    };

    issues.push(Issue::new(
        ids::TERMSRV_DLL_TAMPERED,
        "termsrv.dll 与系统组件库不一致",
        summary,
        format!(
            "少数改版不走「替换 ServiceDll」那条路，而是直接给 termsrv.dll 打二进制补丁。这种情况下 ServiceDll 指向原生 DLL 也没用，因为原生 DLL 本身已经被改过。\r\n\r\n疑似备份文件：{backup_text}\r\n\r\n判定方式：用 sfc 与该文件的系统组件库副本比对（termsrv.dll 只有目录签名，数字签名校验在这里不可靠）。\r\n处理：点「修复」即可——它先用工具留下的备份还原（还原后复核，不通过自动回滚），还原不出来时自己继续处理，不需要你干预。如果要手动修，以管理员身份运行 sfc /scannow（通常 5~15 分钟），完成后重新检测；提示需要重启的话，重启后再检测一次。"
        ),
        Severity::Warning,
        true,
    ));
}

/// 供诊断面板复制的环境信息文本。
pub fn build_report(issues: &[Issue]) -> String {
    let warnings: Vec<&Issue> = issues
        .iter()
        .filter(|issue| issue.severity == Severity::Warning)
        .collect();
    let notices: Vec<&Issue> = issues
        .iter()
        .filter(|issue| issue.severity == Severity::Notice)
        .collect();
    let normals: Vec<&Issue> = issues
        .iter()
        .filter(|issue| issue.severity == Severity::Normal)
        .collect();

    let mut text = String::from("桌面分身环境检查\n");
    text.push_str(&format!(
        "时间：{}\n",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S")
    ));
    text.push_str(&format!("管理员：{}\n\n", is_elevated()));

    for (title, items) in [
        ("需要处理", warnings),
        ("建议处理", notices),
        ("未触发", normals),
    ] {
        if items.is_empty() {
            continue;
        }
        text.push_str(&format!("【{title}】\n"));
        for issue in items {
            text.push_str(&format!("- {}：{}\n", issue.title, issue.summary));
        }
        text.push('\n');
    }

    text
}

/// 命中的关键词（供修复器判断备份目录）。
pub fn tool_keywords() -> &'static [&'static str] {
    &TOOL_KEYWORDS
}

/// 计划任务根目录。
pub fn tasks_root() -> PathBuf {
    system_directory().join("Tasks")
}

/// Windows 目录（备份路径用）。
pub fn windows_root() -> PathBuf {
    windows_directory()
}

/// 缓存的命中项计数（不触发扫描）。
pub fn cached_hit_count() -> usize {
    persistence_cache()
        .lock()
        .map(|cache| cache.scan.hits.len())
        .unwrap_or(0)
}

/// 把命中项按类型分组，便于修复器统计。
pub fn hits_by_kind(scan: &PersistenceScan) -> HashMap<&'static str, usize> {
    let mut result = HashMap::new();
    for hit in &scan.hits {
        let key = match hit.kind {
            PersistenceKind::Task => "task",
            PersistenceKind::Run => "run",
        };
        *result.entry(key).or_insert(0) += 1;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 路径比对必须忽略大小写与斜杠方向。
    #[test]
    fn hijack_detection_compares_absolute_paths() {
        let native_path = termsrv_path().display().to_string();
        assert!(!is_service_dll_hijacked(Some(&native_path)));
        assert!(!is_service_dll_hijacked(Some(&native_path.to_uppercase())));
        assert!(!is_service_dll_hijacked(Some("")));
        assert!(!is_service_dll_hijacked(None));
        assert!(is_service_dll_hijacked(Some("C:\\Windows\\System32\\rdpwrap.dll")));
    }

    /// `ImagePath` 校验必须看参数，不能只做子串匹配。
    #[test]
    fn image_path_requires_network_service_parameter() {
        assert!(!looks_like_svchost_network_service(
            "C:\\Missing\\svchost.exe -k NotNetworkService"
        ));
        assert!(!looks_like_svchost_network_service("C:\\Missing\\svchost.exe -k NetworkService"));
        assert!(!looks_like_svchost_network_service(""));
    }

    /// 运行账户必须完整比较。
    #[test]
    fn object_name_requires_exact_match() {
        assert!(is_network_service_account("NT AUTHORITY\\NetworkService"));
        assert!(is_network_service_account("networkservice"));
        assert!(!is_network_service_account("NT AUTHORITY\\NotNetworkService"));
    }

    /// 未触发的项必须带 `未触发 · ` 前缀。
    #[test]
    fn normal_issues_are_prefixed() {
        for issue in collect_all() {
            if issue.severity == Severity::Normal {
                assert!(issue.summary.starts_with("未触发 · "), "{}", issue.summary);
                assert!(!issue.can_auto_fix);
            }
        }
    }

    /// 全部检查项必须恰好 10 条且 ID 唯一。
    #[test]
    fn collect_all_has_ten_unique_items() {
        let all = collect_all();
        assert_eq!(all.len(), 10);
        let mut seen = std::collections::HashSet::new();
        for issue in &all {
            assert!(seen.insert(issue.id), "重复的检查项 {}", issue.id);
        }
    }

    /// 顺序必须与声明表一致：诊断面板按这个顺序渲染，界面上「未触发」分组的顺序也依赖它。
    #[test]
    fn collect_all_keeps_declared_order() {
        let ids: Vec<&str> = collect_all().iter().map(|issue| issue.id).collect();
        assert_eq!(
            ids,
            vec![
                ids::CHILD_SESSION_API_MISSING,
                ids::TERMSERVICE_DISABLED,
                ids::TERMSERVICE_STOPPED,
                ids::RDP_DISABLED,
                ids::HELLO_ONLY,
                ids::RDP_WRAPPER,
                ids::TERMSERVICE_DLL_TYPE,
                ids::TERMSERVICE_KEY_BROKEN,
                ids::RDP_TOOL_PERSISTENCE,
                ids::TERMSRV_DLL_TAMPERED,
            ]
        );
    }

    /// 汇总文本在没问题时是空串，有问题时每项一行。
    #[test]
    fn build_summary_lists_each_issue() {
        assert_eq!(build_summary(&[]), "");

        let issues = vec![Issue::new(
            ids::RDP_DISABLED,
            "远程桌面主机已关闭",
            "fDenyTSConnections = 1".to_string(),
            String::new(),
            Severity::Warning,
            true,
        )];
        let summary = build_summary(&issues);
        assert!(summary.contains("远程桌面主机已关闭"));
        assert!(summary.contains("fDenyTSConnections = 1"));
    }

    /// 复制用的环境信息只输出非空分区。
    #[test]
    fn build_report_omits_empty_sections() {
        let only_warning = vec![Issue::new(
            ids::TERMSERVICE_STOPPED,
            "远程桌面服务未运行",
            "TermService 处于停止状态".to_string(),
            String::new(),
            Severity::Warning,
            true,
        )];
        let report = build_report(&only_warning);
        assert!(report.contains("【需要处理】"));
        assert!(!report.contains("【建议处理】"));
        assert!(!report.contains("【未触发】"));
        assert!(report.contains("管理员："));
    }

    /// 每个可修复项都必须有非空的确认文案（界面直接拿它做确认框正文）。
    #[test]
    fn fix_hints_are_present_for_fixable_items() {
        for id in [
            ids::RDP_DISABLED,
            ids::RDP_WRAPPER,
            ids::TERMSERVICE_DISABLED,
            ids::TERMSERVICE_STOPPED,
            ids::TERMSERVICE_DLL_TYPE,
            ids::TERMSERVICE_KEY_BROKEN,
            ids::RDP_TOOL_PERSISTENCE,
            ids::TERMSRV_DLL_TAMPERED,
        ] {
            let hint = fix_hint(id);
            assert!(!hint.is_empty(), "{id} 缺少确认文案");
            assert_ne!(hint, "这会修改系统设置。", "{id} 落到了兜底文案");
        }
        // 不可修复项与未知 ID 用兜底文案。
        assert_eq!(fix_hint(ids::HELLO_ONLY), "这会修改系统设置。");
        assert_eq!(fix_hint("no-such-id"), "这会修改系统设置。");
    }

    /// 关键词表必须与 BGI 的 15 个一致，少一个就会漏掉一整类残留。
    #[test]
    fn tool_keywords_match_upstream() {
        assert_eq!(tool_keywords().len(), 15);
        assert!(tool_keywords().contains(&"autoupdate.bat"));
        assert!(tool_keywords().contains(&"rdpwrap.ini"));
        // 匹配必须忽略大小写：注册表里的值经常是 `AutoUpdate.bat`。
        assert!(contains_keyword("cmd.exe /C \"C:\\x\\AutoUpdate.bat\" -log"));
        assert!(contains_keyword("RDPWrap.ini"));
        assert!(!contains_keyword("C:\\Windows\\System32\\svchost.exe -k NetworkService"));
    }

    /// `sfc` 的校验参数必须是 `=` 连写的单参数形式（上游同此写法）。
    #[test]
    fn sfc_verify_arg_uses_equals_form() {
        let arg = sfc_verify_arg(Path::new(r"C:\Windows\System32\termsrv.dll"));
        assert_eq!(arg, r"/verifyfile=C:\Windows\System32\termsrv.dll");
        assert!(!arg.contains(' '), "单参数形式不应带空格：{arg}");
    }

    /// 环境变量展开要能处理未定义的变量。
    #[test]
    fn expand_environment_keeps_unknown_variables() {
        assert_eq!(expand_environment("%NO_SUCH_VAR%\\x"), "%NO_SUCH_VAR%\\x");
        assert!(expand_environment("%SystemRoot%\\System32").len() > 8);
    }
}
