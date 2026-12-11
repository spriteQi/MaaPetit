import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

/**
 * 桌面分身：把游戏跑进第二个 Windows 会话，主界面只做画面与遥控。
 *
 * 这里的类型与 `client/src-tauri/src/child_session/mod.rs` 的 `Status` / `Options`
 * 一一对应（都是 camelCase）。真正的状态机在 Rust 侧，前端只读状态、发指令。
 */

/** 桌面分身的可选行为。 */
export interface ChildSessionOptions {
  smartSizing: boolean;
  keepAspectRatio: boolean;
  topmost: boolean;
  sendSystemShortcuts: boolean;
  audioMuted: boolean;
  watchMode: boolean;
  gameMouseMode: boolean;
  smallWindowMode: boolean;
}

/** 状态快照。 */
export interface ChildSessionStatus {
  /** 0 未连接、1 已连接、2 正在连接 */
  connectedState: number;
  childSessionId: number | null;
  enabled: boolean;
  apiAvailable: boolean;
  hasSavedCredential: boolean;
  isRoot: boolean;
  currentSession: number;
  childInstanceAlive: boolean;
  childInstancePid: number | null;
  statusText: string;
  lastFailure: string | null;
  credentialRejected: boolean;
  diagnosticsSuggested: boolean;
  options: ChildSessionOptions;
}

/** 一条环境检查结论。 */
export interface ChildSessionIssue {
  id: string;
  title: string;
  summary: string;
  detail: string;
  severity: 'warning' | 'notice' | 'normal';
  canAutoFix: boolean;
  fixHint: string;
}

/** 修复结果。 */
export interface ChildSessionFixResult {
  success: boolean;
  message: string;
}

/** 状态事件名（与 Rust 侧 `STATE_EVENT` 一致）。 */
export const CHILD_SESSION_STATE_EVENT = 'child-session://state';

export const childSessionService = {
  open: () => invoke<ChildSessionStatus>('child_session_open'),
  hide: () => invoke<void>('child_session_hide'),
  closeWindow: () => invoke<void>('child_session_close_window'),
  status: () => invoke<ChildSessionStatus>('child_session_status'),
  start: () => invoke<ChildSessionStatus>('child_session_start'),
  logoff: () => invoke<ChildSessionStatus>('child_session_logoff'),
  launchInstance: () => invoke<void>('child_session_launch_instance'),
  launchExecutable: (path: string) => invoke<void>('child_session_launch_executable', { path }),
  setOptions: (options: ChildSessionOptions) =>
    invoke<ChildSessionStatus>('child_session_set_options', { options }),
  attachView: (rect: { x: number; y: number; width: number; height: number }) =>
    invoke<void>('child_session_attach_view', rect),
  setViewRect: (rect: { x: number; y: number; width: number; height: number }) =>
    invoke<void>('child_session_set_view_rect', rect),
  sendShortcut: (kind: 'show-desktop' | 'task-view') =>
    invoke<void>('child_session_send_shortcut', { kind }),
  saveCredential: (userName: string, password: string) =>
    invoke<void>('child_session_credential_save', { userName, password }),
  clearCredential: () => invoke<void>('child_session_credential_clear'),
  defaultUser: () => invoke<string>('child_session_default_user'),
  environmentCheck: () => invoke<ChildSessionIssue[]>('child_session_environment_check'),
  environmentFix: (issueId: string) =>
    invoke<ChildSessionFixResult>('child_session_environment_fix', { issueId }),
  /** 复制环境信息用的文本（含时间与管理员标记）。 */
  environmentReport: () => invoke<string>('child_session_environment_report'),
  openDiagnostics: () => invoke<void>('child_session_open_diagnostics'),
  /**
   * 订阅状态推送，返回取消订阅函数。
   *
   * 订阅失败（典型场景：局域网 Web 面板里没有 Tauri 事件通道）返回空函数而不是抛出，
   * 否则三个调用点都会产生未处理的 Promise 拒绝。界面仍可用 `status()` 拉初始状态。
   */
  onState: async (handler: (status: ChildSessionStatus) => void): Promise<UnlistenFn> => {
    try {
      return await listen<ChildSessionStatus>(CHILD_SESSION_STATE_EVENT, (event) =>
        handler(event.payload),
      );
    } catch {
      return () => undefined;
    }
  },
};
