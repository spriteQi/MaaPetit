//! 桌面分身：环境修复。
//!
//! 对应 BGI 的 `BetterGenshinImpact/Service/ChildSession/ChildSessionEnvironmentFixer.cs`。
//!
//! 三条硬规矩，改代码时别绕开：
//!
//! 1. **改前备份、改后回读**：写入成功不等于生效，SCM 内存里的旧配置可能还在。
//! 2. **重启服务前确认没有活动分身**：`WTSGetChildSessionId` 还在就说明子会话里有程序在跑，
//!    重启 TermService 会把里面的东西一起关掉。
//! 3. **绝不杀 sfc**：`sfc /verifyfile` 是只读校验，超时可以结束；`sfc /scanfile` 超时只能放弃等待，
//!    杀掉会让修复转成「重启后执行」，用户下次开机会被强制修复。

#![allow(non_snake_case)]

use std::path::{Path, PathBuf};
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use super::environment::{self, ids, PersistenceHit, PersistenceKind, Severity};
use super::native;
use super::service_native;

/// 修复结果。
#[derive(Debug, Clone)]
pub struct FixResult {
    pub success: bool,
    pub message: String,
}

impl FixResult {
    fn ok(message: impl Into<String>) -> Self {
        Self {
            success: true,
            message: message.into(),
        }
    }

    fn fail(message: impl Into<String>) -> Self {
        Self {
            success: false,
            message: message.into(),
        }
    }
}

/// 合并「顺带清理了持久化项」的结果：成功取与，消息用单个空格连接。
fn append_note(result: FixResult, note: Option<FixResult>) -> FixResult {
    match note {
        None => result,
        Some(note) => FixResult {
            success: result.success && note.success,
            message: format!("{} {}", result.message, note.message).trim().to_string(),
        },
    }
}

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

extern "system" {
    fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
}

/// `%SystemRoot%\System32`。
fn system_directory() -> PathBuf {
    let mut buffer = [0u16; 260];
    let len = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) };
    if len == 0 {
        return PathBuf::from("C:\\Windows\\System32");
    }
    PathBuf::from(String::from_utf16_lossy(&buffer[..len as usize]))
}

fn timestamp() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn compact_timestamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// 执行修复。
///
/// `backup_root` 由调用方给出（应用数据目录下的 `ChildSessionBackup`），
/// 避免本模块反向依赖命令层。
pub fn fix(issue_id: &str, backup_root: &Path) -> FixResult {
    match issue_id {
        ids::TERMSERVICE_STOPPED => fix_term_service_stopped(),
        ids::TERMSERVICE_DISABLED => fix_term_service_disabled(),
        ids::RDP_DISABLED => fix_rdp_disabled(),
        ids::RDP_WRAPPER | ids::TERMSERVICE_DLL_TYPE => fix_service_dll(backup_root),
        ids::TERMSERVICE_KEY_BROKEN => fix_service_key(backup_root),
        ids::RDP_TOOL_PERSISTENCE => fix_tool_persistence(backup_root),
        ids::TERMSRV_DLL_TAMPERED => fix_termsrv_dll(backup_root),
        _ => FixResult::fail("这个问题没有提供自动修复，请按展开后的说明手动处理。"),
    }
}

/// 修复前的确认文案。
pub fn fix_hint(issue_id: &str) -> &'static str {
    environment::fix_hint(issue_id)
}

// ---------------------------------------------------------------------------
// 服务状态类修复
// ---------------------------------------------------------------------------

fn fix_term_service_stopped() -> FixResult {
    match service_native::try_start(service_native::TERM_SERVICE) {
        Ok(()) => FixResult::ok("远程桌面服务已启动。"),
        Err(error) => FixResult::fail(error),
    }
}

fn fix_term_service_disabled() -> FixResult {
    if let Err(error) = service_native::try_set_start_type_to_manual(service_native::TERM_SERVICE) {
        return FixResult::fail(error);
    }

    match service_native::try_start(service_native::TERM_SERVICE) {
        Ok(()) => FixResult::ok("TermService 启动类型已改为「手动」并已启动。"),
        Err(error) => FixResult::fail(format!("启动类型已改为「手动」，但{error}")),
    }
}

