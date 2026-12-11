# 桌面分身（Child Session）

桌面分身把游戏跑进本机的第二个 Windows 登录会话，主界面的桌面分身窗口只负责显示画面与遥控。这样自动化在分身里执行时，本机的鼠标键盘不被借用、游戏窗口不抢焦点，用户可以照常使用电脑。

本功能复刻自 [better-genshin-impact](https://github.com/babalae/better-genshin-impact)（下称 BGI）的 `ChildSession` 模块。行为、界面文案与错误处理尽量与上游一致，便于两边同步维护。

## 运行原理

```text
根实例（用户当前会话）
├─ 桌面分身窗口：atl.dll 的 AtlAxWin100 承载 RDP ActiveX，显示子会话画面
├─ 命名管道：接收分身实例的注册与心跳
└─ 计划任务（临时）：以当前用户 + 最高权限 + InteractiveToken 启动分身实例

子会话（Windows Child Session）
└─ 分身实例：MaaPetit --child-session，截图、识别、输入、任务执行全部在这里
```

三件事缺一不可：

1. **Child Session 接口**：`wtsapi32` 的 `WTSEnableChildSessions`，Windows 10 1803 起提供。启用后系统允许本机通过 RDP 回环建立第二个会话。
2. **远程桌面服务（TermService）**：子会话由它创建。服务被禁用、停止，或 `termsrv.dll` 被第三方多用户补丁接管，都会让连接失败。
3. **RDP 客户端控件的 `ConnectToChildSession` 扩展属性**：普通 `mstsc.exe` 连 `localhost` 会抢当前会话，只有带这个属性的客户端才会新建子会话并回环渲染画面。这也是必须用 ActiveX 而不是外部 RDP 客户端的原因。

## 与 BGI 的对应关系

| 本仓库 | BGI |
| --- | --- |
| `client/src-tauri/src/child_session/native.rs` | `Service/ChildSession/ChildSessionNativeMethods.cs` |
| `client/src-tauri/src/child_session/service_native.rs` | `Service/ChildSession/ChildSessionServiceNativeMethods.cs` |
| `client/src-tauri/src/child_session/rdp_host.rs` | `View/Controls/ChildSession/RdpActiveXHost.cs` |
| `client/src-tauri/src/child_session/launcher.rs` | `Service/ChildSession/ChildSessionProcessLauncher.cs` |
| `client/src-tauri/src/child_session/credential.rs` | `Service/ChildSession/ChildSessionCredentialStore.cs` |
| `client/src-tauri/src/child_session/environment.rs` | `Service/ChildSession/ChildSessionEnvironmentCheck.cs` |
| `client/src-tauri/src/child_session/fixer.rs` | `Service/ChildSession/ChildSessionEnvironmentFixer.cs` |
| `client/src-tauri/src/child_session/ipc.rs` | `Service/Instance/*` 与 `Docs/design/multi-instance-ipc.md` |
| `client/src-tauri/src/child_session/mod.rs` | `Service/ChildSession/ChildSessionService.cs` |
| `client/src-tauri/src/commands/child_session.rs` | `ViewModel/Windows/ChildSessionWindowViewModel.cs` 的命令部分 |
| `client/src/components/ChildSessionApp.tsx` | `View/Windows/ChildSessionWindow.xaml` |
| `client/src/components/ChildSessionDiagnosticsApp.tsx` | `View/Windows/ChildSessionDiagnosticsWindow.xaml` |

### 有意为之的差异

- **控件 CLSID 回退链**：BGI 固定用 `MsRdpClient10`。实测部分 Windows 10 LTSC 镜像上该类未注册（`CLASS_E_CLASSNOTAVAILABLE`），这里按 `MsRdpClient10` → `9` → `7` → `MsTscAxNotSafeForScripting` 依次尝试。
- **子实例开关**：BGI 用 `--instance childSession`；MaaPetit 的 `--instance <实例名>` 已被自启动任务预设占用，因此分身实例用独立开关 `--child-session`。
- **IPC 协议**：只保留五种消息（`hello` / `status` / `ping` / `shutdown` / `mouseMove`），用行分隔 JSON 而不是 BGI 的二进制分帧。其中 `mouseMove` 承载游戏鼠标模式的相对位移，只在根实例采集到位移时下发。BGI 协议里与桌面分身无关的部分（WebView 单播、跨实例任务下发）没有复刻。
- **登录密码输入**：BGI 用 `CredUIPromptForWindowsCredentials` 弹系统对话框；这里用应用内的输入框，写入同一个 Windows 凭据管理器。
- **服务状态的显示值**：BGI 的「未触发」摘要直接显示英文枚举（`启动类型：Manual`、`运行状态：Stopped`）；这里显示中文（手动 / 已停止）。判定逻辑不看这些字符串，只看注册表 `Start` 与 `dwCurrentState` 的数值，所以两边行为一致，只是文案不同。
- **关键词表**：与 BGI 的 15 个特征词逐字对齐（含 `autoupdate.bat`，它对应改名后仍指向 RDP Wrapper Autoupdate 的任务），单测 `tool_keywords_match_upstream` 会在有人改动这张表时拦住。

## 同步上游更新

上游改动集中在少数几个文件，同步时按下面的流程走，不要重新通读整个仓库。

1. 本地保留一份 BGI 的 partial clone（放在仓库外，例如 `E:\bot\fork_MaaPetit\_ref\bgi`）：

```powershell
git clone --filter=blob:none --no-checkout https://github.com/babalae/better-genshin-impact.git bgi
cd bgi
git config http.sslBackend openssl   # 本机 schannel 握手失败时必做
git sparse-checkout init --no-cone
git sparse-checkout set "/BetterGenshinImpact/**/*.cs" "/BetterGenshinImpact/**/*.xaml" "/Test/**/*.cs" "/Docs/**/*.md"
git checkout
```

2. 记录当前锚点（本功能首次落地时对齐的提交）：

```text
5d99958ea5c985605798c173b10802345aa5ee12
```

> [!IMPORTANT]
> 锚点取自上游的 `refactor/20260930` 分支，同步时以该分支为准。上游 `main` 在这个模块上更旧（2026-12-10 比对：`Service/ChildSession` 下 `main` 少 51 行、多 8 行），从 `main` 取会拿到过时的实现。

3. 用脚本列出锚点之后动过桌面分身相关文件的提交（脚本里带文件映射表，缺 clone 时加 `-Clone` 自动建）：

```powershell
pwsh scripts/sync_bgi_child_session.ps1
pwsh scripts/sync_bgi_child_session.ps1 -Anchor 4118e28      # 看某个更早的锚点以来改了什么
pwsh scripts/sync_bgi_child_session.ps1 -RefRoot D:\ref\bgi -Clone
```

脚本默认在「仓库上一级 `_ref\bgi`」与「仓库内 `_ref\bgi`」两个位置找克隆。

4. 逐条看差异，按上表找到对应的 Rust 文件改动，并同步更新本页的锚点。

> [!TIP]
> 只改界面文案的提交可以直接照抄到 `client/src/i18n/locales/*.ts` 的 `childSession` 段；改判定逻辑的提交必须同时核对 `environment.rs` 与 `fixer.rs`，两边行为要一起变。

## 诊断与修复的安全边界

诊断面板的 10 项检查里，`hello-only` 只展示 `DevicePasswordLessBuildVersion` 的原始值，任何机器上都不触发。其余 9 项与 BGI 一致。

修复动作的硬约束：

- 改前备份、改后回读；写入成功不等于生效。
- 重启远程桌面服务前先确认没有活动分身会话，否则会把里面的程序一起关掉。
- 依赖服务只追加不覆盖；整表替换时把 `DependOnGroup` 以 `+组名` 带回。
- `termsrv.dll` 的完整性只认 `sfc /verifyfile` 的退出码，不比哈希、不比版本、不验签名（该文件只有目录签名）。
- 绝不杀 `sfc`：`/verifyfile` 超时可以结束（只读校验），`/scanfile` 超时只能放弃等待，否则修复会转成「重启后执行」。

## 首次编译的高风险点

本模块是在没有 Rust 工具链的机器上写的，下面这些位置最可能因 API 形状不符而在第一次 `cargo check` 时报错。按风险从高到低排列，并给出对应写法。

1. **`launcher.rs`（唯一依赖 `windows` crate 生成绑定的文件）**。这里用到 `Win32::System::TaskScheduler`：
   - `CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)` 取 `ITaskService`；
   - `RegisterTaskDefinition(path, &definition, flags, user, password, logon_type, sddl)` 的 `BSTR` / `VARIANT` 参数在 0.61 里是 `&BSTR` 与 `&VARIANT`，密码位传空 `BSTR`；
   - `RunEx(params, flags, session_id, user)` 的 `flags` 是 `i32`，会话号是 `i32`；
   - `VARIANT_BOOL::from(bool)` 用于 `SetEnabled` 一类开关。

   如果这些签名对不上，改动应集中在本文件内，不要动其它模块：把失败的调用换成手写 vtable（与 `rdp_host.rs` 同样的做法）即可，不需要整体重写。

   调用面已经刻意收敛到「能跑起来」的最小集合：只有 `ITaskService::{Connect, GetFolder, NewTask}`、`ITaskDefinition::{Principal, Actions}`、`IPrincipal::{SetUserId, SetLogonType, SetRunLevel}`、`IActionCollection::Create`、`IExecAction::{SetPath, SetArguments, SetWorkingDirectory}`、`IFolder::{RegisterTaskDefinition, DeleteTask}`、`IRegisteredTask::RunEx` 共 15 处。注册信息（作者/描述）与任务设置（隐藏、电池开关、执行时限）对一个「注册后立刻删除」的临时任务没有意义，刻意不调用；`TASK_CREATE` 也用字面量 `2` 而不是枚举。

2. **`rdp_host.rs` 的手写 COM**。只依赖 C ABI，理论上不会因 crate 版本变化而失效，但要注意：
   - `static EVENT_SINK_VTBL` 的初始化要求函数项类型与 `IDispatchVtbl` 字段完全一致（都是 `unsafe extern "system" fn`）；
   - `std::mem::transmute` 把 `GetProcAddress` 的返回值转成 `AtlAxWinInitFn` / `AtlAxGetControlFn`，两者签名必须逐字匹配；
   - `const _: () = assert!(size_of::<Variant>() == 24);` 在 x64 下必须成立，换成 32 位目标会直接编译失败（本模块只支持 x64）。

3. **`mod.rs` 的 `&'static Service`**。服务是 `OnceLock<Service>` 全局单例，`start_ticker` / `start_mouse_flusher` 的接收者是 `&'static self`；`AppHandle` 需要 `Send + Sync`（Tauri 2 满足）。

4. **`commands/child_session.rs` 的退出确认框**。用的是 `tauri_plugin_dialog::{DialogExt, MessageDialogButtons}`：`app.dialog().message(..).title(..).buttons(OkCancel).show(|confirmed: bool| {..})`。若插件版本的 `show` 回调签名不同，改成 `blocking_show()` 并同步调整调用点。

5. **`environment.rs` / `fixer.rs` 的子进程调用**。需要 `use std::os::windows::process::CommandExt;` 才能用 `.creation_flags(CREATE_NO_WINDOW)`；`std::path::absolute` 需要 Rust 1.79 以上（本仓 `rust-toolchain.toml` 固定 1.99，没问题）。

6. **`ipc.rs` 的句柄托管**。`File::from_raw_handle` 需要 `std::os::windows::io::{FromRawHandle, RawHandle}`；管道句柄交给 `File` 托管后不要再手工 `CloseHandle`。客户端侧用 `OpenOptions::open(r"\\.\pipe\<名字>")` 直接开设备路径是可行的：该路径以 `\\` 开头，Rust 的路径规范化会按 UNC 处理并原样传给 `CreateFileW`，不会被拼上当前目录。服务端用 `PIPE_ACCESS_DUPLEX | PIPE_REJECT_REMOTE_CLIENTS` 打开，拒绝远程客户端冒充；管道名里的用户 SID 只是防串扰，真正的访问控制来自创建进程的默认安全描述符。

> [!TIP]
> 先跑 `cargo test -p mxu child_session`：29 个纯逻辑用例不需要管理员权限、不碰注册表与系统服务，能一次把「编译是否通过」和「判定逻辑是否正确」都验掉。需要提权的只有 `environment` 里读 `sfc` 与扫描计划任务的那几条路径。

## 拿到工具链后的验证顺序

1. `cargo test -p mxu child_session`：33 个纯逻辑用例，不需要管理员权限、不碰注册表与系统服务，一次跑完既验编译又验判定逻辑。
2. `cargo check --locked`：首次全量编译。报错按上面「首次编译的高风险点」逐条对照，`launcher.rs` 的问题改动应限制在该文件内。
3. `cargo clippy -p mxu -- -D warnings`（可选）：主要看 `unsafe` 块的注释是否齐全。
4. 真机功能验证（需要管理员权限与 Windows 10 1803 以上）：
   - 打开桌面分身 → 启动并连接，确认出现子会话画面，状态串里出现会话号；
   - 在分身里跑一次任务，确认本机鼠标键盘与当前桌面不受影响；
   - 观看模式下确认键鼠不进入分身；关闭观看模式后 Win+D / Win+Tab 能发出去；
   - 切换「系统组合键发送到桌面分身」与声音，确认 RDP 自动重连后设置生效；
   - 游戏鼠标模式下确认视角跟手，按住 Alt 时本机光标恢复控制；
   - 关闭桌面分身，确认子会话已注销（`query session` 里看不到该会话）；
   - 打开诊断面板，确认 10 项都有结论，且 `termsrv.dll` 一项能给出「与系统组件库一致」。

## 已知限制

- 子会话与根会话**共享同一个用户配置目录**（Windows 的用户配置文件按账户加载，不按会话）。任何假设「同一份数据同一时刻只有一个进程」的应用跨会话同时打开都可能损坏数据：Chromium 系浏览器最典型，跨会话看不到对方的单实例窗口，会同时读写同一份 `Preferences`/cookies，表现为**扩展被禁用、cookies 丢失**。这是多会话共享 profile 的固有行为，与本模块的实现无关；规避方式见使用手册的常见问题。
- 仅支持 Windows 10 1803 及以上。
- 分身实例与根实例共用同一份配置文件，退出根实例前应先关闭分身。
- 游戏鼠标模式的位移链路是「Raw Input 采集 → 命名管道 → 子会话 `SendInput` 相对位移」。它与 BGI 的差别在于没有接管光标隐藏：BGI 在游戏鼠标模式下会隐藏本机光标，这里仍然显示，按住 Alt 可临时停止转发。
