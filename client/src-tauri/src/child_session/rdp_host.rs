//! 桌面分身：RDP 视图宿主。
//!
//! 对应 BGI 的 `BetterGenshinImpact/View/Controls/ChildSession/RdpActiveXHost.cs`。
//!
//! ## 为什么必须是 ActiveX
//!
//! 「桌面分身」要的是**本机第二个 Windows 登录会话**，而不是另开一个远程桌面窗口。
//! 系统只把这种能力开放给 RDP 客户端控件的扩展属性
//! `IMsRdpExtendedSettings::set_Property("ConnectToChildSession")`：普通 `mstsc.exe`
//! 连 `localhost` 会抢当前会话，只有带这个属性的客户端才会新建子会话并回环渲染画面。
//!
//! ## 承载方式
//!
//! BGI 用 WinForms 的 `AxHost` 承载控件。这里不自己写 `IOleInPlaceSite` 那一套，
//! 而是借系统自带的 `atl.dll`：调用 `AtlAxWinInit()` 后，窗口类 `AtlAxWin100`
//! 就是一个「窗口标题传 CLSID 就能自动 OLE 承载」的容器窗口，再用 `AtlAxGetControl`
//! 取回控件的 `IDispatch`。控件仍然是 ActiveX，事件仍然通过连接点回灌。
//!
//! ## 线程模型
//!
//! 控件注册为 `ThreadingModel=Apartment`，必须活在 STA 线程上，且该线程要持续抽消息
//! （RDP 的画面与输入都靠窗口消息驱动）。因此这里起一条独立线程：建窗口、挂控件、
//! 跑消息循环；外部通过 `std::sync::mpsc` 投递命令，命令之间用短周期 `recv_timeout` 抽取。
//! 控件的窗口挂在 Tauri 窗口的 `HWND` 下面，位置由前端上报的矩形决定
//! （WebView 与原生子窗口无法互相叠加，这是 Windows 的 airspace 限制）。
//!
//! ## COM 为什么手写
//!
//! 控件的大量属性只暴露在 `IDispatch` 上（BGI 也是用反射走 `InvokeMember`），
//! 而 `VARIANT` / `DISPPARAMS` / 连接点的形状是稳定的 C ABI。手写 vtable 便于逐字段核对，
//! 也不会因为第三方封装升级而漂移。

#![allow(non_snake_case)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::ipc;
use super::native::{self, Hwnd};

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/// `HRESULT`。
type Hresult = i32;

const S_OK: Hresult = 0;
const S_FALSE: Hresult = 1;
const E_NOINTERFACE: Hresult = 0x8000_4002u32 as Hresult;
const E_POINTER: Hresult = 0x8000_4003u32 as Hresult;
const RPC_E_CHANGED_MODE: Hresult = 0x8001_0106u32 as Hresult;
const CLASS_E_CLASSNOTAVAILABLE: Hresult = 0x8004_0111u32 as Hresult;

/// `VARIANT` 类型。
const VT_EMPTY: u16 = 0;
const VT_I4: u16 = 3;
const VT_BSTR: u16 = 8;
const VT_DISPATCH: u16 = 9;
const VT_BOOL: u16 = 11;

/// `IDispatch::Invoke` 的调用标志。
const DISPATCH_METHOD: u16 = 0x1;
const DISPATCH_PROPERTYGET: u16 = 0x2;
const DISPATCH_PROPERTYPUT: u16 = 0x4;

/// 属性赋值时必须在 `rgdispidNamedArgs` 里声明的固定 DISPID。
const DISPID_PROPERTYPUT: i32 = -3;

/// `VARIANT_BOOL` 的真值。
const VARIANT_TRUE: i16 = -1;

/// 窗口样式与 `SetWindowPos` 标志。
const WS_CHILD: u32 = 0x4000_0000;
const WS_VISIBLE: u32 = 0x1000_0000;
const WS_CLIPCHILDREN: u32 = 0x0200_0000;
const WS_CLIPSIBLINGS: u32 = 0x0400_0000;

const SWP_NOZORDER: u32 = 0x0004;
const SWP_NOACTIVATE: u32 = 0x0010;
const SWP_SHOWWINDOW: u32 = 0x0040;
const SWP_NOOWNERZORDER: u32 = 0x0200;

const SW_SHOW: i32 = 5;
const PM_REMOVE: u32 = 1;
const WM_QUIT: u32 = 0x0012;
const HWND_TOP: isize = 0;

/// 默认的远程桌面尺寸（BGI 固定 1920x1080）。
pub const DEFAULT_DESKTOP_WIDTH: i32 = 1920;
pub const DEFAULT_DESKTOP_HEIGHT: i32 = 1080;

/// 依次尝试的 RDP 客户端控件 CLSID。
///
/// BGI 固定用 `MsRdpClient10`（Win10 起）。实测部分 Win10 LTSC 镜像上该类未注册
/// （`CLASS_E_CLASSNOTAVAILABLE`），而 `MsRdpClient9` 可用，所以这里按新到旧回退。
const RDP_CLIENT_CLSIDS: [(&str, &str); 4] = [
    ("MsRdpClient10", "{A0C63C30-F08D-4AB4-907C-34905D770C7D}"),
    ("MsRdpClient9", "{301B94BA-5D25-4A12-BFFE-3B6E7A616585}"),
    ("MsRdpClient7", "{A9D7038D-B5ED-472E-9C47-94BEA90A5910}"),
    (
        "MsTscAxNotSafeForScripting",
        "{54CE37E0-9834-41AE-9896-4DAB69DC022B}",
    ),
];

/// `IMsTscAxEvents`（连接点用）。
const IID_IMSTSCAX_EVENTS: Guid = Guid::new(
    0x336D_5562,
    0xEFA8,
    0x482E,
    [0x8C, 0xB3, 0xC5, 0xC0, 0xFC, 0x7A, 0x7D, 0xB6],
);

/// `IMsRdpExtendedSettings`：`ConnectToChildSession` 就在这个接口上。
const IID_IMSRDP_EXTENDED_SETTINGS: Guid = Guid::new(
    0x302D_8188,
    0x0052,
    0x4807,
    [0x80, 0x6A, 0x36, 0x2B, 0x62, 0x8F, 0x9A, 0xC5],
);

/// `IMsRdpClientNonScriptable`：写入明文密码与发送按键。
const IID_IMSRDP_CLIENT_NON_SCRIPTABLE: Guid = Guid::new(
    0x2F07_9C4C,
    0x87B2,
    0x4AFD,
    [0x97, 0xAB, 0x20, 0xCD, 0xB4, 0x30, 0x38, 0xAE],
);

/// `IConnectionPointContainer`。
const IID_ICONNECTION_POINT_CONTAINER: Guid = Guid::new(
    0xB196_B807,
    0x0808,
    0x11D0,
    [0x9B, 0xD8, 0x00, 0xC0, 0x4F, 0xC3, 0x27, 0xA6],
);