fn fix_rdp_disabled() -> FixResult {
    // 组策略下发的值改本机注册表会被覆盖，直接拒绝并给出正确入口。
    if native::reg_read_dword(
        "SOFTWARE\\Policies\\Microsoft\\Windows NT\\Terminal Services",
        "fDenyTSConnections",
    )
    .is_some()
    {
        return FixResult::fail(
            "该设置由组策略下发，改本机注册表会被覆盖。请改用 gpedit.msc 或联系管理员。",
        );
    }

    if let Err(error) = native::reg_write_dword(
        "SYSTEM\\CurrentControlSet\\Control\\Terminal Server",
        "fDenyTSConnections",
        0,
    ) {
        return FixResult::fail(error);
    }

    // 写入成功不等于生效，必须回读。
    if native::reg_read_dword(
        "SYSTEM\\CurrentControlSet\\Control\\Terminal Server",
        "fDenyTSConnections",
    ) != Some(0)
    {
        return FixResult::fail("注册表写入后回读不是 0，修复未生效。");
    }

    match service_native::restart_term_service() {
        Ok(()) => FixResult::ok(
            "已开启远程桌面并重启服务。如果正在使用分身，需要重新点一次「启动」。",
        ),
        Err(error) => FixResult::fail(format!("注册表已改回 0，但{error}")),
    }
}

// ---------------------------------------------------------------------------
// ServiceDll 与 服务键
// ---------------------------------------------------------------------------

fn fix_service_dll(backup_root: &Path) -> FixResult {
    let entry = environment::service_dll_entry();
    if entry.unreadable {
        return FixResult::fail(
            "无法读取 TermService 的 Parameters 键（权限不足）。请以管理员身份运行后再试。",
        );
    }

    let hijacked = environment::is_service_dll_hijacked(entry.value.as_deref());
    let empty_value = entry.exists
        && entry
            .value
            .as_deref()
            .map(|value| value.trim().is_empty())
            .unwrap_or(false);
    let type_broken = !entry.exists || empty_value || entry.kind != Some(native::REG_EXPAND_SZ);

    if !hijacked && !type_broken {
        return FixResult::ok("ServiceDll 已指向原生模块且类型正确，无需修复。");
    }

    // 备份原值（失败只记日志，不阻断修复）。
    let backup_path = write_backup(
        backup_root,
        "child-session-service-dll-backup.txt",
        &match (entry.exists, entry.value.as_deref(), entry.kind) {
            (true, Some(value), Some(kind)) => {
                format!("{}\r\nValue={value}\r\nKind={kind}", timestamp())
            }
            _ => format!("{}\r\n<值不存在>", timestamp()),
        },
    );

    // 写回原生路径：用绝对路径，不用 %SystemRoot%（服务加载时未必展开）。
    let native_dll = environment::termsrv_path();
    if let Err(error) = native::reg_write_expand_string(
        "SYSTEM\\CurrentControlSet\\Services\\TermService\\Parameters",
        "ServiceDll",
        &native_dll.display().to_string(),
    ) {
        return FixResult::fail(error);
    }

    let after = environment::service_dll_entry();
    let after_ok = after.exists
        && after.kind == Some(native::REG_EXPAND_SZ)
        && after
            .value
            .as_deref()
            .map(|value| !value.trim().is_empty())
            .unwrap_or(false)
        && !environment::is_service_dll_hijacked(after.value.as_deref());
    if !after_ok {
        return FixResult::fail("注册表写入后回读仍是旧值，修复未生效。");
    }

    // 先把开机自启项断掉，再重启服务：否则重启后补丁会立刻被写回来。
    let persistence = if environment::tool_persistence_hits(false).hits.is_empty() {
        None
    } else {
        Some(fix_tool_persistence(backup_root))
    };

    let restart = service_native::restart_term_service();
    let base = match restart {
        Ok(()) => FixResult::ok(
            "已还原为原生 termsrv.dll 并重启远程桌面服务。注意：多用户并发远程桌面的能力已随之失效。",
        ),
        Err(error) => FixResult::fail(format!("ServiceDll 已还原，但{error}")),
    };

    let base = match backup_path {
        Some(path) => FixResult {
            success: base.success,
            message: format!("{}原值已备份到 {}。", base.message, path.display()),
        },
        None => base,
    };

    append_note(base, persistence)
}

