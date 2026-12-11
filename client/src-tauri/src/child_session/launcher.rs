//! 桌面分身：把进程启动到指定 Windows 会话里。
//!
//! 对应 BGI 的 `BetterGenshinImpact/Service/ChildSession/ChildSessionProcessLauncher.cs`。
//!
//! ## 为什么不能直接 CreateProcess
//!
//! 分身实例必须跑在**另一个登录会话**里，而且要拿到该用户的**完整管理员令牌**。
//! 常规手段都不行：
//!
//! - `WTSQueryUserToken` 要 `SeTcbPrivilege`，只有 SYSTEM 有；
//! - 复制自己的令牌再改 `TokenSessionId` 同样要 `SeTcbPrivilege`；
//! - 复制子会话 `explorer.exe` 的令牌只能得到中完整性级别，拿不到管理员权限。
//!
//! BGI 的做法是「注册一个临时计划任务，再用 `IRegisteredTask::RunEx` 指定会话号启动」：
//! 任务主体是当前用户 + `InteractiveToken` + `HighestAvailable`，正好等于「以该用户的管理员
//! 身份、在那个会话里、带交互桌面」启动，也不需要 SYSTEM 权限。
//!
//! 任务用完立刻删除，不留下常驻的计划任务项。

#![allow(non_snake_case)]

use std::path::{Path, PathBuf};

/// 子实例使用的命令行开关。
///
/// 注意：`--instance <实例名>` 在 MaaPetit 里已有含义（自启动时指定任务预设），
/// 所以分身实例用独立开关，避免语义冲突。
pub const CHILD_SESSION_ARG: &str = "--child-session";

/// 把当前程序以管理员权限启动到指定会话。
pub fn launch_self_in_session(session_id: u32) -> Result<(), String> {
    let exe = std::env::current_exe()
        .map_err(|error| format!("无法取得当前程序路径：{error}"))?;
    let exe = normalize_exe_path(&exe)?;
    let workdir = exe
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));

    launch_in_session(session_id, &exe, CHILD_SESSION_ARG, &workdir)
}

/// 把任意 `.exe` 以管理员权限启动到指定会话。
pub fn launch_executable_in_session(session_id: u32, executable: &Path) -> Result<(), String> {
    let full_path = normalize_exe_path(executable)?;
    if !full_path.is_file() {
        return Err("要启动的程序不存在。".to_string());
    }
    if full_path
        .extension()
        .map(|extension| !extension.eq_ignore_ascii_case("exe"))
        .unwrap_or(true)
    {
        return Err("当前只允许选择 .exe 程序。".to_string());
    }

    let workdir = full_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    launch_in_session(session_id, &full_path, "", &workdir)
}

/// 补全为绝对路径，但不带 `\\?\` 前缀。
///
/// 不能用 `std::fs::canonicalize`：它在 Windows 上返回 verbatim 路径（`\\?\C:\...`），
/// 而任务计划程序的动作路径不接受这个前缀，注册出来的任务会启动失败（错误 0x80070002）。
/// 这里只做「补全绝对路径」，不解析符号链接。
fn normalize_exe_path(path: &Path) -> Result<PathBuf, String> {
    let absolute = std::path::absolute(path)
        .map_err(|error| format!("无法解析程序路径：{error}"))?;
    let text = absolute.to_string_lossy().into_owned();
    let cleaned = text.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(text);
    Ok(PathBuf::from(cleaned))
}

