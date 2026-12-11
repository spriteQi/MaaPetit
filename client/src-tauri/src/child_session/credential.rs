//! 桌面分身：登录凭据的保存与读取。
//!
//! 对应 BGI 的 `BetterGenshinImpact/Service/ChildSession/ChildSessionCredentialStore.cs`。
//!
//! 桌面分身每次建立 RDP 连接都要登录子会话。Windows 默认会在画面里弹出登录框，
//! 用户得在「本机键盘」和「子会话」之间来回切焦点才能输密码。这里把密码存进
//! **Windows 凭据管理器**（`CredWriteW`，持久化范围为本机），下次连接时直接写进
//! RDP 控件的 `ClearTextPassword`，省掉这一步。
//!
//! 密码本体只存在系统凭据库里，不进 `config.json`，也不进日志与备份。

#![allow(non_snake_case)]

use std::ffi::c_void;

use super::native;

/// 凭据在凭据管理器里的目标名。
///
/// 与 BGI 的 `BetterGI/ChildSession` 同构，改成 MaaPetit 自己的前缀，
/// 避免同机安装两个软件时互相覆盖。
const TARGET_NAME: &str = "MaaPetit/ChildSession";

/// `CRED_TYPE_GENERIC`。
const CRED_TYPE_GENERIC: u32 = 1;

/// `CRED_PERSIST_LOCAL_MACHINE`：只在本机可见，漫游配置不带走。
const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;

/// 凭据不存在。
const ERROR_NOT_FOUND: u32 = 1168;

/// 用户名与密码的长度上限，防止异常输入撑爆凭据库字段。
const MAX_FIELD_LENGTH: usize = 1024;

/// 桌面分身的登录凭据。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Credential {
    pub user_name: String,
    pub password: String,
}

/// Win32 `CREDENTIALW`。
///
/// `LastWritten` 是 `FILETIME`（两个 DWORD，共 8 字节）。写成 `[u32; 4]` 会让结构变成
/// 88 字节，而 `CredWriteW` / `CredReadW` 按 80 字节解释，从 `CredentialBlobSize` 起
/// 所有字段错位 8 字节 —— 保存失败、读取越界。
#[repr(C)]
struct CredentialW {
    flags: u32,
    credential_type: u32,
    target_name: *mut u16,
    comment: *mut u16,
    last_written: [u32; 2],
    credential_blob_size: u32,
    credential_blob: *mut u8,
    persist: u32,
    attribute_count: u32,
    attributes: *mut c_void,
    target_alias: *mut u16,
    user_name: *mut u16,
}

const _: () = assert!(std::mem::size_of::<CredentialW>() == 80);

extern "system" {
    fn CredWriteW(credential: *const CredentialW, flags: u32) -> i32;
    fn CredReadW(
        target_name: *const u16,
        credential_type: u32,
        flags: u32,
        credential: *mut *mut CredentialW,
    ) -> i32;
    fn CredDeleteW(target_name: *const u16, credential_type: u32, flags: u32) -> i32;
    fn CredFree(buffer: *mut c_void);
    fn GetLastError() -> u32;

    fn GetComputerNameW(buffer: *mut u16, size: *mut u32) -> i32;
    fn GetUserNameW(buffer: *mut u16, size: *mut u32) -> i32;
}

/// 保存凭据。已存在时覆盖。
pub fn save(credential: &Credential) -> Result<(), String> {
    let user_name = credential.user_name.trim();
    if user_name.is_empty() {
        return Err("用户名不能为空".to_string());
    }
    if user_name.encode_utf16().count() > MAX_FIELD_LENGTH
        || credential.password.encode_utf16().count() > MAX_FIELD_LENGTH
    {
        return Err(format!(
            "用户名或密码超过 {MAX_FIELD_LENGTH} 个字符，请检查是否粘贴错了内容"
        ));
    }

    let mut target_name = native::wide(TARGET_NAME);
    let mut user_name_wide = native::wide(user_name);
    // 凭据管理器把 blob 当二进制存，BGI 同样用 UTF-16 编码密码。
    let mut blob: Vec<u8> = Vec::new();
    for unit in credential.password.encode_utf16() {
        blob.extend_from_slice(&unit.to_le_bytes());
    }

    let native_credential = CredentialW {
        flags: 0,
        credential_type: CRED_TYPE_GENERIC,
        target_name: target_name.as_mut_ptr(),
        comment: std::ptr::null_mut(),
        last_written: [0; 2],
        credential_blob_size: blob.len() as u32,
        credential_blob: if blob.is_empty() {
            std::ptr::null_mut()
        } else {
            blob.as_mut_ptr()
        },
        persist: CRED_PERSIST_LOCAL_MACHINE,
        attribute_count: 0,
        attributes: std::ptr::null_mut(),
        target_alias: std::ptr::null_mut(),
        user_name: user_name_wide.as_mut_ptr(),
    };

    let ok = unsafe { CredWriteW(&native_credential, 0) };
    if ok == 0 {
        return Err(native::last_error_message("保存桌面分身登录密码失败"));
    }
    Ok(())
}