fn fix_service_key(backup_root: &Path) -> FixResult {
    let deviations = environment::service_key_deviations();
    if deviations.is_empty() {
        return FixResult::ok("服务键字段都正常，无需修复。");
    }

    let mut backup_text = timestamp();
    for deviation in &deviations {
        backup_text.push_str(&format!(
            "\r\n{}: {}  ->  {}",
            deviation.field, deviation.current, deviation.expected
        ));
    }
    let backup_path = write_backup(
        backup_root,
        "child-session-termservice-key-backup.txt",
        &backup_text,
    );

    let mut failures: Vec<&str> = Vec::new();
    let mut needs_reboot = false;

    for deviation in &deviations {
        let mut ok = true;
        match deviation.field {
            // SCM 改不动时走注册表退路：那条路算「成功但要重启」，不是失败。
            "ImagePath" => match set_service_image_path() {
                ServiceFieldOutcome::Scm => {}
                ServiceFieldOutcome::RegistryNeedsReboot => needs_reboot = true,
                ServiceFieldOutcome::Failed => ok = false,
            },
            "ObjectName" => match set_service_object_name() {
                ServiceFieldOutcome::Scm => {}
                ServiceFieldOutcome::RegistryNeedsReboot => needs_reboot = true,
                ServiceFieldOutcome::Failed => ok = false,
            },
            "DependOnService" => ok = set_service_dependencies().is_ok(),
            _ => {}
        }
        if !ok {
            failures.push(deviation.field);
        }
    }

    if !failures.is_empty() {
        return FixResult::fail(format!("以下字段恢复失败：{}。", failures.join("、")));
    }

    match service_native::restart_term_service() {
        Ok(()) => {
            let mut message =
                String::from("TermService 服务键已恢复默认值（依赖只做了追加）。");
            if needs_reboot {
                message.push_str(
                    "其中部分字段是通过注册表写入的，需要重启电脑后服务才会读取新配置。",
                );
            }
            if let Some(path) = backup_path {
                message.push_str(&format!("原值已备份到 {}。", path.display()));
            }
            FixResult::ok(message)
        }
        Err(error) => FixResult::fail(format!("服务键已恢复，但{error}")),
    }
}

/// 服务字段的恢复结果。
///
/// 注册表退路是**成功**（只是要重启才生效），不能和「失败」混在一个 `bool` 里：
/// 混在一起会让一次成功的修复被报成「以下字段恢复失败」。
enum ServiceFieldOutcome {
    /// 通过 SCM 改成功，立即生效。
    Scm,
    /// SCM 拒绝，改走注册表；要重启电脑后服务才会读到。
    RegistryNeedsReboot,
    /// 两条路都失败。
    Failed,
}

/// 通过 SCM 设置 ImagePath；SCM 拒绝时回退注册表。
fn set_service_image_path() -> ServiceFieldOutcome {
    let binary_path = format!("{} -k NetworkService", system_directory().join("svchost.exe").display());
    if service_native::try_change_service_config(
        service_native::TERM_SERVICE,
        Some(&binary_path),
        None,
        None,
    )
    .is_ok()
    {
        return ServiceFieldOutcome::Scm;
    }

    // 注册表退路写带环境变量的字面量（与 SCM 那条的写法不同，别统一）。
    match native::reg_write_expand_string(
        "SYSTEM\\CurrentControlSet\\Services\\TermService",
        "ImagePath",
        "%SystemRoot%\\System32\\svchost.exe -k NetworkService",
    ) {
        Ok(()) => ServiceFieldOutcome::RegistryNeedsReboot,
        Err(error) => {
            log::warn!("child_session: 写 ImagePath 失败：{error}");
            ServiceFieldOutcome::Failed
        }
    }
}