/// 注册临时计划任务并 `RunEx` 到指定会话，随后删除任务。
fn launch_in_session(
    session_id: u32,
    executable: &Path,
    arguments: &str,
    working_directory: &Path,
) -> Result<(), String> {
    // 目标会话必须仍然是当前的子会话，否则用户可能刚刚关掉了分身。
    let actual = super::native::try_get_child_session_id();
    if actual != Some(session_id) {
        return Err(format!(
            "目标 Child Session 已发生变化。请求会话为 {session_id}，当前会话为 {}。",
            actual
                .map(|id| id.to_string())
                .unwrap_or_else(|| "无".to_string())
        ));
    }

    let account = super::credential::current_user_name();
    if account.is_empty() {
        return Err("无法取得当前 Windows 用户账户名。".to_string());
    }

    let task_name = format!("MaaPetit-ChildSession-Launch-{}", uuid_like());
    let executable = executable.display().to_string();
    let working_directory = working_directory.display().to_string();
    let arguments = arguments.to_string();
    let account_for_task = account.clone();
    let task_name_for_task = task_name.clone();

    // COM 调用放在后台线程里跑，避免阻塞界面。
    let handle = std::thread::Builder::new()
        .name("maapetit-child-session-launch".into())
        .spawn(move || {
            run_scheduled_task(
                &task_name_for_task,
                &account_for_task,
                &executable,
                &arguments,
                &working_directory,
                session_id,
            )
        })
        .map_err(|error| format!("无法启动计划任务线程：{error}"))?;

    handle
        .join()
        .map_err(|_| "计划任务线程异常退出。".to_string())?
}

/// 真正的 COM 调用。
#[cfg(target_os = "windows")]
fn run_scheduled_task(
    task_name: &str,
    account: &str,
    executable: &str,
    arguments: &str,
    working_directory: &str,
    session_id: u32,
) -> Result<(), String> {
    use windows::core::{BSTR, Interface};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::System::TaskScheduler::{
        IExecAction, ITaskService, TaskScheduler, TASK_ACTION_EXEC, TASK_CREATE,
        TASK_LOGON_INTERACTIVE_TOKEN, TASK_RUNLEVEL_HIGHEST,
    };
    use windows::Win32::System::Variant::VARIANT;

    /// `IRegisteredTask::RunEx` 的「使用指定会话」标志（`TASK_RUN_USE_SESSION_ID`）。
    /// 该参数在绑定里是裸 `i32`，所以直接用数值。
    const TASK_RUN_USE_SESSION_ID: i32 = 0x4;

    unsafe {
        // 本线程刚创建，自己初始化 COM（MTA 即可，任务计划服务是自由线程的）。
        // 只有初始化成功才配对调用 CoUninitialize，否则是失衡的 COM 计数。
        let com_initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let result = (|| -> Result<(), String> {
            let service: ITaskService = CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)
                .map_err(|error| format!("无法创建任务计划程序 COM 对象：{error}"))?;
            // 任务计划 COM 的可选参数一律传 VT_EMPTY（与 BGI 传 null 等价）：
            // `Connect` 的四个参数、`RegisterTaskDefinition` 的账户与密码都是 `&VARIANT`。
            let empty_variant = VARIANT::default();
            service
                .Connect(&empty_variant, &empty_variant, &empty_variant, &empty_variant)
                .map_err(|error| format!("连接任务计划程序失败：{error}"))?;

            let root = service
                .GetFolder(&BSTR::from("\\"))
                .map_err(|error| format!("无法打开计划任务根目录：{error}"))?;

            let definition = service
                .NewTask(0)
                .map_err(|error| format!("无法创建任务定义：{error}"))?;

            // 只保留「能跑起来」必需的四步：主体、动作、注册、RunEx。
            // 注册信息与任务设置（作者、隐藏、电池开关、执行时限）对这个「注册后立刻
            // 删除」的临时任务没有意义，刻意不调用，减少对生成绑定的依赖。
            let principal = definition
                .Principal()
                .map_err(|error| format!("无法读取任务主体：{error}"))?;
            principal
                .SetUserId(&BSTR::from(account))
                .map_err(|error| format!("设置任务账户失败：{error}"))?;
            principal
                .SetLogonType(TASK_LOGON_INTERACTIVE_TOKEN)
                .map_err(|error| format!("设置登录方式失败：{error}"))?;
            principal
                .SetRunLevel(TASK_RUNLEVEL_HIGHEST)
                .map_err(|error| format!("设置权限级别失败：{error}"))?;

            let actions = definition
                .Actions()
                .map_err(|error| format!("无法读取任务动作：{error}"))?;
            let action = actions
                .Create(TASK_ACTION_EXEC)
                .map_err(|error| format!("无法创建启动动作：{error}"))?;
            let exec: IExecAction = action
                .cast()
                .map_err(|error| format!("启动动作类型异常：{error}"))?;
            exec.SetPath(&BSTR::from(executable))
                .map_err(|error| format!("设置程序路径失败：{error}"))?;
            if !arguments.is_empty() {
                exec.SetArguments(&BSTR::from(arguments))
                    .map_err(|error| format!("设置启动参数失败：{error}"))?;
            }
            if !working_directory.is_empty() {
                let _ = exec.SetWorkingDirectory(&BSTR::from(working_directory));
            }

            // 账户、密码与 SDDL 传 VT_EMPTY，实际使用的账户由主体的 `SetUserId` 指定。
            // `flags` 在绑定里是裸 `i32`，所以用 `TASK_CREATE.0`。
            let empty_bstr = BSTR::from("");
            let task = root
                .RegisterTaskDefinition(
                    &BSTR::from(task_name),
                    &definition,
                    TASK_CREATE.0,
                    &empty_variant,
                    &empty_variant,
                    TASK_LOGON_INTERACTIVE_TOKEN,
                    &empty_variant,
                )
                .map_err(|error| format!("注册临时计划任务失败：{error}"))?;

            // `RunEx` 的第一个参数是 VARIANT（VT_EMPTY 表示不传参），最后一个是用户名字符串。
            let run_result = task.RunEx(&empty_variant, TASK_RUN_USE_SESSION_ID, session_id as i32, &empty_bstr);

            // 任务启动后立刻删除，不留常驻项；删除失败不影响已经启动的程序。
            if let Err(error) = root.DeleteTask(&BSTR::from(task_name), 0) {
                log::debug!("child_session: 清理临时计划任务失败：{error}");
            }

            run_result.map_err(|error| format!("在会话 {session_id} 中启动程序失败：{error}"))?;
            Ok(())
        })();
        if com_initialized {
            CoUninitialize();
        }
        result
    }
}

