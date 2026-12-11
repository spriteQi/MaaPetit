//! 桌面分身：根实例与分身实例之间的命名管道通道。
//!
//! 对应 BGI 的 `Service/Instance/*`（`Docs/design/multi-instance-ipc.md`）。
//!
//! ## 为什么需要它
//!
//! 分身实例跑在另一个 Windows 会话里，主界面看不见它的窗口，也拿不到它的进程状态。
//! 根实例需要知道：分身实例在不在、它在哪个会话、能不能让它正常退出。BGI 用一条
//! 固定的命名管道把这件事做成「客户端主动连根」，好处是根实例重启后客户端会自动重连，
//! 不需要保存进程树。
//!
//! ## 本项目的简化
//!
//! 只保留桌面分身必需的四种消息，用行分隔 JSON 而不是 BGI 的二进制分帧：
//!
//! | 方向 | `op` | 说明 |
//! | --- | --- | --- |
//! | 分身 → 根 | `hello` | 注册：进程号、会话号、版本 |
//! | 分身 → 根 | `status` | 心跳：当前是否在跑任务 |
//! | 根 → 分身 | `ping` | 探活 |
//! | 根 → 分身 | `shutdown` | 请求分身正常退出 |
//!
//! 管道名带当前用户的 SID，避免同机多用户互相注册；ACL 沿用创建进程的默认
//! 安全描述符（同一用户可访问），因此不要把它当成跨用户的通信手段。

#![allow(non_snake_case)]

use std::ffi::c_void;
use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::io::{FromRawHandle, RawHandle};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// 管道名前缀。
const PIPE_PREFIX: &str = "MaaPetit.child-session";

/// 根实例最长等待间隔（分身连不上时按这个周期重试）。
const RECONNECT_INTERVAL: Duration = Duration::from_secs(1);

extern "system" {
    fn CreateNamedPipeW(
        name: *const u16,
        open_mode: u32,
        pipe_mode: u32,
        max_instances: u32,
        out_buffer_size: u32,
        in_buffer_size: u32,
        default_timeout: u32,
        security_attributes: *mut c_void,
    ) -> *mut c_void;
    fn ConnectNamedPipe(pipe: *mut c_void, overlapped: *mut c_void) -> i32;
    fn DisconnectNamedPipe(pipe: *mut c_void) -> i32;
    fn CloseHandle(handle: *mut c_void) -> i32;
    fn GetCurrentProcessId() -> u32;
    fn OpenProcessToken(process: *mut c_void, access: u32, token: *mut *mut c_void) -> i32;
    fn GetTokenInformation(
        token: *mut c_void,
        class: u32,
        information: *mut c_void,
        length: u32,
        returned: *mut u32,
    ) -> i32;
    fn GetCurrentProcess() -> *mut c_void;
    fn ConvertSidToStringSidW(sid: *mut c_void, string_sid: *mut *mut u16) -> i32;
    fn LocalFree(memory: *mut c_void) -> *mut c_void;
    fn GetLastError() -> u32;
}

/// `ConnectNamedPipe` 的「客户端已连上」错误码，属于成功语义。
const ERROR_PIPE_CONNECTED: u32 = 535;

const PIPE_ACCESS_DUPLEX: u32 = 0x0000_0003;
/// `PIPE_REJECT_REMOTE_CLIENTS`：只接受本机客户端。
///
/// 管道名里已经带了当前用户 SID，但名字本身不构成权限；不加这一位的话，
/// 同一台机器上别的用户、甚至远程连接都可能连进来冒充分身实例。
const PIPE_REJECT_REMOTE_CLIENTS: u32 = 0x0000_0008;
const PIPE_TYPE_BYTE: u32 = 0x0000_0000;
const PIPE_READMODE_BYTE: u32 = 0x0000_0000;
const PIPE_WAIT: u32 = 0x0000_0000;
const PIPE_UNLIMITED_INSTANCES: u32 = 255;
const TOKEN_QUERY: u32 = 0x0008;
const TOKEN_USER_CLASS: u32 = 1;

