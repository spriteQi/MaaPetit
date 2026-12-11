//! 桌面分身的 Tauri 命令。
//!
//! 界面只需要三类调用：开窗口并挂画面、读状态与改选项、跑诊断修复。
//! 真正的状态机在 [`crate::child_session`]，这里只做参数转换与窗口管理。

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use crate::child_session::{
    self, environment, fixer, rdp_host, rdp_host::Shortcut, rdp_host::ViewRect, Status,
};

/// 桌面分身窗口的 label。
pub const WINDOW_LABEL: &str = "child-session";

/// 诊断窗口的 label。
pub const DIAGNOSTICS_WINDOW_LABEL: &str = "child-session-diagnostics";

/// 默认窗口尺寸（16:9）。
const DEFAULT_WIDTH: f64 = 1280.0;
const DEFAULT_HEIGHT: f64 = 752.0;

/// 一条检查结论的前端形态。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueDto {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub detail: String,
    /// `warning` / `notice` / `normal`
    pub severity: String,
    pub can_auto_fix: bool,
    /// 修复前的确认文案。
    pub fix_hint: String,
}

impl From<environment::Issue> for IssueDto {
    fn from(issue: environment::Issue) -> Self {
        let severity = match issue.severity {
            environment::Severity::Warning => "warning",
            environment::Severity::Notice => "notice",
            environment::Severity::Normal => "normal",
        };
        Self {
            fix_hint: fixer::fix_hint(issue.id).to_string(),
            id: issue.id.to_string(),
            title: issue.title,
            summary: issue.summary,
            detail: issue.detail,
            severity: severity.to_string(),
            can_auto_fix: issue.can_auto_fix,
        }
    }
}

/// 修复结果的前端形态。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FixResultDto {
    pub success: bool,
    pub message: String,
}

/// 打开（必要时创建）桌面分身窗口。
#[tauri::command]
pub async fn child_session_open(app: AppHandle) -> Result<Status, String> {
    ensure_window(&app)?;
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    Ok(current_status())
}

/// 隐藏窗口，保持 RDP 连接。
#[tauri::command]
pub async fn child_session_hide(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        let _ = window.hide();
    }
    Ok(())
}

/// 关闭窗口并销毁原生画面。
#[tauri::command]
pub async fn child_session_close_window(app: AppHandle) -> Result<(), String> {
    if let Some(service) = child_session::service() {
        service.detach_view();
    }
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        let _ = window.close();
    }
    Ok(())
}

/// 读当前状态。
#[tauri::command]
pub fn child_session_status() -> Status {
    current_status()
}

/// 启动并连接桌面分身。
#[tauri::command]
pub async fn child_session_start() -> Result<Status, String> {
    let service = require_service()?;
    service.start()?;
    Ok(service.status())
}

/// 断开并注销子会话。
///
/// 同步命令：`WTSLogoffSession` 带 `wait=true` 会一直等到注销完成（子会话里的程序
/// 全部退出），放到 async 命令里会占住 tokio 工作线程。
#[tauri::command]
pub fn child_session_logoff() -> Result<Status, String> {
    let service = require_service()?;
    service.logoff()?;
    Ok(service.status())
}

/// 在子会话里启动分身实例。
#[tauri::command]
pub async fn child_session_launch_instance() -> Result<(), String> {
    require_service()?.launch_child_instance()
}

/// 在子会话里以管理员权限启动指定程序。
#[tauri::command]
pub async fn child_session_launch_executable(path: String) -> Result<(), String> {
    require_service()?.launch_executable(&path)
}

/// 更新选项。
#[tauri::command]
pub async fn child_session_set_options(options: child_session::Options) -> Result<Status, String> {
    let service = require_service()?;
    service.set_options(options)?;
    Ok(service.status())
}