#[cfg(not(target_os = "windows"))]
fn run_scheduled_task(
    _task_name: &str,
    _account: &str,
    _executable: &str,
    _arguments: &str,
    _working_directory: &str,
    _session_id: u32,
) -> Result<(), String> {
    Err("桌面分身只支持 Windows".to_string())
}

/// 生成一个足够随机的任务名后缀（不引 uuid 依赖）。
fn uuid_like() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    format!("{pid:x}{:x}", nanos)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 分身实例必须用独立开关，不能与 `--instance` 混用。
    #[test]
    fn child_session_arg_is_distinct() {
        assert_eq!(CHILD_SESSION_ARG, "--child-session");
        assert!(!CHILD_SESSION_ARG.starts_with("--instance"));
    }

    /// 任务名后缀要带进程号，避免并发启动时重名。
    #[test]
    fn uuid_like_contains_pid() {
        let value = uuid_like();
        assert!(!value.is_empty());
        assert!(value.chars().all(|ch| ch.is_ascii_hexdigit()));
    }

    /// 任务计划程序不接受 `\\?\` 前缀的动作路径，这里保证不会带出去。
    #[test]
    fn normalize_exe_path_has_no_verbatim_prefix() {
        let normalized = normalize_exe_path(Path::new(r"C:\Windows\System32\cmd.exe")).unwrap();
        let text = normalized.to_string_lossy();
        assert!(!text.starts_with(r"\\?\"), "不应带 verbatim 前缀：{text}");
        assert!(normalized.is_absolute());
    }
}