/// 一条消息。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Message {
    /// 分身实例注册。
    Hello {
        pid: u32,
        session: u32,
        version: String,
    },
    /// 分身实例心跳。
    Status { running: bool, task: Option<String> },
    /// 根实例探活。
    Ping,
    /// 根实例请求分身退出。
    Shutdown,
    /// 根实例转发过来的相对鼠标位移（游戏鼠标模式）。`seq` 用于回执对应。
    MouseMove { seq: u64, dx: i32, dy: i32 },
    /// 分身实例对某一批位移的处理回执。
    ///
    /// 与 BGI 一致：根实例只有在收到「已处理」回执后才隐藏并约束本地光标，
    /// 否则原神不在前台时也会把光标藏起来。
    MouseAck { seq: u64, handled: bool },
}

/// 分身实例的在线状态。
#[derive(Debug, Clone, Default)]
pub struct ChildInstanceStatus {
    pub pid: u32,
    pub session_id: u32,
    pub version: String,
    pub running_task: bool,
    pub current_task: Option<String>,
    pub connected: bool,
    pub last_seen: Option<Instant>,
}

impl ChildInstanceStatus {
    /// 最近一次心跳是否还在合理范围内。
    pub fn is_alive(&self) -> bool {
        self.connected
            && self
                .last_seen
                .map(|at| at.elapsed() < Duration::from_secs(15))
                .unwrap_or(false)
    }
}

struct ChannelState {
    status: Option<ChildInstanceStatus>,
    /// 与分身实例的连接写端，用于下发 `shutdown`。
    writer: Option<File>,
}

fn channel_state() -> &'static Mutex<ChannelState> {
    static STATE: OnceLock<Mutex<ChannelState>> = OnceLock::new();
    STATE.get_or_init(|| {
        Mutex::new(ChannelState {
            status: None,
            writer: None,
        })
    })
}

/// 当前用户 SID 的字符串形式，用于隔离不同用户的管道。
fn current_user_sid() -> String {
    unsafe {
        let mut token: *mut c_void = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return "unknown".to_string();
        }

        let mut needed: u32 = 0;
        GetTokenInformation(
            token,
            TOKEN_USER_CLASS,
            std::ptr::null_mut(),
            0,
            &mut needed,
        );
        if needed == 0 {
            CloseHandle(token);
            return "unknown".to_string();
        }

        let mut buffer = vec![0u8; needed as usize];
        let ok = GetTokenInformation(
            token,
            TOKEN_USER_CLASS,
            buffer.as_mut_ptr() as *mut c_void,
            needed,
            &mut needed,
        );
        CloseHandle(token);
        if ok == 0 {
            return "unknown".to_string();
        }

        // TOKEN_USER 的第一个字段就是 SID 指针。
        let sid = *(buffer.as_ptr() as *const *mut c_void);
        let mut string_sid: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(sid, &mut string_sid) == 0 || string_sid.is_null() {
            return "unknown".to_string();
        }

        let mut len = 0usize;
        while *string_sid.add(len) != 0 {
            len += 1;
        }
        let text = String::from_utf16_lossy(std::slice::from_raw_parts(string_sid, len));
        LocalFree(string_sid as *mut c_void);
        text
    }
}

/// 根实例持有的管道名。
pub fn pipe_name() -> String {
    format!("{PIPE_PREFIX}.user-{}.root", current_user_sid())
}

/// 读取分身实例状态（不会触发连接）。
pub fn child_status() -> Option<ChildInstanceStatus> {
    channel_state().lock().ok()?.status.clone()
}

/// 清掉分身实例记录（例如刚注销了子会话）。
pub fn clear_child_status() {
    if let Ok(mut state) = channel_state().lock() {
        state.status = None;
        state.writer = None;
    }
}

/// 请求分身实例正常退出。
pub fn request_child_shutdown() -> Result<(), String> {
    let mut state = channel_state()
        .lock()
        .map_err(|_| "分身实例通道状态损坏".to_string())?;
    let Some(writer) = state.writer.as_mut() else {
        return Err("当前没有在线的分身实例".to_string());
    };
    write_message(writer, &Message::Shutdown)
}