/// 把画面挂到窗口客户区的指定矩形上（物理像素）。
#[tauri::command]
pub async fn child_session_attach_view(
    app: AppHandle,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(), String> {
    let service = require_service()?;
    let window = app
        .get_webview_window(WINDOW_LABEL)
        .ok_or_else(|| "桌面分身窗口不存在".to_string())?;
    let hwnd = window.hwnd().map_err(|error| format!("无法取得窗口句柄：{error}"))?;
    service.attach_view(
        hwnd.0 as isize,
        ViewRect {
            x,
            y,
            width,
            height,
        },
    )
}

/// 调整画面矩形（窗口尺寸变化时调用）。
#[tauri::command]
pub fn child_session_set_view_rect(
    app: AppHandle,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(), String> {
    let service = require_service()?;
    let rect = ViewRect {
        x,
        y,
        width,
        height,
    };
    // 宿主还没创建（首次挂载失败、窗口重建等）时在这里补一次挂载：
    // 否则「启动并连接」会因为拿不到控件而直接失败。
    if !service.has_host() {
        let window = app
            .get_webview_window(WINDOW_LABEL)
            .ok_or_else(|| "桌面分身窗口不存在".to_string())?;
        let hwnd = window
            .hwnd()
            .map_err(|error| format!("无法取得窗口句柄：{error}"))?;
        return service.attach_view(hwnd.0 as isize, rect);
    }
    service.set_view_rect(rect)
}

/// 发送 Win+D / Win+Tab。
#[tauri::command]
pub fn child_session_send_shortcut(kind: String) -> Result<(), String> {
    let shortcut = match kind.as_str() {
        "show-desktop" => Shortcut::ShowDesktop,
        "task-view" => Shortcut::TaskView,
        other => return Err(format!("未知的组合键：{other}")),
    };
    require_service()?.send_shortcut(shortcut)
}

/// 保存登录密码。
#[tauri::command]
pub fn child_session_credential_save(user_name: String, password: String) -> Result<(), String> {
    require_service()?.save_credential(&user_name, &password)
}

/// 清除登录密码。
#[tauri::command]
pub fn child_session_credential_clear() -> Result<(), String> {
    require_service()?.clear_credential()
}

/// 默认登录名（`机器名\用户名`）。
#[tauri::command]
pub fn child_session_default_user() -> String {
    child_session::service()
        .map(|service| service.default_user_name())
        .unwrap_or_default()
}

/// 跑一次环境检查（只读）。
///
/// 刻意写成同步命令：里面要跑 `sfc /verifyfile`（最多 3 分钟）与计划任务全盘扫描，
/// 放到 async 命令里会长时间占住 tokio 工作线程。Tauri 的同步命令跑在阻塞线程池上。
#[tauri::command]
pub fn child_session_environment_check() -> Result<Vec<IssueDto>, String> {
    let service = require_service()?;
    Ok(service
        .environment_check()
        .into_iter()
        .map(IssueDto::from)
        .collect())
}

/// 执行一项修复。
///
/// 同样是同步命令：修复里包含重启服务、`sfc /scanfile`、文件拷贝，都是阻塞操作。
#[tauri::command]
pub fn child_session_environment_fix(issue_id: String) -> Result<FixResultDto, String> {
    let service = require_service()?;
    let result = service.environment_fix(&issue_id);
    Ok(FixResultDto {
        success: result.success,
        message: result.message,
    })
}

/// 生成「复制环境信息」用的文本（含时间与是否管理员，与 BGI 的格式一致）。
#[tauri::command]
pub fn child_session_environment_report() -> Result<String, String> {
    let service = require_service()?;
    let issues = service.environment_check();
    Ok(crate::child_session::environment::build_report(&issues))
}

/// 打开诊断窗口。
#[tauri::command]
pub async fn child_session_open_diagnostics(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(DIAGNOSTICS_WINDOW_LABEL) {
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }

    let builder = WebviewWindowBuilder::new(
        &app,
        DIAGNOSTICS_WINDOW_LABEL,
        WebviewUrl::App("index.html?window=child-session-diagnostics".into()),
    )
    .title("诊断与修复")
    .inner_size(760.0, 640.0)
    .min_inner_size(620.0, 460.0)
    .resizable(true);

    #[cfg(target_os = "windows")]
    let builder = {
        let mut builder = builder;
        if let Ok(data_dir) = crate::commands::utils::get_app_data_dir() {
            builder = builder.data_directory(data_dir.join("cache").join("webview_data"));
        }
        builder
    };

    builder
        .build()
        .map_err(|error| format!("打开诊断窗口失败：{error}"))?;
    Ok(())
}

/// 退出前的守卫：还有活动的桌面分身时先问用户。
///
/// 返回 `true` 表示已经弹了确认框，调用方应当先阻止关闭窗口，等用户在框里选完
/// （选「确定」时这里会注销子会话再退出）。
pub fn confirm_exit_if_avatar_running(app: &AppHandle) -> bool {
    let Some(service) = child_session::service() else {
        return false;
    };
    if !service.has_active_avatar() {
        return false;
    }

    let (title, message) = exit_guard_text(app);
    let app_handle = app.clone();
    app.dialog()
        .message(message)
        .title(title)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |confirmed| {
            if !confirmed {
                return;
            }
            // 先注销子会话，再退出：否则子会话里的程序会留在后台。
            if let Some(service) = child_session::service() {
                let _ = service.logoff();
            }
            app_handle.exit(0);
        });
    true
}

/// 按界面语言取退出确认文案。Rust 侧拿不到前端 i18n 实例，只读设置里的语言值。
fn exit_guard_text(app: &AppHandle) -> (&'static str, &'static str) {
    let language = app
        .try_state::<std::sync::Arc<crate::commands::AppConfigState>>()
        .and_then(|state| {
            state.config.lock().ok().and_then(|config| {
                config
                    .get("settings")
                    .and_then(|settings| settings.get("language"))
                    .and_then(|value| value.as_str())
                    .map(|value| value.to_string())
            })
        })
        .unwrap_or_else(|| "zh-CN".to_string());

    match language.as_str() {
        "en-US" => (
            "Desktop avatar is running",
            "A desktop avatar session is still active. Quitting will log it off and close the programs inside it. Continue?",
        ),
        "zh-TW" => (
            "桌面分身仍在執行",
            "目前還有使用中的桌面分身。結束程式會登出該工作階段，並關閉裡面的程式。要繼續嗎？",
        ),
        "ja-JP" => (
            "デスクトップアバターが実行中です",
            "使用中のデスクトップアバターがあります。終了するとそのセッションをログオフし、中のプログラムも閉じます。続行しますか？",
        ),
        "ko-KR" => (
            "데스크톱 아바타가 실행 중입니다",
            "사용 중인 데스크톱 아바타가 있습니다. 종료하면 해당 세션을 로그오프하고 그 안의 프로그램도 닫힙니다. 계속할까요?",
        ),
        _ => (
            "桌面分身仍在运行",
            "当前还有使用中的桌面分身。退出会注销该会话，并关闭其中的程序。是否继续？",
        ),
    }
}

/// 当前状态的兜底读法（服务未初始化时返回一个可渲染的空状态）。
fn current_status() -> Status {
    match child_session::service() {
        Some(service) => service.status(),
        None => Status {
            connected_state: 0,
            child_session_id: None,
            enabled: false,
            api_available: false,
            has_saved_credential: false,
            is_root: child_session::is_root_instance(),
            current_session: 0,
            child_instance_alive: false,
            child_instance_pid: None,
            status_text: "桌面分身服务尚未初始化".to_string(),
            last_failure: None,
            credential_rejected: false,
            diagnostics_suggested: false,
            options: child_session::Options::default(),
        },
    }
}

fn require_service() -> Result<&'static child_session::Service, String> {
    child_session::service().ok_or_else(|| "桌面分身服务尚未初始化".to_string())
}

