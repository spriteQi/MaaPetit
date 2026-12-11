//! 桌面分身（Child Session）：把游戏跑进第二个 Windows 会话，主界面只做画面与遥控。
//!
//! 模块划分与 BGI 的 `Service/ChildSession/*` 一一对应，便于两边同步：
//!
//! | 本模块 | BGI |
//! | --- | --- |
//! | [`native`] | `ChildSessionNativeMethods.cs` |
//! | [`service_native`] | `ChildSessionServiceNativeMethods.cs` |
//! | [`rdp_host`] | `View/Controls/ChildSession/RdpActiveXHost.cs` |
//! | [`launcher`] | `ChildSessionProcessLauncher.cs` |
//! | [`credential`] | `ChildSessionCredentialStore.cs` |
//! | [`environment`] | `ChildSessionEnvironmentCheck.cs` |
//! | [`fixer`] | `ChildSessionEnvironmentFixer.cs` |
//! | [`ipc`] | `Service/Instance/*` + `Docs/design/multi-instance-ipc.md` |
//! | 本文件 | `ChildSessionService.cs`（状态机） |
//!
//! 状态机的行为对齐 BGI：连接超时 60 秒、首连最多 3 次指数退避重试、
//! 登录完成后自动把分身实例以管理员权限启动进子会话、保存的密码被拒时立即清除、
//! 改「系统组合键归属 / 音频重定向」后自动重连一次。

pub mod credential;
pub mod environment;
pub mod fixer;
pub mod ipc;
pub mod launcher;
pub mod native;
pub mod rdp_host;
pub mod service_native;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use rdp_host::{HostCommand, HostHandle, RdpSettings, Shortcut, ViewRect};

/// 建立连接与登录的总超时。
const CONNECTION_TIMEOUT: Duration = Duration::from_secs(60);
/// 首次连接的自动重试次数。
const INITIAL_RETRY_COUNT: u32 = 3;
/// 状态刷新周期（与 BGI 的 500ms 一致）。
const TICK_INTERVAL: Duration = Duration::from_millis(500);

/// 前端监听的状态事件名。
pub const STATE_EVENT: &str = "child-session://state";

/// 桌面分身的可选行为。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// 画面自适应窗口；关闭时按 1:1 显示。
    pub smart_sizing: bool,
    /// 窗口是否保持 16:9。
    pub keep_aspect_ratio: bool,
    /// 窗口是否置顶。
    pub topmost: bool,
    /// Alt+Tab、Windows 键等系统组合键是否发送到分身。
    pub send_system_shortcuts: bool,
    /// 分身声音是否关闭。
    pub audio_muted: bool,
    /// 观看模式：键鼠不进入分身，只显示画面。
    pub watch_mode: bool,
    /// 游戏鼠标模式：转发相对位移。
    pub game_mouse_mode: bool,
    /// 小窗模式（记忆窗口大小）。
    pub small_window_mode: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            smart_sizing: true,
            keep_aspect_ratio: true,
            topmost: false,
            send_system_shortcuts: true,
            audio_muted: false,
            watch_mode: false,
            game_mouse_mode: false,
            small_window_mode: false,
        }
    }
}

/// 传给前端的状态快照。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// RDP 连接状态：0 未连接、1 已连接、2 正在连接。
    pub connected_state: i32,
    /// 子会话 ID；没有子会话时为空。
    pub child_session_id: Option<u32>,
    /// 系统是否已启用 Child Session。
    pub enabled: bool,
    /// 系统是否提供 Child Session 接口（Windows 10 1803 起）。
    pub api_available: bool,
    /// 是否已保存登录密码。
    pub has_saved_credential: bool,
    /// 当前是否为根实例。
    pub is_root: bool,
    /// 本进程所在会话。
    pub current_session: u32,
    /// 分身实例（子会话里的那个 MaaPetit）是否在线。
    pub child_instance_alive: bool,
    /// 分身实例的进程号。
    pub child_instance_pid: Option<u32>,
    /// 状态描述，供界面直接显示。
    pub status_text: String,
    /// 最近一次连接失败的可读原因。
    pub last_failure: Option<String>,
    /// 连接失败是否由保存的密码被拒引起。
    pub credential_rejected: bool,
    /// 是否建议打开诊断面板。
    pub diagnostics_suggested: bool,
    /// 选项快照。
    pub options: Options,
}