/// 待发送的鼠标回执（分身实例的读线程写入，心跳循环取出并发送）。
///
/// 单独一个槽位而不是让读线程直接写管道：管道写入不能被两个线程交错，
/// 而读线程与心跳线程是并发的。
static PENDING_MOUSE_ACK: Mutex<Option<(u64, bool)>> = Mutex::new(None);

/// 相对鼠标批次的序号，用于与分身实例的回执对应。
static MOUSE_SEQ: AtomicU64 = AtomicU64::new(0);

/// 最近一次回执的结论（根实例据此决定是否隐藏本地光标）。
static MOUSE_ACK_OK: AtomicBool = AtomicBool::new(false);

/// 读取「分身实例已确认处理」的状态。
pub fn mouse_ack_ok() -> bool {
    MOUSE_ACK_OK.load(Ordering::Acquire)
}

/// 重置回执状态（按住 Alt、关闭模式、断开连接时调用）。
pub fn reset_mouse_ack() {
    MOUSE_ACK_OK.store(false, Ordering::Release);
}

/// 把相对鼠标位移转发给分身实例。
///
/// 没有分身实例在线时直接丢弃：游戏鼠标模式只是「让视角跟手」，丢几帧比报错好。
pub fn send_mouse_move(dx: i32, dy: i32) {
    if dx == 0 && dy == 0 {
        return;
    }
    let Ok(mut state) = channel_state().lock() else {
        return;
    };
    let Some(writer) = state.writer.as_mut() else {
        return;
    };
    let seq = MOUSE_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    if let Err(error) = write_message(writer, &Message::MouseMove { seq, dx, dy }) {
        log::debug!("child_session: 转发鼠标位移失败：{error}");
    }
}

/// 起根实例的管道服务线程（幂等）。
pub fn start_root_server() {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }

    std::thread::Builder::new()
        .name("maapetit-child-session-pipe".into())
        .spawn(move || loop {
            if let Err(error) = serve_once() {
                log::debug!("child_session: 管道服务中断，将重建：{error}");
                std::thread::sleep(Duration::from_millis(500));
            }
        })
        .ok();
}

/// 建立一次连接并读到断开为止。
fn serve_once() -> Result<(), String> {
    let name = super::native::wide(&format!("\\\\.\\pipe\\{}", pipe_name()));
    let handle = unsafe {
        CreateNamedPipeW(
            name.as_ptr(),
            PIPE_ACCESS_DUPLEX | PIPE_REJECT_REMOTE_CLIENTS,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
            PIPE_UNLIMITED_INSTANCES,
            4096,
            4096,
            0,
            std::ptr::null_mut(),
        )
    };
    if handle.is_null() || handle as isize == -1 {
        return Err("创建命名管道失败".to_string());
    }

    // 阻塞等待分身实例连上来。
    //
    // 注意 `ERROR_PIPE_CONNECTED`(535)：客户端可能在 `CreateNamedPipeW` 与
    // `ConnectNamedPipe` 之间就连上了，这时函数返回 FALSE 但连接其实是成功的。
    // 不认这个错误码会把刚连上的客户端直接踢掉。
    let connected = unsafe { ConnectNamedPipe(handle, std::ptr::null_mut()) };
    if connected == 0 {
        let code = unsafe { GetLastError() };
        if code != ERROR_PIPE_CONNECTED {
            unsafe {
                CloseHandle(handle);
            }
            return Err(format!("等待分身实例连接失败（Win32 错误 {code}）"));
        }
    }

    let file = unsafe { File::from_raw_handle(handle as RawHandle) };
    let reader = match file.try_clone() {
        Ok(clone) => BufReader::new(clone),
        Err(error) => {
            unsafe {
                DisconnectNamedPipe(handle);
            }
            return Err(format!("无法读取管道：{error}"));
        }
    };

    if let Ok(mut state) = channel_state().lock() {
        state.writer = Some(file);
    }

    for line in reader.lines() {
        let Ok(line) = line else {
            break;
        };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        match serde_json::from_str::<Message>(line) {
            Ok(message) => handle_message(message),
            Err(error) => log::debug!("child_session: 忽略无法解析的消息：{error}"),
        }
    }

    // 连接断开：保留最后一次记录，但标记离线。
    if let Ok(mut state) = channel_state().lock() {
        if let Some(status) = state.status.as_mut() {
            status.connected = false;
        }
        state.writer = None;
    }

    unsafe {
        DisconnectNamedPipe(handle);
    }
    Ok(())
}