/// 读取已保存的凭据。没有保存过时返回 `Ok(None)`。
pub fn read() -> Result<Option<Credential>, String> {
    let target_name = native::wide(TARGET_NAME);
    let mut raw: *mut CredentialW = std::ptr::null_mut();

    let ok = unsafe { CredReadW(target_name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) };
    if ok == 0 {
        let code = unsafe { GetLastError() };
        if code == ERROR_NOT_FOUND {
            return Ok(None);
        }
        return Err(format!(
            "读取桌面分身登录密码失败（Win32 错误 {code}）"
        ));
    }

    if raw.is_null() {
        return Ok(None);
    }

    // 读出来的指针由 CredFree 统一释放，字符串与 blob 都在其中。
    let result = unsafe { read_credential(&*raw) };
    unsafe { CredFree(raw as *mut c_void) };
    result
}

unsafe fn read_credential(raw: &CredentialW) -> Result<Option<Credential>, String> {
    let user_name = if raw.user_name.is_null() {
        String::new()
    } else {
        wide_ptr_to_string(raw.user_name)
    };

    let password = if raw.credential_blob.is_null() || raw.credential_blob_size == 0 {
        String::new()
    } else {
        let bytes = std::slice::from_raw_parts(
            raw.credential_blob,
            raw.credential_blob_size as usize,
        );
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    };

    if user_name.is_empty() {
        // 凭据存在但内容不完整，视为没有保存，避免用空用户名去登录。
        return Ok(None);
    }

    Ok(Some(Credential { user_name, password }))
}

/// 读取以 NUL 结尾的宽字符串。
unsafe fn wide_ptr_to_string(pointer: *const u16) -> String {
    let mut len = 0usize;
    while *pointer.add(len) != 0 {
        len += 1;
        if len > MAX_FIELD_LENGTH * 4 {
            break;
        }
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(pointer, len))
}

/// 删除已保存的凭据。没有保存过时也算成功。
pub fn delete() -> Result<(), String> {
    let target_name = native::wide(TARGET_NAME);
    let ok = unsafe { CredDeleteW(target_name.as_ptr(), CRED_TYPE_GENERIC, 0) };
    if ok == 0 {
        let code = unsafe { GetLastError() };
        if code == ERROR_NOT_FOUND {
            return Ok(());
        }
        return Err(format!("清除桌面分身登录密码失败（Win32 错误 {code}）"));
    }
    Ok(())
}

/// 是否已保存凭据。
pub fn has_saved() -> bool {
    matches!(read(), Ok(Some(_)))
}

/// 当前 Windows 用户的 `机器名\用户名`。
///
/// RDP 登录框里填的就是这种形式，作为保存密码时的默认用户名。
pub fn current_user_name() -> String {
    let computer = computer_name();
    let user = user_name();
    if computer.is_empty() || user.is_empty() {
        return user;
    }
    format!("{computer}\\{user}")
}

fn computer_name() -> String {
    let mut buffer = [0u16; 256];
    let mut size = buffer.len() as u32;
    let ok = unsafe { GetComputerNameW(buffer.as_mut_ptr(), &mut size) };
    if ok == 0 {
        return String::new();
    }
    String::from_utf16_lossy(&buffer[..size as usize])
}

fn user_name() -> String {
    let mut buffer = [0u16; 256];
    let mut size = buffer.len() as u32;
    let ok = unsafe { GetUserNameW(buffer.as_mut_ptr(), &mut size) };
    if ok == 0 {
        return String::new();
    }
    // size 含结尾 NUL。
    let end = (size as usize).saturating_sub(1);
    String::from_utf16_lossy(&buffer[..end])
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 默认用户名应形如 `机器名\用户名`。
    #[test]
    fn current_user_name_is_domain_qualified() {
        let name = current_user_name();
        assert!(!name.is_empty());
        assert!(name.contains('\\'), "应包含机器名分隔符：{name}");
    }
}