const IID_IUNKNOWN: Guid = Guid::new(
    0x0000_0000,
    0x0000,
    0x0000,
    [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
);

const IID_IDISPATCH: Guid = Guid::new(
    0x0002_0400,
    0x0000,
    0x0000,
    [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
);

/// `IID_NULL`：`IDispatch::GetIDsOfNames` / `Invoke` 的 riid 按规范传这个值。
///
/// 传 `IID_IUNKNOWN` 看起来也能跑，但那是错的：控件实现可能据此走不同分支，
/// .NET 的 `InvokeMember` 同样传 `IID_NULL`。
const IID_NULL: Guid = Guid::new(0x0000_0000, 0x0000, 0x0000, [0; 8]);

/// `IMsTscAxEvents` 中我们关心的事件 DISPID。
mod dispid {
    pub const ON_CONNECTING: i32 = 1;
    pub const ON_CONNECTED: i32 = 2;
    pub const ON_LOGIN_COMPLETE: i32 = 3;
    pub const ON_DISCONNECTED: i32 = 4;
    pub const ON_FATAL_ERROR: i32 = 10;
    pub const ON_LOGON_ERROR: i32 = 22;
    pub const ON_AUTO_RECONNECTED: i32 = 33;
}

/// 远程音频重定向模式。
const AUDIO_REDIRECT_TO_CLIENT: i32 = 0;
const AUDIO_DISABLE: i32 = 2;

/// `STATUS_LOGON_FAILURE` 等 NTSTATUS 在 `OnLogonError` 里以 `HRESULT` 形式出现。
const NTSTATUS_LOGON_FAILURE: i32 = 0xC000_006D_u32 as i32;
const NTSTATUS_ACCOUNT_RESTRICTION: i32 = 0xC000_006E_u32 as i32;
const NTSTATUS_PASSWORD_EXPIRED: i32 = 0xC000_0224_u32 as i32;

/// RDP 断开原因里表示「凭据被拒」的两个码。
const DISCONNECT_REASON_LOGON_FAILURE: i32 = 0x807;
const DISCONNECT_REASON_USER_NOT_FOUND: i32 = 0xA07;

// ---------------------------------------------------------------------------
// 基础 COM 类型
// ---------------------------------------------------------------------------

/// COM `GUID`。
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Guid {
    pub data1: u32,
    pub data2: u16,
    pub data3: u16,
    pub data4: [u8; 8],
}

impl Guid {
    const fn new(data1: u32, data2: u16, data3: u16, data4: [u8; 8]) -> Self {
        Self {
            data1,
            data2,
            data3,
            data4,
        }
    }
}

/// COM `VARIANT`。
///
/// 布局与 C 完全一致：2 字节 `vt` + 3 个保留 `WORD` + 16 字节联合体，
/// 在 x64 上是 24 字节。只实现桌面分身用得到的几种类型。
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Variant {
    vt: u16,
    reserved1: u16,
    reserved2: u16,
    reserved3: u16,
    data: [u8; 16],
}

// x64 下 VARIANT 必须是 24 字节，否则 IDispatch 参数整体错位。
const _: () = assert!(std::mem::size_of::<Variant>() == 24);

impl Variant {
    fn empty() -> Self {
        Self {
            vt: VT_EMPTY,
            reserved1: 0,
            reserved2: 0,
            reserved3: 0,
            data: [0u8; 16],
        }
    }

    fn i4(value: i32) -> Self {
        let mut variant = Self::empty();
        variant.vt = VT_I4;
        variant.data[..4].copy_from_slice(&value.to_le_bytes());
        variant
    }

    fn boolean(value: bool) -> Self {
        let mut variant = Self::empty();
        variant.vt = VT_BOOL;
        let raw = if value { VARIANT_TRUE } else { 0 };
        variant.data[..2].copy_from_slice(&raw.to_le_bytes());
        variant
    }

    fn bstr(value: *mut u16) -> Self {
        let mut variant = Self::empty();
        variant.vt = VT_BSTR;
        variant.data[..8].copy_from_slice(&(value as u64).to_le_bytes());
        variant
    }

    fn as_i4(&self) -> i32 {
        i32::from_le_bytes([self.data[0], self.data[1], self.data[2], self.data[3]])
    }

    fn as_bool(&self) -> bool {
        i16::from_le_bytes([self.data[0], self.data[1]]) != 0
    }

    /// 取联合体里的指针值（`VT_DISPATCH` / `VT_BSTR` 共用前 8 字节）。
    fn as_pointer(&self) -> *mut c_void {
        let raw = u64::from_le_bytes([
            self.data[0],
            self.data[1],
            self.data[2],
            self.data[3],
            self.data[4],
            self.data[5],
            self.data[6],
            self.data[7],
        ]);
        raw as *mut c_void
    }

    /// 把 `VT_BSTR` 结果读成 Rust 字符串（不负责释放 BSTR）。
    fn as_string(&self) -> Option<String> {
        if self.vt != VT_BSTR {
            return None;
        }
        let raw = self.as_pointer() as *const u16;
        if raw.is_null() {
            return None;
        }
        let mut len = 0usize;
        unsafe {
            while *raw.add(len) != 0 {
                len += 1;
                if len > 8192 {
                    break;
                }
            }
            let slice = std::slice::from_raw_parts(raw, len);
            Some(String::from_utf16_lossy(slice))
        }
    }
}

/// COM `DISPPARAMS`。
#[repr(C)]
struct Dispparams {
    rgvarg: *mut Variant,
    rgdispid_named_args: *mut i32,
    c_args: u32,
    c_named_args: u32,
}

/// COM `EXCEPINFO`。字段顺序与 C 定义一致，x64 对齐由 `repr(C)` 自动补足。
#[repr(C)]
struct Excepinfo {
    w_code: u16,
    w_reserved: u16,
    bstr_source: *mut u16,
    bstr_description: *mut u16,
    bstr_help_file: *mut u16,
    dw_help_context: u32,
    pv_reserved: *mut c_void,
    pfn_deferred_fill_in: *mut c_void,
    scode: i32,
}

/// `IDispatch` 的 vtable 布局（IUnknown 3 项 + IDispatch 4 项）。
#[repr(C)]
struct IDispatchVtbl {
    query_interface: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> Hresult,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    get_type_info_count: unsafe extern "system" fn(*mut c_void, *mut u32) -> Hresult,
    get_type_info: unsafe extern "system" fn(*mut c_void, u32, u32, *mut *mut c_void) -> Hresult,
    get_ids_of_names:
        unsafe extern "system" fn(*mut c_void, *const Guid, *const *const u16, u32, u32, *mut i32)
            -> Hresult,
    invoke: unsafe extern "system" fn(
        *mut c_void,
        i32,
        *const Guid,
        u32,
        u16,
        *const Dispparams,
        *mut Variant,
        *mut Excepinfo,
        *mut u32,
    ) -> Hresult,
}

/// `IConnectionPointContainer` 的 vtable。
#[repr(C)]
struct IConnectionPointContainerVtbl {
    query_interface: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> Hresult,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    enum_connection_points: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> Hresult,
    find_connection_point:
        unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> Hresult,
}

/// `IConnectionPoint` 的 vtable。
#[repr(C)]
struct IConnectionPointVtbl {
    query_interface: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> Hresult,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    get_connection_interface: unsafe extern "system" fn(*mut c_void, *mut Guid) -> Hresult,
    get_connection_point_container:
        unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> Hresult,
    advise: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut u32) -> Hresult,
    unadvise: unsafe extern "system" fn(*mut c_void, u32) -> Hresult,
    enum_connections: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> Hresult,
}

/// `IMsRdpExtendedSettings` 的 vtable（IUnknown + 两个方法）。
#[repr(C)]
struct IMsRdpExtendedSettingsVtbl {
    query_interface: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> Hresult,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    set_property: unsafe extern "system" fn(*mut c_void, *mut u16, *const Variant) -> Hresult,
    get_property: unsafe extern "system" fn(*mut c_void, *mut u16, *mut Variant) -> Hresult,
}

/// `IMsRdpClientNonScriptable` 的前 12 项（写到 `SendKeys` 为止）。
///
/// 后续版本（NonScriptable2..9）都在这个前缀之后追加方法，因此前缀顺序不变。
#[repr(C)]
struct IMsRdpClientNonScriptableVtbl {
    query_interface: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> Hresult,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    put_clear_text_password: unsafe extern "system" fn(*mut c_void, *mut u16) -> Hresult,
    put_portable_password: unsafe extern "system" fn(*mut c_void, *mut u16) -> Hresult,
    get_portable_password: unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> Hresult,
    put_portable_salt: unsafe extern "system" fn(*mut c_void, *mut u16) -> Hresult,
    get_portable_salt: unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> Hresult,
    put_binary_password: unsafe extern "system" fn(*mut c_void, *mut u16) -> Hresult,
    get_binary_password: unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> Hresult,
    put_binary_salt: unsafe extern "system" fn(*mut c_void, *mut u16) -> Hresult,
    get_binary_salt: unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> Hresult,
    reset_password: unsafe extern "system" fn(*mut c_void) -> Hresult,
    notify_redirect_device_change: unsafe extern "system" fn(*mut c_void, usize, isize) -> Hresult,
    send_keys: unsafe extern "system" fn(*mut c_void, i32, *const i16, *const i32) -> Hresult,
}

extern "system" {
    fn LoadLibraryW(path: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
    fn FreeLibrary(module: *mut c_void) -> i32;
    fn GetModuleHandleW(name: *const u16) -> *mut c_void;

    fn OleInitialize(reserved: *mut c_void) -> Hresult;
    fn OleUninitialize();
    fn SysAllocString(text: *const u16) -> *mut u16;
    fn SysFreeString(text: *mut u16);

    fn CreateWindowExW(
        ex_style: u32,
        class_name: *const u16,
        window_name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: Hwnd,
        menu: *mut c_void,
        instance: *mut c_void,
        param: *mut c_void,
    ) -> Hwnd;
    fn DestroyWindow(window: Hwnd) -> i32;
    fn ShowWindow(window: Hwnd, command: i32) -> i32;
    fn SetWindowPos(
        window: Hwnd,
        insert_after: isize,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        flags: u32,
    ) -> i32;
    fn PeekMessageW(
        message: *mut Msg,
        window: Hwnd,
        filter_min: u32,
        filter_max: u32,
        remove: u32,
    ) -> i32;
    fn TranslateMessage(message: *const Msg) -> i32;
    fn DispatchMessageW(message: *const Msg) -> isize;

    fn SetThreadDpiAwarenessContext(context: isize) -> isize;
}

/// Win32 `MSG`。
#[repr(C)]
struct Msg {
    hwnd: Hwnd,
    message: u32,
    w_param: usize,
    l_param: isize,
    time: u32,
    point_x: i32,
    point_y: i32,
    private: u32,
}

type AtlAxWinInitFn = unsafe extern "system" fn() -> i32;
type AtlAxGetControlFn = unsafe extern "system" fn(Hwnd, *mut *mut c_void) -> Hresult;

/// `atl.dll` 的两个导出。
struct AtlApi {
    module: *mut c_void,
    win_init: AtlAxWinInitFn,
    get_control: AtlAxGetControlFn,
}

impl AtlApi {
    fn load() -> Result<Self, String> {
        let name = native::wide("atl.dll");
        unsafe {
            let module = LoadLibraryW(name.as_ptr());
            if module.is_null() {
                return Err(native::last_error_message("无法加载 atl.dll"));
            }

            let win_init = GetProcAddress(module, c"AtlAxWinInit".as_ptr() as *const u8);
            let get_control = GetProcAddress(module, c"AtlAxGetControl".as_ptr() as *const u8);
            if win_init.is_null() || get_control.is_null() {
                FreeLibrary(module);
                return Err("atl.dll 缺少 AtlAxWinInit / AtlAxGetControl 导出".to_string());
            }

            let api = Self {
                module,
                win_init: std::mem::transmute::<*mut c_void, AtlAxWinInitFn>(win_init),
                get_control: std::mem::transmute::<*mut c_void, AtlAxGetControlFn>(get_control),
            };
            if (api.win_init)() == 0 {
                FreeLibrary(module);
                return Err("AtlAxWinInit 初始化失败".to_string());
            }
            Ok(api)
        }
    }
}

impl Drop for AtlApi {
    fn drop(&mut self) {
        unsafe {
            if !self.module.is_null() {
                FreeLibrary(self.module);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 对外类型
// ---------------------------------------------------------------------------

/// 视图矩形（相对 Tauri 窗口客户区的物理像素）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ViewRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// 保存的登录凭据。
#[derive(Debug, Clone)]
pub struct Credential {
    pub user_name: String,
    pub password: String,
}

/// 建立连接需要的设置。改动系统组合键 / 音频后需要重连才能生效。
#[derive(Debug, Clone)]
pub struct RdpSettings {
    pub desktop_width: i32,
    pub desktop_height: i32,
    pub send_system_shortcuts: bool,
    pub audio_muted: bool,
    pub smart_sizing: bool,
    pub credential: Option<Credential>,
}

impl Default for RdpSettings {
    fn default() -> Self {
        Self {
            desktop_width: DEFAULT_DESKTOP_WIDTH,
            desktop_height: DEFAULT_DESKTOP_HEIGHT,
            send_system_shortcuts: true,
            audio_muted: false,
            smart_sizing: true,
            credential: None,
        }
    }
}

/// 连接失败信息，字段与 BGI 的 `ChildSessionConnectionFailedEventArgs` 对齐。
#[derive(Debug, Clone, Default)]
pub struct ConnectionFailure {
    pub message: String,
    pub error_code: i32,
    pub extended_error_code: Option<i32>,
    pub credential_rejected: bool,
}

/// 需要发送到子会话的组合键。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shortcut {
    /// Win+D 显示桌面。
    ShowDesktop,
    /// Win+Tab 任务视图。
    TaskView,
}

/// 宿主线程命令。
pub enum HostCommand {
    /// 在给定父窗口上创建控件并放到指定矩形。
    Attach { parent: isize, rect: ViewRect },
    /// 调整控件位置。
    SetRect(ViewRect),
    /// 更新下次连接使用的设置。
    ApplySettings(Box<RdpSettings>),
    /// 建立连接。
    Connect,
    /// 断开后自动重连（改系统组合键 / 音频这类必须重连才生效的设置走这条）。
    Reconnect,
    /// 断开连接（保留控件）。
    Disconnect,
    /// 立即切换自适应缩放。
    SetSmartSizing(bool),
    /// 屏蔽 / 恢复本机进入子会话的键鼠输入。
    SetInputBlocked(bool),
    /// 开启 / 关闭游戏鼠标模式（相对位移采集）。
    SetGameMouseMode(bool),
    /// 向子会话发送组合键。
    SendShortcut(Shortcut),
    /// 销毁控件与窗口。
    Detach,
    /// 结束宿主线程。
    Shutdown,
}

/// 宿主线程与服务共享的可读状态。
#[derive(Debug, Default)]
pub struct SharedHostState {
    /// 控件报告的连接状态：0 未连接、1 已连接、2 正在连接。
    pub connected_state: i32,
    /// 登录完成事件计数，服务据此判断「登录已完成」。
    pub login_completed_count: u64,
    /// 最近一次连接失败。
    pub last_failure: Option<ConnectionFailure>,
    /// 最近一次登录阶段的诊断信息（非致命事件，例如 Winlogon 正在弹选项框）。
    pub last_diagnostic: Option<ConnectionFailure>,
    /// 最近一次断开的原因码与扩展原因码。
    pub last_disconnect: Option<(i32, i32)>,
    /// 控件窗口句柄，供服务查询输入窗口焦点。
    pub host_hwnd: isize,
    /// 当前使用的控件 CLSID 名称，便于日志排查。
    pub client_class: Option<String>,
    /// 游戏鼠标模式是否开启（由服务设置，原始输入回调读取）。
    pub mouse_enabled: bool,
    /// 待发送的相对位移累积量（dx, dy）。
    pub mouse_accum: (i32, i32),
    /// RDP 控件客户区在屏幕上的矩形（left, top, right, bottom），供游戏鼠标模式约束本地光标。
    pub capture_rect: Option<(i32, i32, i32, i32)>,
    /// 桌面分身窗口（控件的父窗口）句柄，用于判断窗口是否在前台。
    pub parent_hwnd: isize,
    /// 当前是否已约束并隐藏本地光标。
    pub cursor_captured: bool,
}

impl SharedHostState {
    /// 清掉失败与诊断记录（每次新连接前调用）。
    pub fn reset_connection_records(&mut self) {
        self.last_failure = None;
        self.last_diagnostic = None;
        self.last_disconnect = None;
    }
}

/// 宿主线程句柄：命令发送端 + 共享状态。
pub struct HostHandle {
    tx: Sender<HostCommand>,
    shared: Arc<Mutex<SharedHostState>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl HostHandle {
    /// 起一条 STA 宿主线程。
    pub fn spawn() -> Result<Self, String> {
        let (tx, rx) = std::sync::mpsc::channel::<HostCommand>();
        let shared = Arc::new(Mutex::new(SharedHostState::default()));
        let shared_for_thread = shared.clone();

        let thread = std::thread::Builder::new()
            .name("maapetit-child-session-rdp".into())
            .spawn(move || {
                if let Err(error) = run_host_thread(rx, shared_for_thread) {
                    log::error!("child_session: RDP 宿主线程退出：{error}");
                }
            })
            .map_err(|error| format!("无法启动 RDP 宿主线程：{error}"))?;

        Ok(Self {
            tx,
            shared,
            thread: Some(thread),
        })
    }

    /// 投递命令。宿主线程已退出时返回错误。
    pub fn send(&self, command: HostCommand) -> Result<(), String> {
        self.tx
            .send(command)
            .map_err(|_| "RDP 宿主线程已退出，请重新打开桌面分身".to_string())
    }

    /// 共享状态句柄。
    pub fn shared(&self) -> Arc<Mutex<SharedHostState>> {
        self.shared.clone()
    }
}

impl Drop for HostHandle {
    fn drop(&mut self) {
        let _ = self.tx.send(HostCommand::Shutdown);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

// ---------------------------------------------------------------------------
// 宿主线程
// ---------------------------------------------------------------------------

/// 宿主线程上下文。
struct Host {
    parent: Hwnd,
    window: Hwnd,
    /// 原始输入采集窗口（游戏鼠标模式用），随控件一起创建与销毁。
    raw_window: Hwnd,
    dispatch: *mut c_void,
    sink: *mut EventSink,
    cookie: u32,
    settings: RdpSettings,
    rect: ViewRect,
    shared: Arc<Mutex<SharedHostState>>,
    input_blocked: bool,
    credential_applied: bool,
    disconnect_requested: bool,
    /// 断开完成后需要自动重连。
    pending_reconnect: bool,
    /// 自动重连的等待起点，超时后不再等控件归零，直接重连。
    pending_reconnect_since: Option<Instant>,
    /// 自动重连的剩余重试次数（与 BGI 的 `RdpSettingsReconnectRetryCount = 2` 对齐）。
    reconnect_retries_left: u32,
    /// 下一次自动重连的时间点。
    reconnect_next_at: Option<Instant>,
    /// 已处理过的登录完成事件计数，用于在登录后重新施加输入屏蔽。
    handled_login_count: u64,
    /// 已处理过的断开原因，避免重复生成失败描述。
    handled_disconnect: Option<(i32, i32)>,
}

fn run_host_thread(
    rx: Receiver<HostCommand>,
    shared: Arc<Mutex<SharedHostState>>,
) -> Result<(), String> {
    unsafe {
        // 本线程必须使用 STA：RDP ActiveX 注册为 ThreadingModel=Apartment。
        // OleInitialize 内部是 CoInitializeEx(APARTMENTTHREADED) + OLE 初始化，
        // AtlAxWin 承载 ActiveX 需要后者。
        let hr = OleInitialize(std::ptr::null_mut());
        if hr != S_OK && hr != S_FALSE {
            return Err(format!("OleInitialize 失败：0x{:08X}", hr as u32));
        }

        // 让子窗口按物理像素定位，避免高 DPI 下与 WebView 上报的矩形错位。
        SetThreadDpiAwarenessContext(-4); // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
    }

    let atl = AtlApi::load()?;
    let mut host: Option<Host> = None;
    let mut msg: Msg = unsafe { std::mem::zeroed() };

    let result = 'outer: loop {
        unsafe {
            while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                if msg.message == WM_QUIT {
                    break 'outer Ok(());
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }

        match rx.recv_timeout(Duration::from_millis(10)) {
            Ok(HostCommand::Shutdown) => break Ok(()),
            Ok(command) => {
                if let Err(error) = handle_command(&atl, &mut host, command, &shared) {
                    log::warn!("child_session: RDP 命令执行失败：{error}");
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break Ok(()),
        }

        // 每轮把事件汇记下的事实补成完整描述：事件里拿不到 `GetErrorDescription`，
        // 需要在宿主线程上、控件仍然有效时补问一次。
        if let Some(host) = host.as_mut() {
            observe_events(host);
        }
    };

    if let Some(host) = host.as_mut() {
        detach_control(host);
    }
    unsafe { OleUninitialize() };
    drop(atl);
    result
}

fn handle_command(
    atl: &AtlApi,
    host: &mut Option<Host>,
    command: HostCommand,
    shared: &Arc<Mutex<SharedHostState>>,
) -> Result<(), String> {
    match command {
        HostCommand::Attach { parent, rect } => {
            if host.is_none() {
                *host = Some(attach_control(atl, parent as Hwnd, rect, shared.clone())?);
                if let Ok(mut state) = shared.lock() {
                    state.parent_hwnd = parent;
                    state.capture_rect = host
                        .as_ref()
                        .and_then(|host| native::client_rect_on_screen(host.window));
                }
            }
            Ok(())
        }
        HostCommand::SetRect(rect) => {
            if let Some(host) = host.as_mut() {
                host.rect = rect;
                position_window(host.window, rect);
                // 游戏鼠标模式要把本地光标约束在画面矩形内，矩形随窗口位置变化。
                if let Some(bounds) = native::client_rect_on_screen(host.window) {
                    if let Ok(mut state) = shared.lock() {
                        state.capture_rect = Some(bounds);
                    }
                }
            }
            Ok(())
        }
        HostCommand::ApplySettings(settings) => {
            if let Some(host) = host.as_mut() {
                host.settings = *settings;
            }
            Ok(())
        }
        HostCommand::Connect => match host.as_mut() {
            Some(host) => connect(host),
            None => Err("控件尚未创建，无法建立 RDP 连接".to_string()),
        },
        HostCommand::Reconnect => match host.as_mut() {
            Some(host) => {
                host.pending_reconnect = true;
                host.pending_reconnect_since = Some(Instant::now());
                host.reconnect_retries_left = 2;
                host.reconnect_next_at = None;
                disconnect(host)
            }
            None => Err("控件尚未创建，无法重连 RDP".to_string()),
        },
        HostCommand::Disconnect => match host.as_mut() {
            Some(host) => disconnect(host),
            None => Ok(()),
        },
        HostCommand::SetSmartSizing(enabled) => match host.as_mut() {
            Some(host) => {
                host.settings.smart_sizing = enabled;
                set_advanced_bool(host, "SmartSizing", enabled)
            }
            None => Ok(()),
        },
        HostCommand::SetInputBlocked(blocked) => {
            if let Some(host) = host.as_mut() {
                host.input_blocked = blocked;
                native::set_rdp_input_window_enabled(host.window, !blocked);
            }
            Ok(())
        }
        HostCommand::SetGameMouseMode(enabled) => {
            if let Ok(mut state) = shared.lock() {
                state.mouse_enabled = enabled;
                if !enabled {
                    state.mouse_accum = (0, 0);
                }
            }
            Ok(())
        }
        HostCommand::SendShortcut(shortcut) => match host.as_mut() {
            Some(host) => send_shortcut(host, shortcut),
            None => Err("控件尚未创建，无法发送组合键".to_string()),
        },
        // 循环在调用本函数之前就截住了 Shutdown，这里只是让 match 完整。
        HostCommand::Shutdown => Ok(()),
        HostCommand::Detach => {
            if let Some(host) = host.as_mut() {
                detach_control(host);
            }
            *host = None;
            Ok(())
        }
    }
}

/// 把事件汇记录的原始事实补成完整结论。
///
/// 事件回调里只能拿到原因码，`GetErrorDescription` 需要控件指针，所以统一在这里补问。
fn observe_events(host: &mut Host) {
    // 断开完成后自动重连：必须等控件真的回到未连接状态再连，
    // 否则 `Connected` 还是 1 时新连接会被当成「已连接」直接跳过。
    // 控件偶尔会卡在「正在断开」不归零，等满 3 秒就强行重连，避免设置永远不生效。
    if host.pending_reconnect {
        let idle = get_i4(host.dispatch, "Connected").unwrap_or(0) == 0;
        let waited = host
            .pending_reconnect_since
            .map(|at| at.elapsed())
            .unwrap_or_default();
        if idle || waited > Duration::from_secs(3) {
            host.pending_reconnect = false;
            host.pending_reconnect_since = None;
            if let Err(error) = connect(host) {
                log::warn!("child_session: 自动重连失败：{error}");
                if host.reconnect_retries_left > 0 {
                    // 与 BGI 一致：设置变更引起的重连失败按 1s、2s 再试两次。
                    let attempt = 2 - host.reconnect_retries_left;
                    host.reconnect_retries_left -= 1;
                    let delay = Duration::from_secs(1u64 << attempt);
                    host.reconnect_next_at = Some(Instant::now() + delay);
                    log::info!(
                        "child_session: {} 秒后重试自动重连（剩余 {} 次）",
                        delay.as_secs(),
                        host.reconnect_retries_left
                    );
                } else if let Ok(mut state) = host.shared.lock() {
                    state.last_failure = Some(ConnectionFailure {
                        message: format!("RDP 自动重新连接失败：{error}"),
                        ..Default::default()
                    });
                }
            }
        }
    }

    // 自动重连的重试到点了：再走一次「断开 → 等归零 → 重连」。
    if let Some(at) = host.reconnect_next_at {
        if Instant::now() >= at {
            host.reconnect_next_at = None;
            host.pending_reconnect = true;
            host.pending_reconnect_since = Some(Instant::now());
            let _ = disconnect(host);
        }
    }

    let (login_count, disconnect, failure) = {
        let Ok(state) = host.shared.lock() else {
            return;
        };
        (
            state.login_completed_count,
            state.last_disconnect,
            state.last_failure.clone(),
        )
    };

    // 登录完成后重新施加观看模式：RDP 每次登录都会新建输入窗口。
    if login_count != host.handled_login_count {
        host.handled_login_count = login_count;
        // 连上了就把自动重连的重试预算与定时器清掉。
        host.reconnect_retries_left = 0;
        host.reconnect_next_at = None;
        native::set_rdp_input_window_enabled(host.window, !host.input_blocked);
    }

    if failure.is_some() {
        // 事件汇已经给出失败原因（致命错误 / 登录错误），无需再补。
        return;
    }

    let Some((reason, extended)) = disconnect else {
        return;
    };
    if host.handled_disconnect == Some((reason, extended)) {
        return;
    }
    host.handled_disconnect = Some((reason, extended));

    // 1～3 是本地主动断开、远端用户断开、服务器主动断开，不是错误。
    let normal = matches!(reason, 1..=3) && matches!(extended, 0..=2);
    if host.disconnect_requested || normal {
        if let Ok(mut state) = host.shared.lock() {
            state.connected_state = 0;
        }
        return;
    }

    let description = error_description(host.dispatch, reason, extended);
    let message = match description {
        Some(text) if !text.trim().is_empty() => format!(
            "RDP 连接意外断开：{text}\n\n断开原因：{}\n扩展原因：{}",
            format_code(reason),
            format_code(extended)
        ),
        _ => format!(
            "RDP 连接意外断开。\n\n断开原因：{}\n扩展原因：{}",
            format_code(reason),
            format_code(extended)
        ),
    };

    // 用了保存的密码才可能是凭据问题：只有这种情况才自动清除，避免反复试错锁账户。
    let credential_rejected = host.settings.credential.is_some()
        && host.credential_applied
        && matches!(reason, DISCONNECT_REASON_LOGON_FAILURE | DISCONNECT_REASON_USER_NOT_FOUND);

    if let Ok(mut state) = host.shared.lock() {
        state.connected_state = 0;
        state.last_failure = Some(ConnectionFailure {
            message,
            error_code: reason,
            extended_error_code: Some(extended),
            credential_rejected,
        });
    }
}

fn format_code(code: i32) -> String {
    format!("{code} (0x{:08X})", code as u32)
}

/// 创建承载窗口、挂上 RDP 控件、订阅事件。
fn attach_control(
    atl: &AtlApi,
    parent: Hwnd,
    rect: ViewRect,
    shared: Arc<Mutex<SharedHostState>>,
) -> Result<Host, String> {
    if parent.is_null() {
        return Err("父窗口句柄无效，无法创建桌面分身画面".to_string());
    }

    let class_name = native::wide("AtlAxWin100");
    let instance = unsafe { GetModuleHandleW(std::ptr::null()) };

    let mut last_error = String::from("没有可用的 RDP 客户端控件");

    for (name, clsid) in RDP_CLIENT_CLSIDS {
        let clsid_wide = native::wide(clsid);
        let window = unsafe {
            CreateWindowExW(
                0,
                class_name.as_ptr(),
                clsid_wide.as_ptr(),
                WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
                rect.x,
                rect.y,
                rect.width.max(1),
                rect.height.max(1),
                parent,
                std::ptr::null_mut(),
                instance,
                std::ptr::null_mut(),
            )
        };

        if window.is_null() {
            last_error = native::last_error_message(&format!("创建 RDP 承载窗口失败（{name}）"));
            continue;
        }

        let mut control: *mut c_void = std::ptr::null_mut();
        let hr = unsafe { (atl.get_control)(window, &mut control) };
        if hr != S_OK || control.is_null() {
            unsafe {
                DestroyWindow(window);
            }
            last_error = format!(
                "无法创建 RDP 客户端控件 {name}（0x{:08X}）",
                if hr == 0 { CLASS_E_CLASSNOTAVAILABLE } else { hr } as u32
            );
            continue;
        }

        log::info!("child_session: 使用 RDP 客户端控件 {name}");

        // 把承载窗口放到父窗口子级最上层，否则会被 WebView2 的子窗口盖住。
        unsafe {
            SetWindowPos(
                window,
                HWND_TOP,
                rect.x,
                rect.y,
                rect.width.max(1),
                rect.height.max(1),
                SWP_NOACTIVATE,
            );
            ShowWindow(window, SW_SHOW);
        }

        if let Ok(mut state) = shared.lock() {
            state.host_hwnd = window as isize;
            state.client_class = Some((*name).to_string());
            state.connected_state = 0;
        }

        let sink = EventSink::create(shared.clone());
        let mut cookie = 0u32;
        if let Err(error) = unsafe { advise_events(control, sink as *mut c_void, &mut cookie) } {
            // 订阅失败不影响画面，退化为只看控件状态。
            log::warn!("child_session: 订阅 RDP 事件失败，连接状态将只能轮询：{error}");
        }

        return Ok(Host {
            parent,
            window,
            raw_window: raw_mouse::create(shared.clone(), parent),
            dispatch: control,
            sink,
            cookie,
            settings: RdpSettings::default(),
            rect,
            shared,
            input_blocked: false,
            credential_applied: false,
            disconnect_requested: false,
            pending_reconnect: false,
            pending_reconnect_since: None,
            reconnect_retries_left: 0,
            reconnect_next_at: None,
            handled_login_count: 0,
            handled_disconnect: None,
        });
    }

    Err(last_error)
}

/// 销毁控件并释放引用。
fn detach_control(host: &mut Host) {
    if !host.raw_window.is_null() {
        raw_mouse::destroy(host.raw_window);
        host.raw_window = std::ptr::null_mut();
    }
    unsafe {
        if !host.dispatch.is_null() {
            if host.cookie != 0 {
                unadvise_events(host.dispatch, host.cookie);
                host.cookie = 0;
            }
            release(host.dispatch);
            host.dispatch = std::ptr::null_mut();
        }
        if !host.window.is_null() {
            DestroyWindow(host.window);
            host.window = std::ptr::null_mut();
        }
        if !host.sink.is_null() {
            release(host.sink as *mut c_void);
            host.sink = std::ptr::null_mut();
        }
    }
    host.parent = std::ptr::null_mut();
    if let Ok(mut state) = host.shared.lock() {
        state.host_hwnd = 0;
        state.connected_state = 0;
    }
}

fn position_window(window: Hwnd, rect: ViewRect) {
    if window.is_null() {
        return;
    }
    unsafe {
        SetWindowPos(
            window,
            HWND_TOP,
            rect.x,
            rect.y,
            rect.width.max(1),
            rect.height.max(1),
            SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        );
        ShowWindow(window, SW_SHOW);
    }
}

// ---------------------------------------------------------------------------
// 连接流程
// ---------------------------------------------------------------------------

/// 建立到子会话的 RDP 连接。流程与 BGI 的 `ConnectToChildSession` 保持一致。
fn connect(host: &mut Host) -> Result<(), String> {
    match get_i4(host.dispatch, "Connected").unwrap_or(0) {
        // 已连上：重试请求直接忽略。
        1 => return Ok(()),
        // 还停在「正在连接」：控件可能已经失败但没回到未连接状态，
        // 必须先断开再重连，否则这次重试会变成空操作（BGI 同样处理）。
        2 => {
            log::debug!("child_session: 控件仍处于连接中，先断开再重连");
            let _ = disconnect(host);
            std::thread::sleep(Duration::from_millis(200));
        }
        _ => {}
    }

    native::clear_rdp_input_window_cache(host.window);
    if let Ok(mut state) = host.shared.lock() {
        state.reset_connection_records();
        state.connected_state = 2;
    }
    host.disconnect_requested = false;
    host.handled_disconnect = None;

    let width = host.settings.desktop_width.clamp(200, 8192);
    let height = host.settings.desktop_height.clamp(200, 8192);

    put_string(host.dispatch, "Server", "localhost")?;
    put_i4(host.dispatch, "DesktopWidth", width)?;
    put_i4(host.dispatch, "DesktopHeight", height)?;
    put_i4(host.dispatch, "ColorDepth", 32)?;
    put_string(host.dispatch, "ConnectingText", "正在创建 MaaPetit 桌面分身...")?;
    put_string(host.dispatch, "DisconnectedText", "MaaPetit 桌面分身已断开")?;

    // SecuredSettings2：系统组合键归属与音频重定向。
    match get_dispatch(host.dispatch, "SecuredSettings2") {
        Some(secured) => {
            let hook_mode = i32::from(host.settings.send_system_shortcuts);
            let _ = put_i4(secured, "KeyboardHookMode", hook_mode);
            let audio_mode = if host.settings.audio_muted {
                AUDIO_DISABLE
            } else {
                AUDIO_REDIRECT_TO_CLIENT
            };
            let _ = put_i4(secured, "AudioRedirectionMode", audio_mode);
            unsafe { release(secured) };
        }
        None => log::warn!(
            "child_session: RDP 控件未返回 SecuredSettings2，系统组合键与音频设置未应用"
        ),
    }

    // AdvancedSettings7：端口、CredSSP、Windows 键、自适应缩放。
    match get_dispatch(host.dispatch, "AdvancedSettings7") {
        Some(advanced) => {
            let _ = put_i4(advanced, "RDPPort", i32::from(native::configured_rdp_port()));
            let _ = put_bool(advanced, "EnableCredSspSupport", true);
            let _ = put_i4(advanced, "EnableWindowsKey", 1);
            let _ = put_bool(advanced, "SmartSizing", host.settings.smart_sizing);
            unsafe { release(advanced) };
        }
        None => {
            return Err("RDP 控件未返回 AdvancedSettings7，无法设置连接参数".to_string());
        }
    }

    // 关键一步：告诉客户端「连本机子会话」，而不是抢占当前会话。
    set_extended_property(
        host.dispatch,
        "ConnectToChildSession",
        &Variant::boolean(true),
    )?;
    // 缩放为可选项，旧控件不支持时忽略。
    let _ = set_extended_property(host.dispatch, "EnableZoom", &Variant::boolean(true));

    apply_credential(host)?;

    invoke_method(host.dispatch, "Connect")?;
    Ok(())
}

/// 断开连接（保留控件，便于随后重连）。
fn disconnect(host: &mut Host) -> Result<(), String> {
    native::clear_rdp_input_window_cache(host.window);
    if get_i4(host.dispatch, "Connected").unwrap_or(0) == 0 {
        return Ok(());
    }

    host.disconnect_requested = true;
    if let Err(error) = invoke_method(host.dispatch, "Disconnect") {
        host.disconnect_requested = false;
        return Err(error);
    }
    Ok(())
}

/// 写入或清除登录凭据。
fn apply_credential(host: &mut Host) -> Result<(), String> {
    if let Some(credential) = host.settings.credential.clone() {
        put_string(host.dispatch, "UserName", &credential.user_name)?;

        let non_scriptable =
            unsafe { query_interface(host.dispatch, &IID_IMSRDP_CLIENT_NON_SCRIPTABLE) }
                .ok_or_else(|| "RDP 控件不支持 IMsRdpClientNonScriptable，无法写入密码".to_string())?;

        let password = native::wide(&credential.password);
        let bstr = unsafe { SysAllocString(password.as_ptr()) };
        if bstr.is_null() {
            unsafe { release(non_scriptable) };
            return Err("无法为登录密码分配 BSTR".to_string());
        }

        let hr = unsafe {
            let vtbl = *(non_scriptable as *mut *const IMsRdpClientNonScriptableVtbl);
            ((*vtbl).put_clear_text_password)(non_scriptable, bstr)
        };
        unsafe {
            SysFreeString(bstr);
            release(non_scriptable);
        }

        if hr != S_OK {
            return Err(format!("设置登录密码失败（0x{:08X}）", hr as u32));
        }

        host.credential_applied = true;
        return Ok(());
    }

    // 已清除保存的凭据：把之前写入控件的用户名与密码一并清空，恢复默认登录方式。
    if host.credential_applied {
        if let Some(non_scriptable) =
            unsafe { query_interface(host.dispatch, &IID_IMSRDP_CLIENT_NON_SCRIPTABLE) }
        {
            unsafe {
                let vtbl = *(non_scriptable as *mut *const IMsRdpClientNonScriptableVtbl);
                ((*vtbl).reset_password)(non_scriptable);
                release(non_scriptable);
            }
        }
        let _ = put_string(host.dispatch, "UserName", "");
        host.credential_applied = false;
    }

    Ok(())
}

/// 发送 Win+D / Win+Tab。
///
/// 组合键必须先让输入窗口拿到焦点，否则按键会落到本机。
fn send_shortcut(host: &mut Host, shortcut: Shortcut) -> Result<(), String> {
    if get_i4(host.dispatch, "Connected").unwrap_or(0) != 1 {
        return Err("桌面分身尚未完全连接，无法发送组合键".to_string());
    }

    // (扫描码, 是否扩展键)，顺序为「按下、按下、抬起、抬起」，按键由下方 key_up 决定。
    let (strokes, name): ([(i32, bool); 4], &str) = match shortcut {
        Shortcut::ShowDesktop => (
            [(0x5B, true), (0x20, false), (0x20, false), (0x5B, true)],
            "Win+D",
        ),
        Shortcut::TaskView => (
            [(0x5B, true), (0x0F, false), (0x0F, false), (0x5B, true)],
            "Win+Tab",
        ),
    };

    // 观看模式期间输入窗口是禁用的，发送期间临时打开，发完立刻恢复。
    if host.input_blocked {
        native::set_rdp_input_window_enabled(host.window, true);
    }

    let result = (|| -> Result<(), String> {
        if !native::try_focus_rdp_input_window(host.window) {
            return Err("无法将键盘焦点切换到桌面分身".to_string());
        }

        let non_scriptable =
            unsafe { query_interface(host.dispatch, &IID_IMSRDP_CLIENT_NON_SCRIPTABLE) }
                .ok_or_else(|| "RDP 控件不支持 IMsRdpClientNonScriptable，无法发送按键".to_string())?;

        // 第 1、2 个动作按下，第 3、4 个动作抬起。
        let key_up: [i16; 4] = [0, 0, VARIANT_TRUE, VARIANT_TRUE];
        let key_data: [i32; 4] = strokes
            .map(|(scan, extended)| scan | if extended { 0x0100 } else { 0 });

        let hr = unsafe {
            let vtbl = *(non_scriptable as *mut *const IMsRdpClientNonScriptableVtbl);
            ((*vtbl).send_keys)(non_scriptable, 4, key_up.as_ptr(), key_data.as_ptr())
        };
        unsafe { release(non_scriptable) };

        if hr != S_OK {
            return Err(format!("向桌面分身发送 {name} 失败（0x{:08X}）", hr as u32));
        }
        Ok(())
    })();

    if host.input_blocked {
        native::set_rdp_input_window_enabled(host.window, false);
    }

    result
}

// ---------------------------------------------------------------------------
// IDispatch 辅助
// ---------------------------------------------------------------------------

/// 按名字取 DISPID。
fn dispid_of(dispatch: *mut c_void, name: &str) -> Option<i32> {
    if dispatch.is_null() {
        return None;
    }
    let name_wide = native::wide(name);
    let names: [*const u16; 1] = [name_wide.as_ptr()];
    let mut dispid: i32 = 0;
    let hr = unsafe {
        let vtbl = *(dispatch as *mut *const IDispatchVtbl);
        ((*vtbl).get_ids_of_names)(dispatch, &IID_NULL, names.as_ptr(), 1, 0, &mut dispid)
    };
    if hr != S_OK {
        return None;
    }
    Some(dispid)
}

/// 调用 `IDispatch::Invoke`。
fn invoke(
    dispatch: *mut c_void,
    dispid: i32,
    flags: u16,
    args: &mut [Variant],
    named: &mut [i32],
    result: Option<&mut Variant>,
) -> Hresult {
    let mut params = Dispparams {
        rgvarg: if args.is_empty() {
            std::ptr::null_mut()
        } else {
            args.as_mut_ptr()
        },
        rgdispid_named_args: if named.is_empty() {
            std::ptr::null_mut()
        } else {
            named.as_mut_ptr()
        },
        c_args: args.len() as u32,
        c_named_args: named.len() as u32,
    };

    let mut excepinfo: Excepinfo = unsafe { std::mem::zeroed() };
    let mut arg_error: u32 = 0;
    let mut local_result = Variant::empty();
    let result_ptr = if result.is_some() {
        &mut local_result as *mut Variant
    } else {
        std::ptr::null_mut()
    };

    let hr = unsafe {
        let vtbl = *(dispatch as *mut *const IDispatchVtbl);
        ((*vtbl).invoke)(
            dispatch,
            dispid,
            &IID_NULL,
            0,
            flags,
            &params,
            result_ptr,
            &mut excepinfo,
            &mut arg_error,
        )
    };

    if let Some(out) = result {
        *out = local_result;
    }

    hr
}

/// 读属性（`DISPATCH_PROPERTYGET`）。
fn get_prop(dispatch: *mut c_void, name: &str) -> Option<Variant> {
    let dispid = dispid_of(dispatch, name)?;
    let mut result = Variant::empty();
    let hr = invoke(
        dispatch,
        dispid,
        DISPATCH_PROPERTYGET,
        &mut [],
        &mut [],
        Some(&mut result),
    );
    if hr != S_OK {
        return None;
    }
    Some(result)
}

fn get_i4(dispatch: *mut c_void, name: &str) -> Option<i32> {
    get_prop(dispatch, name).map(|variant| variant.as_i4())
}

/// 读对象属性（`VT_DISPATCH` 结果）。返回值需要调用方 `release`。
fn get_dispatch(dispatch: *mut c_void, name: &str) -> Option<*mut c_void> {
    let variant = get_prop(dispatch, name)?;
    if variant.vt != VT_DISPATCH {
        return None;
    }
    let raw = variant.as_pointer();
    if raw.is_null() {
        None
    } else {
        Some(raw)
    }
}

/// 写属性（`DISPATCH_PROPERTYPUT`）。
fn put_prop(dispatch: *mut c_void, name: &str, mut value: Variant) -> Result<(), String> {
    let dispid = dispid_of(dispatch, name).ok_or_else(|| format!("RDP 控件不支持属性 {name}"))?;
    let mut named = [DISPID_PROPERTYPUT];
    let hr = invoke(
        dispatch,
        dispid,
        DISPATCH_PROPERTYPUT,
        std::slice::from_mut(&mut value),
        &mut named,
        None,
    );
    if hr != S_OK {
        return Err(format!("设置 {name} 失败（0x{:08X}）", hr as u32));
    }
    Ok(())
}

fn put_i4(dispatch: *mut c_void, name: &str, value: i32) -> Result<(), String> {
    put_prop(dispatch, name, Variant::i4(value))
}

fn put_bool(dispatch: *mut c_void, name: &str, value: bool) -> Result<(), String> {
    put_prop(dispatch, name, Variant::boolean(value))
}

/// 写字符串属性。BSTR 在 `Invoke` 返回后立即释放。
fn put_string(dispatch: *mut c_void, name: &str, value: &str) -> Result<(), String> {
    let wide = native::wide(value);
    let bstr = unsafe { SysAllocString(wide.as_ptr()) };
    if bstr.is_null() {
        return Err(format!("为属性 {name} 分配 BSTR 失败"));
    }
    let result = put_prop(dispatch, name, Variant::bstr(bstr));
    unsafe { SysFreeString(bstr) };
    result
}

/// 调用无参方法。
fn invoke_method(dispatch: *mut c_void, name: &str) -> Result<(), String> {
    let dispid = dispid_of(dispatch, name).ok_or_else(|| format!("RDP 控件不支持方法 {name}"))?;
    let hr = invoke(dispatch, dispid, DISPATCH_METHOD, &mut [], &mut [], None);
    if hr != S_OK {
        return Err(format!("调用 {name} 失败（0x{:08X}）", hr as u32));
    }
    Ok(())
}

/// 设置 `AdvancedSettings7` 上的布尔项（旧控件可能缺项，失败不致命）。
fn set_advanced_bool(host: &mut Host, name: &str, value: bool) -> Result<(), String> {
    let Some(advanced) = get_dispatch(host.dispatch, "AdvancedSettings7") else {
        return Ok(());
    };
    let result = put_bool(advanced, name, value);
    unsafe { release(advanced) };
    result
}

/// 调用 `IMsRdpExtendedSettings::set_Property`。
fn set_extended_property(dispatch: *mut c_void, name: &str, value: &Variant) -> Result<(), String> {
    let extended = unsafe { query_interface(dispatch, &IID_IMSRDP_EXTENDED_SETTINGS) }
        .ok_or_else(|| "RDP 控件不支持 IMsRdpExtendedSettings".to_string())?;

    let name_wide = native::wide(name);
    let bstr = unsafe { SysAllocString(name_wide.as_ptr()) };
    if bstr.is_null() {
        unsafe { release(extended) };
        return Err("为扩展属性名分配 BSTR 失败".to_string());
    }

    let hr = unsafe {
        let vtbl = *(extended as *mut *const IMsRdpExtendedSettingsVtbl);
        ((*vtbl).set_property)(extended, bstr, value)
    };
    unsafe {
        SysFreeString(bstr);
        release(extended);
    }

    if hr != S_OK {
        return Err(format!("设置扩展属性 {name} 失败（0x{:08X}）", hr as u32));
    }
    Ok(())
}

/// 查询断开原因的可读描述。
fn error_description(dispatch: *mut c_void, reason: i32, extended: i32) -> Option<String> {
    let dispid = dispid_of(dispatch, "GetErrorDescription")?;
    // 参数按逆序入栈：rgvarg[0] 是最后一个形参。
    let mut args = [Variant::i4(extended), Variant::i4(reason)];
    let mut result = Variant::empty();
    let hr = invoke(
        dispatch,
        dispid,
        DISPATCH_METHOD,
        &mut args,
        &mut [],
        Some(&mut result),
    );
    if hr != S_OK {
        return None;
    }

    let text = result.as_string();
    if result.vt == VT_BSTR {
        let raw = result.as_pointer() as *mut u16;
        if !raw.is_null() {
            unsafe { SysFreeString(raw) };
        }
    }
    text
}

/// `IUnknown::QueryInterface`。
unsafe fn query_interface(unknown: *mut c_void, iid: &Guid) -> Option<*mut c_void> {
    if unknown.is_null() {
        return None;
    }
    let mut result: *mut c_void = std::ptr::null_mut();
    let vtbl = *(unknown as *mut *const IDispatchVtbl);
    let hr = ((*vtbl).query_interface)(unknown, iid, &mut result);
    if hr != S_OK || result.is_null() {
        None
    } else {
        Some(result)
    }
}

/// `IUnknown::Release`。
unsafe fn release(unknown: *mut c_void) {
    if unknown.is_null() {
        return;
    }
    let vtbl = *(unknown as *mut *const IDispatchVtbl);
    ((*vtbl).release)(unknown);
}

/// 通过连接点订阅 `IMsTscAxEvents`。
unsafe fn advise_events(
    control: *mut c_void,
    sink: *mut c_void,
    cookie: &mut u32,
) -> Result<(), String> {
    let container = query_interface(control, &IID_ICONNECTION_POINT_CONTAINER)
        .ok_or_else(|| "RDP 控件不支持连接点".to_string())?;

    let mut point: *mut c_void = std::ptr::null_mut();
    let hr = {
        let vtbl = *(container as *mut *const IConnectionPointContainerVtbl);
        ((*vtbl).find_connection_point)(container, &IID_IMSTSCAX_EVENTS, &mut point)
    };
    release(container);

    if hr != S_OK || point.is_null() {
        return Err(format!("找不到 RDP 事件连接点（0x{:08X}）", hr as u32));
    }

    let mut local_cookie: u32 = 0;
    let hr = {
        let vtbl = *(point as *mut *const IConnectionPointVtbl);
        ((*vtbl).advise)(point, sink, &mut local_cookie)
    };
    release(point);

    if hr != S_OK {
        return Err(format!("订阅 RDP 事件失败（0x{:08X}）", hr as u32));
    }

    *cookie = local_cookie;
    Ok(())
}

/// 取消事件订阅。
unsafe fn unadvise_events(control: *mut c_void, cookie: u32) {
    let Some(container) = query_interface(control, &IID_ICONNECTION_POINT_CONTAINER) else {
        return;
    };
    let mut point: *mut c_void = std::ptr::null_mut();
    let hr = {
        let vtbl = *(container as *mut *const IConnectionPointContainerVtbl);
        ((*vtbl).find_connection_point)(container, &IID_IMSTSCAX_EVENTS, &mut point)
    };
    release(container);

    if hr == S_OK && !point.is_null() {
        let vtbl = *(point as *mut *const IConnectionPointVtbl);
        ((*vtbl).unadvise)(point, cookie);
        release(point);
    }
}

// ---------------------------------------------------------------------------
// 事件汇
// ---------------------------------------------------------------------------

/// RDP 控件的事件接收器。
///
/// 手写的 COM 对象：`IDispatch` 形状的 vtable，`QueryInterface` 同时接受
/// `IUnknown` / `IDispatch` / `IMsTscAxEvents`（连接点在 `Advise` 时会按事件 IID 查询，
/// 只认 `IDispatch` 会被拒绝）。
#[repr(C)]
struct EventSink {
    vtbl: *const IDispatchVtbl,
    ref_count: AtomicU32,
    shared: Arc<Mutex<SharedHostState>>,
}

impl EventSink {
    /// 创建一个引用计数为 1 的事件汇。
    fn create(shared: Arc<Mutex<SharedHostState>>) -> *mut EventSink {
        let sink = Box::new(EventSink {
            vtbl: &EVENT_SINK_VTBL,
            ref_count: AtomicU32::new(1),
            shared,
        });
        Box::into_raw(sink)
    }
}

static EVENT_SINK_VTBL: IDispatchVtbl = IDispatchVtbl {
    query_interface: sink_query_interface,
    add_ref: sink_add_ref,
    release: sink_release,
    get_type_info_count: sink_get_type_info_count,
    get_type_info: sink_get_type_info,
    get_ids_of_names: sink_get_ids_of_names,
    invoke: sink_invoke,
};

unsafe extern "system" fn sink_query_interface(
    this: *mut c_void,
    iid: *const Guid,
    result: *mut *mut c_void,
) -> Hresult {
    if iid.is_null() || result.is_null() {
        return E_POINTER;
    }
    let iid = &*iid;
    if *iid == IID_IUNKNOWN || *iid == IID_IDISPATCH || *iid == IID_IMSTSCAX_EVENTS {
        sink_add_ref(this);
        *result = this;
        S_OK
    } else {
        *result = std::ptr::null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn sink_add_ref(this: *mut c_void) -> u32 {
    let sink = &*(this as *const EventSink);
    sink.ref_count.fetch_add(1, Ordering::SeqCst) + 1
}

unsafe extern "system" fn sink_release(this: *mut c_void) -> u32 {
    let sink = &*(this as *const EventSink);
    let remaining = sink.ref_count.fetch_sub(1, Ordering::SeqCst) - 1;
    if remaining == 0 {
        drop(Box::from_raw(this as *mut EventSink));
    }
    remaining
}

unsafe extern "system" fn sink_get_type_info_count(
    _this: *mut c_void,
    count: *mut u32,
) -> Hresult {
    if !count.is_null() {
        *count = 0;
    }
    S_OK
}

unsafe extern "system" fn sink_get_type_info(
    _this: *mut c_void,
    _type_info: u32,
    _lcid: u32,
    result: *mut *mut c_void,
) -> Hresult {
    if !result.is_null() {
        *result = std::ptr::null_mut();
    }
    E_NOINTERFACE
}

unsafe extern "system" fn sink_get_ids_of_names(
    _this: *mut c_void,
    _iid: *const Guid,
    _names: *const *const u16,
    _count: u32,
    _lcid: u32,
    _dispids: *mut i32,
) -> Hresult {
    E_NOINTERFACE
}

unsafe extern "system" fn sink_invoke(
    this: *mut c_void,
    dispid: i32,
    _iid: *const Guid,
    _lcid: u32,
    _flags: u16,
    params: *const Dispparams,
    _result: *mut Variant,
    _excepinfo: *mut Excepinfo,
    _arg_error: *mut u32,
) -> Hresult {
    let sink = &*(this as *const EventSink);

    // 事件参数按 C 约定逆序存放：只有一个参数时取 rgvarg[0]。
    let first_arg = |params: *const Dispparams| -> Option<Variant> {
        if params.is_null() {
            return None;
        }
        let params = &*params;
        if params.c_args == 0 || params.rgvarg.is_null() {
            return None;
        }
        Some(*params.rgvarg)
    };

    let mut state = match sink.shared.lock() {
        Ok(state) => state,
        Err(_) => return S_OK,
    };

    match dispid {
        dispid::ON_CONNECTING | dispid::ON_CONNECTED => {
            state.connected_state = 2;
        }
        dispid::ON_LOGIN_COMPLETE | dispid::ON_AUTO_RECONNECTED => {
            state.connected_state = 1;
            state.login_completed_count = state.login_completed_count.wrapping_add(1);
            state.last_failure = None;
            state.last_diagnostic = None;
        }
        dispid::ON_DISCONNECTED => {
            let reason = first_arg(params).map(|value| value.as_i4()).unwrap_or(0);
            let extended = state
                .last_disconnect
                .map(|(_, extended)| extended)
                .unwrap_or(0);
            state.connected_state = 0;
            state.last_disconnect = Some((reason, extended));
        }
        dispid::ON_FATAL_ERROR => {
            let code = first_arg(params).map(|value| value.as_i4()).unwrap_or(0);
            state.connected_state = 0;
            state.last_failure = Some(ConnectionFailure {
                message: format!("RDP 客户端发生致命错误：{}", fatal_error_text(code)),
                error_code: code,
                extended_error_code: None,
                credential_rejected: false,
            });
        }
        dispid::ON_LOGON_ERROR => {
            let code = first_arg(params).map(|value| value.as_i4()).unwrap_or(0);
            // 这几个码表示登录仍在进行，或控件正在显示可交互选项，不能判定失败。
            let non_terminal = matches!(code, -5 | -4 | -2 | 3);
            let failure = ConnectionFailure {
                message: format!("RDP 登录失败：{}", logon_error_text(code)),
                error_code: code,
                extended_error_code: None,
                credential_rejected: matches!(code, 0 | NTSTATUS_LOGON_FAILURE),
            };
            if non_terminal {
                state.last_diagnostic = Some(failure);
            } else {
                state.connected_state = 0;
                state.last_failure = Some(failure);
            }
        }
        _ => {}
    }

    S_OK
}

/// `OnFatalError` 的文案（与 BGI 一致）。
fn fatal_error_text(code: i32) -> &'static str {
    match code {
        0 => "发生未知错误。",
        1 => "发生内部错误（1）。",
        2 => "内存不足。",
        3 => "无法创建 RDP 窗口。",
        4 => "发生内部错误（2）。",
        5 => "RDP 客户端进入了无效状态。",
        6 => "发生内部错误（4）。",
        7 => "建立客户端连接时发生不可恢复的错误。",
        100 => "Windows 套接字初始化失败。",
        _ => "发生未识别的致命错误。",
    }
}

/// `OnLogonError` 的文案（与 BGI 一致）。
fn logon_error_text(code: i32) -> &'static str {
    match code {
        -7 => "Winlogon 正在显示「拒绝断开现有会话」对话框。",
        -6 => "Winlogon 正在显示「无权限」对话框。",
        -5 => "Winlogon 正在显示会话争用选项。",
        -4 => "Winlogon 正在显示重新连接选项。",
        -3 => "Winlogon 已静默终止登录。",
        -1 => "访问被拒绝。",
        0 => "登录凭据无效。",
        1 => "密码已过期，必须先修改密码。",
        2 => "登录或登录后的处理发生错误。",
        3 => "RDP 客户端正在显示登录警告。",
        x if x == NTSTATUS_LOGON_FAILURE => "用户名或身份验证信息无效。",
        x if x == NTSTATUS_ACCOUNT_RESTRICTION => "身份验证受到用户账户限制。",
        x if x == NTSTATUS_PASSWORD_EXPIRED => "密码已过期，必须先修改密码。",
        _ => "登录阶段发生未识别的错误或事件。",
    }
}

/// 读取控件当前连接状态（0 未连接 / 1 已连接 / 2 正在连接）。
pub fn read_connected_state(shared: &Arc<Mutex<SharedHostState>>) -> i32 {
    shared
        .lock()
        .map(|state| state.connected_state)
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// 原始输入采集（游戏鼠标模式）
// ---------------------------------------------------------------------------

/// 采集物理鼠标的相对位移，供服务转发到子会话。
///
/// 为什么用 Raw Input 而不是 `WM_MOUSEMOVE`：游戏鼠标模式要的是「手移动了多少」，
/// 而光标被窗口边界钳住后 `WM_MOUSEMOVE` 就不再增长；Raw Input 的 `lLastX/lLastY`
/// 是设备级相对位移，不受光标位置与屏幕边界影响。
///
/// 采集窗口是独立的消息窗口（`HWND_MESSAGE`），因为 ATL 承载窗口的 WndProc 不归我们管，
/// `WM_INPUT` 落到它手里会被 `DefWindowProc` 丢掉。
mod raw_mouse {
    use super::*;
    use std::sync::OnceLock;

    const WM_INPUT: u32 = 0x00FF;
    /// `RIDEV_INPUTSINK`：窗口不在前台也能收到输入。
    const RIDEV_INPUTSINK: u32 = 0x0000_0100;
    /// `GetRawInputData` 的 `RID_INPUT`。
    const RID_INPUT: u32 = 0x1000_0003;
    /// `RAWINPUTHEADER.dwType` 的鼠标类型。
    const RIM_TYPEMOUSE: u32 = 0;

    /// `RAWINPUTHEADER` 在 x64 下的大小。
    const RAW_INPUT_HEADER_SIZE: u32 = 24;
    /// `RAWMOUSE.lLastX` 在 `RAWINPUT` 缓冲区里的偏移。
    const OFFSET_LAST_X: usize = 36;
    /// `RAWMOUSE.lLastY` 的偏移。
    const OFFSET_LAST_Y: usize = 40;

    /// `VK_MENU`：按住 Alt 时临时释放光标（与 BGI 一致）。
    const VK_MENU: i32 = 0x12;

/// `RAWMOUSE.usFlags` 在 64 位 `RAWINPUT` 缓冲区里的偏移（头部 24 字节之后）。
const OFFSET_MOUSE_FLAGS: usize = 24;
/// `MOUSE_MOVE_ABSOLUTE`：该样本是绝对坐标，不能当相对位移转发。
const MOUSE_MOVE_ABSOLUTE: u16 = 0x0001;

    /// `HWND_MESSAGE`：消息窗口的父句柄。
    const HWND_MESSAGE: isize = -3;
    /// `ERROR_CLASS_ALREADY_EXISTS`。
    const ERROR_CLASS_ALREADY_EXISTS: u32 = 1410;

    const CLASS_NAME: &str = "MaaPetit.ChildSession.RawMouse";

    type WndProc = unsafe extern "system" fn(Hwnd, u32, usize, isize) -> isize;

    #[repr(C)]
    struct RawInputDevice {
        usage_page: u16,
        usage: u16,
        flags: u32,
        target: Hwnd,
    }

    #[repr(C)]
    struct WndClassW {
        style: u32,
        wnd_proc: Option<WndProc>,
        cls_extra: i32,
        wnd_extra: i32,
        instance: *mut c_void,
        icon: *mut c_void,
        cursor: *mut c_void,
        background: *mut c_void,
        menu_name: *const u16,
        class_name: *const u16,
    }

    extern "system" {
        fn RegisterClassW(class: *const WndClassW) -> u16;
        fn DefWindowProcW(window: Hwnd, message: u32, w_param: usize, l_param: isize) -> isize;
        fn RegisterRawInputDevices(
            devices: *const RawInputDevice,
            count: u32,
            size: u32,
        ) -> i32;
        fn GetRawInputData(
            raw_input: *mut c_void,
            command: u32,
            data: *mut c_void,
            size: *mut u32,
            header_size: u32,
        ) -> u32;
        fn GetLastError() -> u32;
    }

    /// 采集上下文。`WndProc` 是 C 回调，拿不到 `self`，只能走静态表。
    struct Context {
        shared: Arc<Mutex<SharedHostState>>,
        /// Tauri 窗口句柄，用于判断焦点是否在桌面分身上。
        parent: isize,
    }

    fn context() -> &'static Mutex<Option<Context>> {
        static CONTEXT: OnceLock<Mutex<Option<Context>>> = OnceLock::new();
        CONTEXT.get_or_init(|| Mutex::new(None))
    }

    /// 创建采集窗口并注册原始输入。失败时返回空句柄，游戏鼠标模式降级为不转发。
    pub fn create(shared: Arc<Mutex<SharedHostState>>, parent: Hwnd) -> Hwnd {
        if let Ok(mut guard) = context().lock() {
            *guard = Some(Context {
                shared,
                parent: parent as isize,
            });
        }

        unsafe {
            let class_name = native::wide(CLASS_NAME);
            let instance = super::GetModuleHandleW(std::ptr::null());
            let class = WndClassW {
                style: 0,
                wnd_proc: Some(wnd_proc),
                cls_extra: 0,
                wnd_extra: 0,
                instance,
                icon: std::ptr::null_mut(),
                cursor: std::ptr::null_mut(),
                background: std::ptr::null_mut(),
                menu_name: std::ptr::null(),
                class_name: class_name.as_ptr(),
            };

            if RegisterClassW(&class) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
                log::warn!("child_session: 注册原始输入窗口类失败，游戏鼠标模式不可用");
                return std::ptr::null_mut();
            }

            let window = super::CreateWindowExW(
                0,
                class_name.as_ptr(),
                class_name.as_ptr(),
                0, // 消息窗口不需要任何样式
                0,
                0,
                0,
                0,
                HWND_MESSAGE as Hwnd,
                std::ptr::null_mut(),
                instance,
                std::ptr::null_mut(),
            );
            if window.is_null() {
                log::warn!("child_session: 创建原始输入窗口失败，游戏鼠标模式不可用");
                return std::ptr::null_mut();
            }

            let device = RawInputDevice {
                usage_page: 0x01, // Generic Desktop Controls
                usage: 0x02,      // Mouse
                flags: RIDEV_INPUTSINK,
                target: window,
            };
            if RegisterRawInputDevices(
                &device,
                1,
                std::mem::size_of::<RawInputDevice>() as u32,
            ) == 0
            {
                log::warn!("child_session: 注册原始输入设备失败，游戏鼠标模式不可用");
                super::DestroyWindow(window);
                return std::ptr::null_mut();
            }

            window
        }
    }

    /// 销毁采集窗口。
    pub fn destroy(window: Hwnd) {
        unsafe {
            super::DestroyWindow(window);
        }
        if let Ok(mut guard) = context().lock() {
            *guard = None;
        }
    }

    unsafe extern "system" fn wnd_proc(
        window: Hwnd,
        message: u32,
        w_param: usize,
        l_param: isize,
    ) -> isize {
        if message == WM_INPUT {
            accumulate(l_param);
        }
        DefWindowProcW(window, message, w_param, l_param)
    }

    /// 读一条原始输入并累加位移。
    fn accumulate(raw_handle: isize) {
        if raw_handle == 0 {
            return;
        }

        // 64 字节足够放下一个鼠标 RAWINPUT；按字节读偏移，避免再声明一整套联合体。
        let mut buffer = [0u8; 64];
        let mut size = buffer.len() as u32;
        let read = unsafe {
            GetRawInputData(
                raw_handle as *mut c_void,
                RID_INPUT,
                buffer.as_mut_ptr() as *mut c_void,
                &mut size,
                RAW_INPUT_HEADER_SIZE,
            )
        };
        if read == u32::MAX || read == 0 {
            return;
        }

        let input_type = u32::from_le_bytes([buffer[0], buffer[1], buffer[2], buffer[3]]);
        if input_type != RIM_TYPEMOUSE {
            return;
        }

        let last_x = i32::from_le_bytes([
            buffer[OFFSET_LAST_X],
            buffer[OFFSET_LAST_X + 1],
            buffer[OFFSET_LAST_X + 2],
            buffer[OFFSET_LAST_X + 3],
        ]);
        let last_y = i32::from_le_bytes([
            buffer[OFFSET_LAST_Y],
            buffer[OFFSET_LAST_Y + 1],
            buffer[OFFSET_LAST_Y + 2],
            buffer[OFFSET_LAST_Y + 3],
        ]);
        // 绝对坐标（`MOUSE_MOVE_ABSOLUTE`）不是相对位移，转发出去会让视角瞬间跳飞。
        let flags = u16::from_le_bytes([buffer[OFFSET_MOUSE_FLAGS], buffer[OFFSET_MOUSE_FLAGS + 1]]);
        if flags & MOUSE_MOVE_ABSOLUTE != 0 {
            return;
        }

        if last_x == 0 && last_y == 0 {
            return;
        }

        // 用 match 而不是 let-else：let-else 里的临时 `LockResult` 会活到函数末尾，
        // 让 `guard` 的借用活不过它（E0597）。
        let guard = match context().lock() {
            Ok(guard) => guard,
            Err(_) => return,
        };
        let Some(context) = guard.as_ref() else {
            return;
        };

        // 只有桌面分身窗口在前台、且用户没有按住 Alt 时才转发：
        // 与 BGI 一致，按住 Alt 可以临时把光标交还本机。
        if native::foreground_window() as isize != context.parent {
            return;
        }
        if native::is_key_down(VK_MENU) {
            return;
        }

        // 用 match 取出 guard 而不是 `if let Ok(..)`：后者创建的临时 `LockResult`
        // 会活到作用域末尾、比 `guard` 死得晚，触发 E0597。
        let mut state = match context.shared.lock() {
            Ok(state) => state,
            Err(_) => return,
        };
        if !state.mouse_enabled {
            return;
        }
        // 与 BGI 一致：方向反转时先把已累积的旧批次发出去，否则 8ms 内的左右抖动
        // 会互相抵消，视角丢步。
        let (acc_x, acc_y) = state.mouse_accum;
        let mut flush: Option<(i32, i32)> = None;
        if acc_x != 0 || acc_y != 0 {
            let reversed = (acc_x > 0 && last_x < 0)
                || (acc_x < 0 && last_x > 0)
                || (acc_y > 0 && last_y < 0)
                || (acc_y < 0 && last_y > 0);
            if reversed {
                flush = Some((acc_x, acc_y));
                state.mouse_accum = (0, 0);
            }
        }
        state.mouse_accum.0 = state.mouse_accum.0.saturating_add(last_x);
        state.mouse_accum.1 = state.mouse_accum.1.saturating_add(last_y);
        drop(state);
        if let Some((dx, dy)) = flush {
            ipc::send_mouse_move(dx, dy);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `VARIANT` / `DISPPARAMS` 的尺寸必须与 C 定义一致，否则 `Invoke` 参数整体错位。
    #[test]
    fn com_layout_is_c_compatible() {
        assert_eq!(std::mem::size_of::<Variant>(), 24);
        assert_eq!(std::mem::size_of::<Dispparams>(), 24);
        assert_eq!(std::mem::size_of::<Guid>(), 16);
    }

    /// 布尔与整数的存取要能往返。
    #[test]
    fn variant_round_trip() {
        assert_eq!(Variant::i4(3389).as_i4(), 3389);
        assert!(Variant::boolean(true).as_bool());
        assert!(!Variant::boolean(false).as_bool());
        assert_eq!(
            Variant::boolean(true).data[..2],
            VARIANT_TRUE.to_le_bytes()
        );
    }

    /// 错误码常量必须落在正确的 HRESULT 上。
    #[test]
    fn hresult_constants() {
        assert_eq!(E_NOINTERFACE as u32, 0x8000_4002);
        assert_eq!(CLASS_E_CLASSNOTAVAILABLE as u32, 0x8004_0111);
        assert_eq!(NTSTATUS_LOGON_FAILURE as u32, 0xC000_006D);
    }

    /// 手写 vtable 的字段数必须与 IDL 一致。
    ///
    /// 这类错误编译器不会报：多一个/少一个方法只会让后续方法的槽位整体错位，
    /// 运行期表现为「设了密码但登录仍弹框」「Win+D 发不出去」这类怪现象。
    /// 这里用「vtable 大小 = 函数指针个数 × 指针宽度」把它们钉死。
    #[test]
    fn vtable_sizes_match_idl() {
        let pointer = std::mem::size_of::<usize>();

        // IDispatch：IUnknown(3) + GetTypeInfoCount/GetTypeInfo/GetIDsOfNames/Invoke(4)
        assert_eq!(std::mem::size_of::<IDispatchVtbl>(), 7 * pointer);

        // IConnectionPointContainer：IUnknown(3) + 2 个方法
        assert_eq!(
            std::mem::size_of::<IConnectionPointContainerVtbl>(),
            5 * pointer
        );

        // IConnectionPoint：IUnknown(3) + 5 个方法
        assert_eq!(std::mem::size_of::<IConnectionPointVtbl>(), 8 * pointer);

        // IMsRdpExtendedSettings：IUnknown(3) + set_Property/get_Property(2)
        assert_eq!(
            std::mem::size_of::<IMsRdpExtendedSettingsVtbl>(),
            5 * pointer
        );

        // IMsRdpClientNonScriptable：IUnknown(3) + 12 个方法（写到 SendKeys 为止）
        assert_eq!(
            std::mem::size_of::<IMsRdpClientNonScriptableVtbl>(),
            15 * pointer
        );
    }
}