/// 服务内部状态。
struct ServiceState {
    options: Options,
    /// 上次看到的登录完成事件计数。
    last_login_count: u64,
    /// 是否在登录完成后自动启动分身实例。
    pending_auto_launch: bool,
    /// 首次连接的剩余重试次数。
    retries_left: u32,
    /// 下一次重试的时间点。
    retry_at: Option<Instant>,
    /// 连接开始时间，用于超时判定。
    connect_started_at: Option<Instant>,
    /// 最近一次操作描述。
    last_message: Option<String>,
    /// 上次推给前端的状态，用于去重。
    last_emitted: Option<String>,
}

/// 桌面分身服务。全局单例，命令层直接取。
pub struct Service {
    app: AppHandle,
    host: Mutex<Option<HostHandle>>,
    state: Mutex<ServiceState>,
    ticking: AtomicBool,
    /// 分身实例侧的退出标志（根实例要求它退出时置位）。
    child_shutdown: Arc<AtomicBool>,
}

fn service_cell() -> &'static OnceLock<Service> {
    static CELL: OnceLock<Service> = OnceLock::new();
    &CELL
}

/// 初始化服务（应用启动时调用一次）。
pub fn init(app: AppHandle) {
    let service = Service {
        app: app.clone(),
        host: Mutex::new(None),
        state: Mutex::new(ServiceState {
            options: Options::default(),
            last_login_count: 0,
            pending_auto_launch: false,
            retries_left: 0,
            retry_at: None,
            connect_started_at: None,
            last_message: None,
            last_emitted: None,
        }),
        ticking: AtomicBool::new(false),
        child_shutdown: Arc::new(AtomicBool::new(false)),
    };

    if service_cell().set(service).is_err() {
        return;
    }

    // 根实例才起管道服务；分身实例自己会去连根。
    if is_root_instance() {
        ipc::start_root_server();
        if let Some(service) = service_cell().get() {
            service.start_ticker();
            service.start_mouse_flusher();
        }
    }
}

/// 当前进程是否是根实例（没有带 `--child-session`）。
pub fn is_root_instance() -> bool {
    !std::env::args().any(|arg| arg == launcher::CHILD_SESSION_ARG)
}

/// 取服务实例。
pub fn service() -> Option<&'static Service> {
    service_cell().get()
}

/// 分身实例侧的退出标志。
pub fn child_shutdown_flag() -> Option<Arc<AtomicBool>> {
    service_cell().get().map(|service| service.child_shutdown.clone())
}