/// 通过 SCM 设置运行账户；失败时回退注册表。
fn set_service_object_name() -> ServiceFieldOutcome {
    if service_native::try_change_service_config(
        service_native::TERM_SERVICE,
        None,
        Some("NT AUTHORITY\\NetworkService"),
        None,
    )
    .is_ok()
    {
        return ServiceFieldOutcome::Scm;
    }

    match native::reg_write_expand_string(
        "SYSTEM\\CurrentControlSet\\Services\\TermService",
        "ObjectName",
        "NT AUTHORITY\\NetworkService",
    ) {
        Ok(()) => ServiceFieldOutcome::RegistryNeedsReboot,
        Err(error) => {
            log::warn!("child_session: 写 ObjectName 失败：{error}");
            ServiceFieldOutcome::Failed
        }
    }
}

/// 恢复依赖服务：只追加，不删除本机已有的依赖；组依赖以 `+组名` 带回。
fn set_service_dependencies() -> Result<(), String> {
    let mut merged = native::reg_read_multi_sz(
        "SYSTEM\\CurrentControlSet\\Services\\TermService",
        "DependOnService",
    )
    .unwrap_or_default();

    // DependOnGroup 是组依赖，整表替换时必须带上，否则服务会少等一批依赖。
    let groups = native::reg_read_multi_sz(
        "SYSTEM\\CurrentControlSet\\Services\\TermService",
        "DependOnGroup",
    )
    .unwrap_or_default();
    for group in groups {
        let token = format!("+{}", group.trim_start_matches('+'));
        if !merged.iter().any(|item| item.eq_ignore_ascii_case(&token)) {
            merged.push(token);
        }
    }

    ensure_dependency(&mut merged, "RPCSS");
    if environment::windows_build() >= 22000 {
        ensure_dependency(&mut merged, "StateRepository");
    }

    if service_native::try_change_service_config(
        service_native::TERM_SERVICE,
        None,
        None,
        Some(&merged),
    )
    .is_ok()
    {
        return Ok(());
    }

    // 注册表退路：只追加。
    let mut current = native::reg_read_multi_sz(
        "SYSTEM\\CurrentControlSet\\Services\\TermService",
        "DependOnService",
    )
    .unwrap_or_default();
    ensure_dependency(&mut current, "RPCSS");
    if environment::windows_build() >= 22000 {
        ensure_dependency(&mut current, "StateRepository");
    }
    native::reg_write_multi_sz(
        "SYSTEM\\CurrentControlSet\\Services\\TermService",
        "DependOnService",
        &current,
    )
}

fn ensure_dependency(list: &mut Vec<String>, name: &str) {
    if !list.iter().any(|item| item.eq_ignore_ascii_case(name)) {
        list.push(name.to_string());
    }
}

// ---------------------------------------------------------------------------
// 开机自启项清理
// ---------------------------------------------------------------------------

fn fix_tool_persistence(backup_root: &Path) -> FixResult {
    let scan = environment::tool_persistence_hits(true);

    if scan.hits.is_empty() {
        if scan.task_scan_incomplete {
            return FixResult::fail(
                "部分任务目录系统拒绝访问，扫描不完整，无法确认是否还有残留。请以管理员身份重新检测后再试。",
            );
        }
        return FixResult::ok("没有发现需要清理的开机项。");
    }

    let directory = backup_root
        .join("rdp-tool-backup")
        .join(compact_timestamp());
    let directory = if std::fs::create_dir_all(&directory).is_ok() {
        directory
    } else {
        std::env::temp_dir()
    };

    let mut removed_tasks = 0usize;
    let mut removed_values = 0usize;
    let mut failures: Vec<String> = Vec::new();

    for hit in &scan.hits {
        match hit.kind {
            PersistenceKind::Task => {
                if let Some(xml) = query_task_xml(&hit.target) {
                    let name = format!("{}.xml", make_safe_file_name(hit.target.trim_matches('\\')));
                    // schtasks 输出的 XML 声明为 UTF-16，按原字节落盘才能原样喂回去。
                    let _ = std::fs::write(directory.join(name), xml);
                }

                match delete_task(&hit.target) {
                    Ok(()) => removed_tasks += 1,
                    Err(error) => failures.push(format!("任务 {} 删除失败：{error}", hit.target)),
                }
            }
            PersistenceKind::Run => {
                let name = format!("{}.txt", make_safe_file_name(&hit.target));
                let _ = std::fs::write(
                    directory.join(name),
                    format!("{}\r\n{}\r\n", hit.target, hit.reason),
                );

                match delete_run_value(hit) {
                    Ok(()) => removed_values += 1,
                    Err(error) => failures.push(error),
                }
            }
        }
    }

    environment::invalidate_cache();

    if !failures.is_empty() {
        return FixResult::fail(format!("部分开机项清理失败：{}", failures.join("；")));
    }

    FixResult::ok(format!(
        "已清理 {removed_tasks} 个计划任务、{removed_values} 个自启项，备份在 {}。",
        directory.display()
    ))
}