fn handle_message(message: Message) {
    let Ok(mut state) = channel_state().lock() else {
        return;
    };
    match message {
        Message::Hello {
            pid,
            session,
            version,
        } => {
            state.status = Some(ChildInstanceStatus {
                pid,
                session_id: session,
                version,
                running_task: false,
                current_task: None,
                connected: true,
                last_seen: Some(Instant::now()),
            });
            log::info!("child_session: 分身实例已注册（pid={pid}, session={session}）");
        }
        Message::Status { running, task } => {
            let status = state.status.get_or_insert_with(ChildInstanceStatus::default);
            status.running_task = running;
            status.current_task = task;
            status.connected = true;
            status.last_seen = Some(Instant::now());
        }
        Message::MouseAck { handled, .. } => {
            MOUSE_ACK_OK.store(handled, Ordering::Release);
        }
        Message::Ping | Message::Shutdown | Message::MouseMove { .. } => {}
    }
}

fn write_message(writer: &mut File, message: &Message) -> Result<(), String> {
    let mut line = serde_json::to_string(message).map_err(|error| error.to_string())?;
    line.push('\n');
    writer
        .write_all(line.as_bytes())
        .and_then(|_| writer.flush())
        .map_err(|error| format!("向分身实例发送消息失败：{error}"))
}

/// 分身实例侧：连接根实例管道并持续上报。
///
/// 根实例不在线时每秒重试，没有总超时：根重启后分身会自动重新注册。
pub fn run_as_child(shutdown: Arc<AtomicBool>) {
    let name = format!("\\\\.\\pipe\\{}", pipe_name());

    loop {
        if shutdown.load(Ordering::Acquire) {
            return;
        }

        match OpenOptions::new().read(true).write(true).open(&name) {
            Ok(file) => {
                log::info!("child_session: 已连接到根实例管道");
                if let Err(error) = pump_child(file, &shutdown) {
                    log::warn!("child_session: 与根实例的连接断开：{error}");
                }
            }
            Err(_) => {
                // 根实例还没起来，等一会儿再试。
                std::thread::sleep(RECONNECT_INTERVAL);
            }
        }
    }
}