impl Service {
    fn host_shared(&self) -> Option<Arc<Mutex<rdp_host::SharedHostState>>> {
        self.host
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|host| host.shared()))
    }

    /// 起状态刷新线程。
    fn start_ticker(&'static self) {        if self.ticking.swap(true, Ordering::SeqCst) {
            return;
        }
        std::thread::Builder::new()
            .name("maapetit-child-session-tick".into())
            .spawn(move || loop {
                std::thread::sleep(TICK_INTERVAL);
                self.tick();
            })
            .ok();
    }

    /// 起相对鼠标转发线程：把采集到的位移按 8ms 一批送给分身实例。
    ///
    /// 8ms 一批（约 125 Hz）与 BGI 的「最多等 5ms 或累计 64 个样本」同一量级：
    /// 逐条转发会在管道上堆出大量小消息，攒太久又会让视角发飘。
    fn start_mouse_flusher(&'static self) {
        std::thread::Builder::new()
            .name("maapetit-child-session-mouse".into())
            .spawn(move || loop {
                std::thread::sleep(Duration::from_millis(8));
                let Some(shared) = self.host_shared() else {
                    continue;
                };

                // 1) 把累积的相对位移送给分身实例。
                let (dx, dy, enabled) = match shared.lock() {
                    Ok(mut state) => {
                        let accum = state.mouse_accum;
                        if accum.0 != 0 || accum.1 != 0 {
                            state.mouse_accum = (0, 0);
                        }
                        (accum.0, accum.1, state.mouse_enabled)
                    }
                    Err(_) => continue,
                };
                if enabled && (dx != 0 || dy != 0) {
                    ipc::send_mouse_move(dx, dy);
                }

                // 2) 刷新本地光标约束（BGI 的 RefreshCaptureState，那边 5ms 一次）。
                refresh_cursor_capture(&shared);
            })
            .ok();
    }

    /// 每 500ms 刷新状态：处理登录完成、连接失败与重试。
    fn tick(&self) {        let Some(shared) = self.host_shared() else {
            return;
        };
        let (login_count, failure, connected) = {
            let Ok(state) = shared.lock() else {
                return;
            };
            (
                state.login_completed_count,
                state.last_failure.clone(),
                state.connected_state,
            )
        };

        let mut auto_launch = false;
        let mut timed_out = false;
        {
            let Ok(mut state) = self.state.lock() else {
                return;
            };

            // 登录完成：把分身实例启动进子会话（BGI 的自动启动行为）。
            if login_count != state.last_login_count {
                state.last_login_count = login_count;
                state.retries_left = 0;
                state.retry_at = None;
                state.connect_started_at = None;
                if state.pending_auto_launch {
                    state.pending_auto_launch = false;
                    auto_launch = true;
                }
            }

            // 连接失败：被拒的密码要立刻清除，再按退避重试。
            if let Some(failure) = failure.as_ref() {
                let was_connecting = state.connect_started_at.is_some();
                if was_connecting {
                    state.connect_started_at = None;
                }
                if failure.credential_rejected {
                    // 与 BGI 一致：首连与「改设置后重连」都会走到这里，密码被拒必须马上清除，
                    // 否则会拿旧密码反复错误登录（有锁账户风险）。
                    let _ = credential::delete();
                    state.retries_left = 0;
                    state.retry_at = None;
                    state.pending_auto_launch = false;
                    state.last_message = Some(format!(
                        "{}\n\n已保存的桌面分身登录密码未通过验证，已自动清除；请重新保存密码后再试。",
                        failure.message
                    ));
                } else if was_connecting && state.pending_auto_launch && state.retries_left > 0 {
                        state.retries_left -= 1;
                        let delay = Duration::from_secs(
                            1u64 << (INITIAL_RETRY_COUNT - state.retries_left - 1),
                        );
                        state.retry_at = Some(Instant::now() + delay);
                        state.last_message = Some(format!(
                            "桌面分身首次初始化尚未完成，{} 秒后自动重试",
                            delay.as_secs()
                        ));
                } else if was_connecting {
                    state.pending_auto_launch = false;
                    state.last_message = Some(failure.message.clone());
                }
            }

            // 连接超时。与 BGI 一致：只要仍在「连接/登录」过程中（connect_started_at 未清），
            // 到点即判超时。不能额外要求 connected == 0 —— 控件卡在「正在连接」时
            // connected_state 是 2，那条判据会让超时永远不触发。
            if let Some(started) = state.connect_started_at {
                if started.elapsed() > CONNECTION_TIMEOUT {
                    state.connect_started_at = None;
                    state.pending_auto_launch = false;
                    state.retries_left = 0;
                    state.last_message = Some(format!(
                        "桌面分身连接及登录初始化未能在 {} 秒内完成。",
                        CONNECTION_TIMEOUT.as_secs()
                    ));
                    timed_out = true;
                }
            }
        }

        if timed_out {
            self.disconnect_host();
        }

        // 到点了就重试首连（BGI 的指数退避重试）。
        let should_retry = self
            .state
            .lock()
            .map(|mut state| match state.retry_at {
                Some(at) if Instant::now() >= at => {
                    state.retry_at = None;
                    true
                }
                _ => false,
            })
            .unwrap_or(false);
        if should_retry {
            let _ = self.send_settings();
            // 重连后重新计时，否则 60 秒超时只对首次连接生效。
            if self.send_command(HostCommand::Connect).is_ok() {
                if let Ok(mut state) = self.state.lock() {
                    state.connect_started_at = Some(Instant::now());
                }
            }
        }

        if auto_launch {
            if let Some(session_id) = native::try_get_child_session_id() {
                match launcher::launch_self_in_session(session_id) {
                    Ok(()) => log::info!("child_session: 已在会话 {session_id} 启动分身实例"),
                    Err(error) => {
                        if let Ok(mut state) = self.state.lock() {
                            state.last_message = Some(format!("自动启动分身实例失败：{error}"));
                        }
                    }
                }
            }
        }

        self.emit_status_if_changed();
    }

    /// 把状态推给前端（有变化才推）。
    fn emit_status_if_changed(&self) {
        let status = self.status();
        let Ok(json) = serde_json::to_string(&status) else {
            return;
        };
        {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            if state.last_emitted.as_deref() == Some(json.as_str()) {
                return;
            }
            state.last_emitted = Some(json);
        }
        let _ = self.app.emit(STATE_EVENT, &status);
    }

    /// 组装状态快照。
    pub fn status(&self) -> Status {
        let connected_state = self
            .host_shared()
            .map(|shared| rdp_host::read_connected_state(&shared))
            .unwrap_or(0);
        let (failure, credential_rejected) = self
            .host_shared()
            .and_then(|shared| {
                shared
                    .lock()
                    .ok()
                    .and_then(|state| state.last_failure.clone())
            })
            .map(|failure| {
                let rejected = failure.credential_rejected;
                (Some(failure.message), rejected)
            })
            .unwrap_or((None, false));

        let options = self
            .state
            .lock()
            .map(|state| state.options.clone())
            .unwrap_or_default();
        let last_message = self
            .state
            .lock()
            .ok()
            .and_then(|state| state.last_message.clone());

        let child_instance = ipc::child_status();
        let enabled = native::is_child_sessions_enabled().unwrap_or(false);
        let api_available = environment::child_session_api_available();
        let child_session_id = native::try_get_child_session_id();

        let connection_text = match connected_state {
            0 => "未连接",
            1 => "已连接",
            2 => "正在连接",
            other => return self.build_status_with_text(format!("未知连接状态 {other}")),
        };
        let main_text = last_message.unwrap_or_else(|| connection_text.to_string());
        let status_text = format!(
            "{main_text} | RDP：{connection_text} | 桌面分身会话：{} | 功能已启用：{enabled}",
            child_session_id
                .map(|id| id.to_string())
                .unwrap_or_else(|| "无".to_string())
        );

        // 只要有过连接失败就建议看诊断：BGI 同样在失败后引导用户打开诊断面板，
        // 而「密码被拒」只是其中一种、需要额外提示「已自动清除密码」。
        let diagnostics_suggested = failure.is_some();

        Status {
            connected_state,
            child_session_id,
            enabled,
            api_available,
            has_saved_credential: credential::has_saved(),
            is_root: is_root_instance(),
            current_session: native::current_session_id(),
            child_instance_alive: child_instance
                .as_ref()
                .map(|status| status.is_alive())
                .unwrap_or(false),
            child_instance_pid: child_instance.as_ref().map(|status| status.pid),
            status_text,
            last_failure: failure,
            credential_rejected,
            diagnostics_suggested,
            options,
        }
    }

    fn build_status_with_text(&self, status_text: String) -> Status {
        Status {
            connected_state: 0,
            child_session_id: native::try_get_child_session_id(),
            enabled: native::is_child_sessions_enabled().unwrap_or(false),
            api_available: environment::child_session_api_available(),
            has_saved_credential: credential::has_saved(),
            is_root: is_root_instance(),
            current_session: native::current_session_id(),
            child_instance_alive: false,
            child_instance_pid: None,
            status_text,
            last_failure: None,
            credential_rejected: false,
            diagnostics_suggested: false,
            options: self
                .state
                .lock()
                .map(|state| state.options.clone())
                .unwrap_or_default(),
        }
    }

    /// 更新选项。
    pub fn set_options(&self, options: Options) -> Result<(), String> {
        let previous = self
            .state
            .lock()
            .map(|state| state.options.clone())
            .unwrap_or_default();

        if let Ok(mut state) = self.state.lock() {
            state.options = options.clone();
        }

        // 自适应缩放可以即时生效；系统组合键与音频必须重连才生效。
        // 这里的投递都是尽力而为：宿主还没创建时选项照样要存下来，等挂画面时再补施。
        if options.smart_sizing != previous.smart_sizing {
            self.try_send(HostCommand::SetSmartSizing(options.smart_sizing));
        }

        if options.watch_mode != previous.watch_mode {
            self.try_send(HostCommand::SetInputBlocked(options.watch_mode));
        }

        // 游戏鼠标模式：只切换采集开关，采集到的位移由转发线程按 8ms 一批送出。
        if options.game_mouse_mode != previous.game_mouse_mode {
            self.try_send(HostCommand::SetGameMouseMode(options.game_mouse_mode));
        }

        let needs_reconnect = options.send_system_shortcuts != previous.send_system_shortcuts
            || options.audio_muted != previous.audio_muted;
        if needs_reconnect {
            self.send_settings()?;
            let connected = self
                .host_shared()
                .map(|shared| rdp_host::read_connected_state(&shared))
                .unwrap_or(0);
            if connected != 0 || native::try_get_child_session_id().is_some() {
                // 交给宿主线程：断开、等控件真的回到未连接、再重连。
                // 在这里自己 sleep 后发 Connect 是不行的，控件可能还停在已连接状态。
                self.try_send(HostCommand::Reconnect);
            }
        }

        self.emit_status_if_changed();
        Ok(())
    }

    /// 把设置同步给宿主线程（下次连接生效）。
    fn send_settings(&self) -> Result<(), String> {
        let options = self
            .state
            .lock()
            .map(|state| state.options.clone())
            .unwrap_or_default();
        let settings = RdpSettings {
            desktop_width: rdp_host::DEFAULT_DESKTOP_WIDTH,
            desktop_height: rdp_host::DEFAULT_DESKTOP_HEIGHT,
            send_system_shortcuts: options.send_system_shortcuts,
            audio_muted: options.audio_muted,
            smart_sizing: options.smart_sizing,
            credential: credential::read().ok().flatten().map(|credential| {
                rdp_host::Credential {
                    user_name: credential.user_name,
                    password: credential.password,
                }
            }),
        };
        self.send_command(HostCommand::ApplySettings(Box::new(settings)))
    }

    fn send_command(&self, command: HostCommand) -> Result<(), String> {
        let guard = self.host.lock().map_err(|_| "RDP 宿主状态损坏".to_string())?;
        match guard.as_ref() {
            Some(host) => host.send(command),
            None => Err("桌面分身窗口尚未创建".to_string()),
        }
    }

    /// 尽力投递命令：宿主尚未创建时只记日志，不让选项切换失败。
    fn try_send(&self, command: HostCommand) {
        if let Err(error) = self.send_command(command) {
            log::debug!("child_session: 命令未送达（{error}）");
        }
    }

    fn disconnect_host(&self) {
        let _ = self.send_command(HostCommand::Disconnect);
    }

    /// 把原生画面挂到指定父窗口与矩形上（窗口创建/改尺寸时调用）。
    pub fn attach_view(&self, parent: isize, rect: ViewRect) -> Result<(), String> {
        {
            let mut guard = self.host.lock().map_err(|_| "RDP 宿主状态损坏".to_string())?;
            if guard.is_none() {
                *guard = Some(HostHandle::spawn()?);
            }
        }
        self.send_settings()?;
        self.send_command(HostCommand::Attach { parent, rect })?;

        // 宿主（重新）创建后，采集与输入屏蔽的期望状态要重新施加一次。
        let options = self
            .state
            .lock()
            .map(|state| state.options.clone())
            .unwrap_or_default();
        self.send_command(HostCommand::SetGameMouseMode(options.game_mouse_mode))?;
        self.send_command(HostCommand::SetInputBlocked(options.watch_mode))?;
        Ok(())
    }

    /// 调整画面矩形。
    pub fn set_view_rect(&self, rect: ViewRect) -> Result<(), String> {
        self.send_command(HostCommand::SetRect(rect))
    }

    /// 宿主（RDP 控件）是否已经创建。
    ///
    /// 前端挂载画面时若失败，这里会是 false；`start()` 需要控件才能发 Connect。
    pub fn has_host(&self) -> bool {
        self.host
            .lock()
            .map(|guard| guard.is_some())
            .unwrap_or(false)
    }

    /// 启动桌面分身：确保 Child Session 已启用，然后建立连接。
    pub fn start(&self) -> Result<(), String> {
        log::info!("child_session: 收到启动请求");
        if !environment::child_session_api_available() {
            return Err(
                "当前系统不支持 Child Session（需要 Windows 10 1803 或更新版本），桌面分身无法使用。"
                    .to_string(),
            );
        }

        if !native::is_child_sessions_enabled().unwrap_or(false) {
            native::enable_child_sessions()?;
        }

        let existing_session = native::try_get_child_session_id();
        {
            let mut state = self.state.lock().map_err(|_| "状态损坏".to_string())?;
            // 没有子会话时才自动启动分身实例；已有子会话说明里面已经有程序了。
            state.pending_auto_launch = existing_session.is_none();
            state.retries_left = if existing_session.is_none() {
                INITIAL_RETRY_COUNT
            } else {
                0
            };
            state.retry_at = None;
            state.connect_started_at = Some(Instant::now());
            state.last_message = Some("正在启动 MaaPetit 桌面分身".to_string());
        }

        let connected = self
            .host_shared()
            .map(|shared| rdp_host::read_connected_state(&shared))
            .unwrap_or(0);
        if connected == 0 {
            self.send_settings()?;
            self.send_command(HostCommand::Connect).map_err(|error| {
                log::warn!("child_session: 发送连接命令失败：{error}");
                format!("{error}；请重新打开桌面分身窗口后再试")
            })?;
            log::info!("child_session: 已发送 RDP 连接命令");
        }

        self.emit_status_if_changed();
        Ok(())
    }

    /// 断开 RDP 并注销子会话，然后隐藏窗口。
    pub fn logoff(&self) -> Result<(), String> {
        {
            let mut state = self.state.lock().map_err(|_| "状态损坏".to_string())?;
            state.pending_auto_launch = false;
            state.retries_left = 0;
            state.retry_at = None;
            state.connect_started_at = None;
            state.last_message = Some("正在断开 RDP 并注销 MaaPetit 桌面分身".to_string());
        }

        self.disconnect_host();

        let terminated = native::terminate_child_session(None, true)?;
        ipc::clear_child_status();

        if let Ok(mut state) = self.state.lock() {
            state.last_message = Some(match terminated {
                Some(session_id) => format!("桌面分身会话 {session_id} 已注销"),
                None => "当前没有桌面分身会话".to_string(),
            });
        }

        self.emit_status_if_changed();
        Ok(())
    }

    /// 退出流程里的收尾：断开 RDP 并**请求**注销子会话，但不等待完成。
    ///
    /// 应用退出路径上不能阻塞：`WTSLogoffSession(wait=true)` 要等子会话里的程序全部退出，
    /// 最长可达数十秒，会让「关闭应用」看起来卡死。这里只发请求就返回，失败也只记日志。
    /// 需要「关掉分身再继续」的场景走 [`Service::logoff`]（那条会等注销完成）。
    pub fn logoff_on_exit(&self) {
        self.disconnect_host();
        if let Err(error) = native::terminate_child_session(None, false) {
            log::debug!("child_session: 退出时注销子会话失败：{error}");
        }
        ipc::clear_child_status();
    }

    /// 在子会话里启动分身实例（手动触发）。
    pub fn launch_child_instance(&self) -> Result<(), String> {
        let session_id = native::try_get_child_session_id()
            .ok_or_else(|| "当前没有可用的桌面分身，请先启动桌面分身。".to_string())?;
        launcher::launch_self_in_session(session_id)
    }

    /// 在子会话里以管理员权限启动任意程序。
    pub fn launch_executable(&self, path: &str) -> Result<(), String> {
        let session_id = native::try_get_child_session_id()
            .ok_or_else(|| "当前没有可用的桌面分身，请先启动桌面分身。".to_string())?;
        launcher::launch_executable_in_session(session_id, std::path::Path::new(path))
    }

    /// 向子会话发送组合键。
    pub fn send_shortcut(&self, shortcut: Shortcut) -> Result<(), String> {
        self.send_command(HostCommand::SendShortcut(shortcut))
    }

    /// 保存登录密码。
    pub fn save_credential(&self, user_name: &str, password: &str) -> Result<(), String> {
        credential::save(&credential::Credential {
            user_name: user_name.to_string(),
            password: password.to_string(),
        })?;
        let _ = self.send_settings();
        if let Ok(mut state) = self.state.lock() {
            state.last_message = Some("已保存桌面分身登录密码，下次连接时自动登录".to_string());
        }
        self.emit_status_if_changed();
        Ok(())
    }

    /// 清除登录密码。
    pub fn clear_credential(&self) -> Result<(), String> {
        credential::delete()?;
        let _ = self.send_settings();
        if let Ok(mut state) = self.state.lock() {
            state.last_message = Some("已清除保存的桌面分身登录密码".to_string());
        }
        self.emit_status_if_changed();
        Ok(())
    }

    /// 当前用户默认的登录名（`机器名\用户名`）。
    pub fn default_user_name(&self) -> String {
        credential::current_user_name()
    }

    /// 销毁画面（窗口关闭时调用）。
    pub fn detach_view(&self) {
        let _ = self.send_command(HostCommand::Detach);
    }

    /// 是否还有活动的桌面分身（子会话存在，或分身实例在线）。
    ///
    /// 根实例退出前用它决定要不要先问用户：直接退出会把子会话里的程序一起关掉。
    pub fn has_active_avatar(&self) -> bool {
        if !is_root_instance() {
            return false;
        }
        native::try_get_child_session_id().is_some()
            || ipc::child_status()
                .map(|status| status.is_alive())
                .unwrap_or(false)
    }

    /// 环境检查（只读）。
    pub fn environment_check(&self) -> Vec<environment::Issue> {
        environment::collect_all()
    }

    /// 执行修复。
    pub fn environment_fix(&self, issue_id: &str) -> fixer::FixResult {
        let backup_root = super::commands::utils::get_app_data_dir()
            .map(|dir| dir.join("ChildSessionBackup"))
            .unwrap_or_else(|_| std::env::temp_dir().join("MaaPetit-ChildSessionBackup"));
        fixer::fix(issue_id, &backup_root)
    }
}