/// 查询任务 XML（`schtasks /Query /TN <path> /XML`）。
fn query_task_xml(task_path: &str) -> Option<Vec<u8>> {
    let output = Command::new(system_directory().join("schtasks.exe"))
        .args(["/Query", "/TN", task_path, "/XML"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !output.status.success() || output.stdout.is_empty() {
        return None;
    }
    Some(output.stdout)
}

/// 删除计划任务（`schtasks /Delete /TN <path> /F`）。
fn delete_task(task_path: &str) -> Result<(), String> {
    let status = Command::new(system_directory().join("schtasks.exe"))
        .args(["/Delete", "/TN", task_path, "/F"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("schtasks 返回 {}", status.code().unwrap_or(-1)))
    }
}

/// 删除注册表自启项。
fn delete_run_value(hit: &PersistenceHit) -> Result<(), String> {
    let root = match hit.registry_root.as_str() {
        "HKCU" => native::HKEY_CURRENT_USER,
        "HKU" => native::HKEY_USERS,
        _ => 0x8000_0002,
    };
    native::reg_delete_value_at(root, &hit.registry_path, &hit.value_name)
        .map_err(|error| format!("{} 删除失败：{error}", hit.target))
}

/// 文件名安全化：非法字符替换成 `_`，再拼上按**原文**算的哈希后缀。
///
/// 后缀必须按原文算：`rdpwrap:a` 与 `rdpwrap?a` 只替换字符会撞名，
/// 第二个备份就覆盖第一个，而两项都被删掉了。
fn make_safe_file_name(text: &str) -> String {
    let suffix = format!("_{:08x}", fnv1a(text));
    let limit = 80usize.saturating_sub(suffix.len());
    let mut body: String = text
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
                ch
            } else {
                '_'
            }
        })
        .take(limit)
        .collect();
    body.push_str(&suffix);
    body
}

fn fnv1a(text: &str) -> u32 {
    let mut hash: u32 = 2_166_136_261;
    for unit in text.encode_utf16() {
        hash ^= unit as u32;
        hash = hash.wrapping_mul(16_777_619);
    }
    hash
}

// ---------------------------------------------------------------------------
// termsrv.dll 还原
// ---------------------------------------------------------------------------