fn pump_child(file: File, shutdown: &Arc<AtomicBool>) -> Result<(), String> {
    let mut writer = file
        .try_clone()
        .map_err(|error| format!("无法写入管道：{error}"))?;

    write_message(
        &mut writer,
        &Message::Hello {
            pid: unsafe { GetCurrentProcessId() },
            session: super::native::current_session_id(),
            version: env!("CARGO_PKG_VERSION").to_string(),
        },
    )?;

    // 读端独立线程：根实例可能随时下发 shutdown 或鼠标位移。
    let reader = BufReader::new(file);
    let shutdown_for_reader = shutdown.clone();
    std::thread::spawn(move || {
        for line in reader.lines() {
            let Ok(line) = line else {
                break;
            };
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            match serde_json::from_str::<Message>(line) {
                Ok(Message::Shutdown) => {
                    log::info!("child_session: 收到根实例的退出请求");
                    shutdown_for_reader.store(true, Ordering::Release);
                    break;
                }
                Ok(Message::MouseMove { seq, dx, dy }) => {
                    // 只有前台是别的进程（游戏）时才注入：否则会把位移打到我们自己的界面上。
                    let mut handled = false;
                    if super::native::foreground_is_other_process() {
                        match super::native::inject_relative_mouse(dx, dy) {
                            Ok(()) => handled = true,
                            Err(error) => {
                                log::debug!("child_session: 注入相对鼠标失败：{error}");
                            }
                        }
                    }
                    if let Ok(mut slot) = PENDING_MOUSE_ACK.lock() {
                        *slot = Some((seq, handled));
                    }
                }
                Ok(_) => {}
                Err(error) => log::debug!("child_session: 忽略无法解析的消息：{error}"),
            }
        }
    });

    // 心跳：状态 5 秒一次；鼠标回执要尽快发出去（根实例收到才开始隐藏光标），
    // 所以循环按 50ms 轮询，只在有待发回执时才写。
    let mut ticks: u64 = 0;
    while !shutdown.load(Ordering::Acquire) {
        let pending = PENDING_MOUSE_ACK
            .lock()
            .ok()
            .and_then(|mut slot| slot.take());
        if let Some((seq, handled)) = pending {
            write_message(&mut writer, &Message::MouseAck { seq, handled })?;
        }
        if ticks % 100 == 0 {
            write_message(
                &mut writer,
                &Message::Status {
                    running: false,
                    task: None,
                },
            )?;
        }
        ticks += 1;
        std::thread::sleep(Duration::from_millis(50));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 管道名必须带用户 SID，否则同机多用户会互相注册。
    #[test]
    fn pipe_name_contains_user_sid() {
        let name = pipe_name();
        assert!(name.starts_with(PIPE_PREFIX));
        assert!(name.contains(".user-"));
        assert!(name.ends_with(".root"));
    }

    /// 服务端必须以「本机可读写 + 拒绝远程客户端」打开。
    ///
    /// `PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT` 三个常量都是 0，
    /// 所以打开模式实际只有 `PIPE_ACCESS_DUPLEX` 与 `PIPE_REJECT_REMOTE_CLIENTS` 两位。
    #[test]
    fn pipe_open_mode_rejects_remote_clients() {
        let mode = PIPE_ACCESS_DUPLEX | PIPE_REJECT_REMOTE_CLIENTS;
        assert_eq!(mode, 0x0000_000B);
        assert_eq!(
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
            0,
            "这三个模式位都是 0，改成非 0 会改变管道语义"
        );
        assert_eq!(PIPE_UNLIMITED_INSTANCES, 255);
    }

    /// 消息的 JSON 形状要与文档一致。
    #[test]
    fn message_json_round_trip() {
        let hello = Message::Hello {
            pid: 42,
            session: 2,
            version: "1.0".to_string(),
        };
        let text = serde_json::to_string(&hello).unwrap();
        assert!(text.contains("\"op\":\"hello\""));
        match serde_json::from_str::<Message>(&text).unwrap() {
            Message::Hello { pid, .. } => assert_eq!(pid, 42),
            _ => panic!("反序列化结果不对"),
        }
    }

    /// 心跳超时后应判为离线。
    #[test]
    fn stale_status_is_not_alive() {
        let status = ChildInstanceStatus {
            connected: true,
            last_seen: Some(Instant::now() - Duration::from_secs(30)),
            ..Default::default()
        };
        assert!(!status.is_alive());
    }

    /// 鼠标位移消息的 JSON 形状（根→分身）要与文档一致。
    #[test]
    fn mouse_move_message_round_trip() {
        let text = serde_json::to_string(&Message::MouseMove { seq: 7, dx: -12, dy: 34 }).unwrap();
        assert!(text.contains("\"op\":\"mouseMove\""));
        match serde_json::from_str::<Message>(&text).unwrap() {
            Message::MouseMove { seq, dx, dy } => {
                assert_eq!(seq, 7);
                assert_eq!((dx, dy), (-12, 34));
            }
            _ => panic!("反序列化结果不对"),
        }
    }

    /// 鼠标回执的 JSON 形状（分身→根）。
    #[test]
    fn mouse_ack_message_round_trip() {
        let text = serde_json::to_string(&Message::MouseAck {
            seq: 9,
            handled: true,
        })
        .unwrap();
        assert!(text.contains("\"op\":\"mouseAck\""));
        match serde_json::from_str::<Message>(&text).unwrap() {
            Message::MouseAck { seq, handled } => {
                assert_eq!(seq, 9);
                assert!(handled);
            }
            _ => panic!("反序列化结果不对"),
        }
    }
}