/// 与 BGI 的 `RefreshCaptureState` 同义：游戏鼠标模式下，只有当分身已连接、窗口在前台、
/// 且用户没有按住 Alt 时，才把本地光标约束在画面矩形内并隐藏。
///
/// 这一步是「拖动/转视角」能正常工作的关键：RDP 只转发绝对坐标，游戏要的是相对位移；
/// 光标被约束在画面里并隐藏后，本机移动才能持续产生相对位移而不会撞到屏幕边界。
fn refresh_cursor_capture(shared: &std::sync::Arc<std::sync::Mutex<rdp_host::SharedHostState>>) {
    const VK_MENU_KEY: i32 = 0x12;

    let (mouse_enabled, connected, rect, captured, parent) = match shared.lock() {
        Ok(state) => (
            state.mouse_enabled,
            state.connected_state,
            state.capture_rect,
            state.cursor_captured,
            state.parent_hwnd,
        ),
        Err(_) => return,
    };

    let foreground = native::foreground_window() as isize;
    let alt_pressed = native::is_key_down(VK_MENU_KEY);
    if alt_pressed {
        // 与 BGI 一致：按住 Alt 时先作废回执，松开后要等分身实例重新确认才隐藏光标。
        ipc::reset_mouse_ack();
    }
    let want = mouse_enabled
        && connected == 1
        && rect.is_some()
        && parent != 0
        && foreground == parent
        && !alt_pressed
        // 只有分身实例确认「原神在前台且注入成功」之后才隐藏光标，
        // 否则游戏没起来时光标会莫名其妙消失。
        && ipc::mouse_ack_ok();

    if want {
        if let Some((left, top, right, bottom)) = rect {
            if !captured && native::clip_cursor_to(left, top, right, bottom) {
                native::hide_cursor();
                if let Ok(mut state) = shared.lock() {
                    state.cursor_captured = true;
                }
            }
        }
        return;
    }

    if captured {
        ipc::reset_mouse_ack();
        native::release_clip_cursor();
        native::show_cursor();
        // 与 BGI 一致：解除限制时把光标送回画面中心，避免留在屏幕边缘。
        if let Some((left, top, right, bottom)) = rect {
            native::move_cursor_to((left + right) / 2, (top + bottom) / 2);
        }
        if let Ok(mut state) = shared.lock() {
            state.cursor_captured = false;
        }
    }
}