fn fix_termsrv_dll(backup_root: &Path) -> FixResult {
    let state = environment::verify_termsrv_now();
    if state.exists && state.intact {
        return FixResult::ok("termsrv.dll 与系统组件库一致，无需修复。");
    }
    if state.exists && !state.verified {
        return FixResult::fail(
            "无法校验 termsrv.dll（通常是没有以管理员身份运行）。为免误改系统文件，本次未做任何修改，请提权后重试。",
        );
    }

    // 必须在还原文件之前取持久化命中：文件一致后深扫条件不成立，
    // 系统子树里的任务会被漏掉。
    let persistence = if environment::tool_persistence_hits(false).hits.is_empty() {
        None
    } else {
        Some(fix_tool_persistence(backup_root))
    };

    let mut prefix = String::new();

    // 1) 用工具留下的备份还原。
    let mut backup_stop_failure: Option<String> = None;
    for backup in environment::termsrv_backups() {
        match restore_termsrv_from_backup(&backup, backup_root) {
            Ok(message) => return append_note(FixResult::ok(message), persistence),
            Err(RestoreFailure::NoActiveGuard(message)) => {
                return FixResult::fail(message);
            }
            Err(RestoreFailure::ServiceStop(message)) => {
                // 停不下服务，换备份也是同样结局。
                backup_stop_failure = Some(message);
                break;
            }
            Err(RestoreFailure::RolledBack) => continue,
            Err(RestoreFailure::Unrecoverable(message)) => {
                return FixResult::fail(message);
            }
        }
    }

    // 2) 就地修复单文件。
    match run_sfc_scanfile(&environment::termsrv_path()) {
        SfcScanfileOutcome::Deferred(description) => {
            return append_note(
                FixResult::fail(format!(
                    "{description}，请稍后重新检测（修复可能仍在后台进行）。"
                )),
                persistence,
            );
        }
        SfcScanfileOutcome::ServiceStop(message) => {
            prefix.push_str(&format!("就地修复时无法停止远程桌面服务（{message}）。"));
        }
        SfcScanfileOutcome::Finished(_) => {
            let after = environment::verify_termsrv_now();
            if after.exists && after.intact {
                return append_note(
                    FixResult::ok("已就地修复 termsrv.dll，无需重启。"),
                    persistence,
                );
            }
        }
    }

    if let Some(message) = backup_stop_failure {
        prefix.push_str(&format!("备份还原时无法停止远程桌面服务（{message}）。"));
    }

    // 3) 兜底：在新窗口跑完整扫描。
    let fallback = launch_sfc_scannow();
    append_note(
        FixResult::fail(format!("{prefix}{}", fallback.message)),
        persistence,
    )
}

/// 还原失败的原因。
enum RestoreFailure {
    /// 还有活动分身会话，直接终止整个修复。
    NoActiveGuard(String),
    /// 停不下服务。
    ServiceStop(String),
    /// 备份不可用或复核不通过且已回滚，继续尝试下一个备份。
    RolledBack,
    /// 回滚也失败，服务保持停止。
    Unrecoverable(String),
}

fn restore_termsrv_from_backup(backup: &Path, backup_root: &Path) -> Result<String, RestoreFailure> {
    if native::try_get_child_session_id().is_some() {
        return Err(RestoreFailure::NoActiveGuard(
            "检测到还有正在运行的桌面分身会话。请先关闭分身再重试，否则重启服务会把里面的程序一起关掉。"
                .to_string(),
        ));
    }

    let target = environment::termsrv_path();
    let safety = backup_root.join(format!("termsrv.dll.replaced-{}", compact_timestamp()));
    let _ = std::fs::create_dir_all(backup_root);

    // 先停依赖服务再停 TermService，否则 SCM 会以 1051 直接拒绝。
    let stopped = match service_native::stop_term_service_with_dependents() {
        Ok(stopped) => stopped,
        Err(error) => return Err(RestoreFailure::ServiceStop(error)),
    };

    // 先给现有文件留一份安全副本，复核不通过时用它回滚。
    if let Err(error) = std::fs::copy(&target, &safety) {
        let _ = service_native::start_term_service_with_dependents(&stopped);
        log::warn!("child_session: 备份 termsrv.dll 失败：{error}");
        return Err(RestoreFailure::RolledBack);
    }

    if let Err(error) = std::fs::copy(backup, &target) {
        let _ = std::fs::copy(&safety, &target);
        let _ = service_native::start_term_service_with_dependents(&stopped);
        log::warn!("child_session: 写入 termsrv.dll 失败：{error}");
        return Err(RestoreFailure::RolledBack);
    }

    let after = environment::verify_termsrv_now();
    if after.exists && after.intact {
        let _ = service_native::start_term_service_with_dependents(&stopped);
        return Ok(format!(
            "已用 {} 还原 termsrv.dll（原文件备份在 {}）。",
            backup
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
            safety.display()
        ));
    }

    // 复核不通过：回滚。
    match std::fs::copy(&safety, &target) {
        Ok(_) => {
            let _ = service_native::start_term_service_with_dependents(&stopped);
            Err(RestoreFailure::RolledBack)
        }
        Err(_) => {
            // 磁盘上留着一份没通过校验的文件时，不重启服务、也不恢复依赖服务。
            Err(RestoreFailure::Unrecoverable(
                "备份还原失败，回滚也没能把原文件写回去。为避免远程桌面服务加载一份不可信的文件，服务已保持停止状态。请以管理员身份运行 sfc /scannow 修复，然后重启电脑。"
                    .to_string(),
            ))
        }
    }
}