/// 创建桌面分身窗口（已存在则跳过）。
fn ensure_window(app: &AppHandle) -> Result<(), String> {
    if app.get_webview_window(WINDOW_LABEL).is_some() {
        return Ok(());
    }

    let builder = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL,
        WebviewUrl::App("index.html?window=child-session".into()),
    )
    .title("MaaPetit 桌面分身")
    .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
    .min_inner_size(415.0, 90.0)
    .decorations(false)
    .resizable(true)
    .visible(false);

    #[cfg(target_os = "windows")]
    let builder = {
        let mut builder = builder;
        if let Ok(data_dir) = crate::commands::utils::get_app_data_dir() {
            builder = builder.data_directory(data_dir.join("cache").join("webview_data"));
        }
        builder
    };

    builder
        .build()
        .map_err(|error| format!("创建桌面分身窗口失败：{error}"))?;
    Ok(())
}

/// 供启动流程使用：进入分身实例模式。
///
/// 分身实例不创建主窗口，只跑游戏与自动化，因此调用方需要在建窗之前判断。
pub fn is_child_instance_mode() -> bool {
    std::env::args().any(|arg| arg == crate::child_session::launcher::CHILD_SESSION_ARG)
}

/// 桌面分身的默认桌面分辨率（供前端展示）。
pub fn default_desktop_size() -> (i32, i32) {
    (
        rdp_host::DEFAULT_DESKTOP_WIDTH,
        rdp_host::DEFAULT_DESKTOP_HEIGHT,
    )
}