/// `sfc /scanfile` 的结果。
enum SfcScanfileOutcome {
    /// 跑完了（退出码与输出描述）。
    Finished(String),
    /// 超过等待上限，进程仍在跑（不杀）。
    Deferred(String),
    /// 停不下远程桌面服务。
    ServiceStop(String),
}

/// 拼 `sfc /scanfile=` 的参数（与 `/verifyfile=` 同为 `=` 连写的单参数形式）。
fn sfc_scanfile_arg(path: &Path) -> String {
    format!("/scanfile={}", path.display())
}

fn run_sfc_scanfile(path: &Path) -> SfcScanfileOutcome {
    if native::try_get_child_session_id().is_some() {
        return SfcScanfileOutcome::Deferred(
            "检测到还有正在运行的桌面分身会话。请先关闭分身再重试".to_string(),
        );
    }

    // 同样先停依赖服务再停 TermService。
    let stopped = match service_native::stop_term_service_with_dependents() {
        Ok(stopped) => stopped,
        Err(error) => return SfcScanfileOutcome::ServiceStop(error),
    };

    let sfc = system_directory().join("sfc.exe");
    if !sfc.exists() {
        let _ = service_native::start_term_service_with_dependents(&stopped);
        return SfcScanfileOutcome::Finished("找不到 sfc.exe".to_string());
    }

    let mut child = match Command::new(&sfc)
        .arg(sfc_scanfile_arg(path))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            let _ = service_native::start_term_service_with_dependents(&stopped);
            return SfcScanfileOutcome::Finished(format!("sfc /scanfile 运行失败：{error}"));
        }
    };

    // 只等待，不杀：杀掉 sfc 会把修复转成「重启后执行」。
    let deadline = Instant::now() + Duration::from_secs(120);
    let outcome = loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                break SfcScanfileOutcome::Finished(describe_sfc_exit(
                    status.code().unwrap_or(-1),
                ))
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    // 交出去：后台等它退出，别阻塞调用方。
                    std::thread::spawn(move || {
                        let _ = child.wait();
                    });
                    break SfcScanfileOutcome::Deferred(
                        "sfc /scanfile 超过 2 分钟仍在运行".to_string(),
                    );
                }
                std::thread::sleep(Duration::from_millis(500));
            }
            Err(error) => {
                break SfcScanfileOutcome::Finished(format!("sfc /scanfile 运行失败：{error}"))
            }
        }
    };

    let _ = service_native::start_term_service_with_dependents(&stopped);
    outcome
}

fn describe_sfc_exit(code: i32) -> String {
    match code {
        0 => "sfc 返回 0（未发现损坏）".to_string(),
        1 => "sfc 返回 1（发现损坏或无法判定）".to_string(),
        other => format!("sfc 返回 {other}"),
    }
}

/// 兜底：在新窗口跑完整扫描。
fn launch_sfc_scannow() -> FixResult {
    if is_sfc_running() {
        return FixResult::fail("已经有一个 sfc 正在运行，本次没有再启动。等它结束后重新检测即可。");
    }

    let result = Command::new(system_directory().join("cmd.exe"))
        .args(["/c", "start", "", "cmd.exe", "/k", "sfc /scannow"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();

    match result {
        Ok(_) => FixResult::fail(
            "已在新窗口启动完整的 sfc /scannow（通常 5~15 分钟）。请不要关闭该窗口——sfc 的修复被中断会转成「重启后执行」，下次开机会被强制修复。窗口里出现结论后重新检测；若提示需要重启，请重启后再检测一次。",
        ),
        Err(_) => FixResult::fail(
            "无法自动启动 sfc /scannow，请以管理员身份打开命令行，手动执行 sfc /scannow。",
        ),
    }
}

/// 是否已有 sfc 在跑（按进程名，能挡住用户自己开的那一个）。
fn is_sfc_running() -> bool {
    let output = Command::new(system_directory().join("tasklist.exe"))
        .args(["/FI", "IMAGENAME eq sfc.exe", "/NH"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match output {
        Ok(output) => String::from_utf8_lossy(&output.stdout)
            .to_lowercase()
            .contains("sfc.exe"),
        Err(_) => false,
    }
}

// ---------------------------------------------------------------------------
// 备份
// ---------------------------------------------------------------------------

/// 写一份文本备份，返回备份路径。失败只记日志。
fn write_backup(root: &Path, file_name: &str, content: &str) -> Option<PathBuf> {
    if std::fs::create_dir_all(root).is_err() {
        return None;
    }
    let path = root.join(file_name);
    match std::fs::write(&path, content) {
        Ok(()) => Some(path),
        Err(error) => {
            log::warn!("child_session: 写备份 {} 失败：{error}", path.display());
            None
        }
    }
}

/// 只有 Warning 级别才允许自动修复。
pub fn can_auto_fix(issue_id: &str) -> bool {
    environment::collect_all()
        .iter()
        .any(|issue| issue.id == issue_id && issue.can_auto_fix && issue.severity != Severity::Normal)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 备份文件名必须带上按原文算的哈希，避免替换字符后撞名。
    #[test]
    fn safe_file_name_keeps_distinct_hashes() {
        let first = make_safe_file_name("rdpwrap:a");
        let second = make_safe_file_name("rdpwrap?a");
        assert_ne!(first, second);
        assert!(first.len() <= 80);
        assert!(first.is_ascii());
    }

    /// FNV-1a 的已知值。
    #[test]
    fn fnv1a_matches_reference() {
        assert_eq!(fnv1a(""), 2_166_136_261);
        assert_eq!(fnv1a("a"), 0xe40c_292c);
    }

    /// 未提供修复路径的问题必须给出可执行的手动指引。
    #[test]
    fn unknown_issue_returns_manual_hint() {
        let result = fix("hello-only", Path::new("C:\\Temp"));
        assert!(!result.success);
        assert!(result.message.contains("手动处理"));
    }

    /// 顺带清理持久化的结果与主结果合并：成功取与，消息用单个空格连接。
    #[test]
    fn append_note_combines_results() {
        let merged = append_note(FixResult::ok("主结果。"), Some(FixResult::ok("清理结果。")));
        assert!(merged.success);
        assert_eq!(merged.message, "主结果。 清理结果。");

        // 文件还原了但开机项没清干净，整体必须算失败：下次开机照样写回补丁。
        let failed = append_note(FixResult::ok("主结果。"), Some(FixResult::fail("清理失败。")));
        assert!(!failed.success);
        assert_eq!(failed.message, "主结果。 清理失败。");

        let single = append_note(FixResult::ok("只有主结果。"), None);
        assert!(single.success);
        assert_eq!(single.message, "只有主结果。");
    }

    /// `sfc /scanfile` 的参数形式必须与 `/verifyfile` 一致（`=` 连写的单参数）。
    #[test]
    fn sfc_scanfile_arg_uses_equals_form() {
        let arg = sfc_scanfile_arg(Path::new(r"C:\Windows\System32\termsrv.dll"));
        assert_eq!(arg, r"/scanfile=C:\Windows\System32\termsrv.dll");
    }

    /// 确认文案与检查模块共用同一份定义，不允许两边各写一套。
    #[test]
    fn fix_hint_forwards_to_environment() {
        assert_eq!(
            fix_hint(ids::RDP_DISABLED),
            environment::fix_hint(ids::RDP_DISABLED)
        );
    }
}
