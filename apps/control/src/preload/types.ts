// Shapes passed between the Control window and its main process.

export type Failure = {
  ok: false
  status: number
  error: string
  message: string
  fields?: Record<string, string>
}

export type CallResult = { ok: true; data: Record<string, unknown> } | Failure

export type SignInPasswordResult = { ok: true; username: string; displayName: string } | Failure

export type AdminUser = {
  userId: string
  username: string
  displayName: string
  avatarVersion: string | null
}

export type SignInCodeResult =
  { ok: true; expiresAt: string; admin: AdminUser; backupCodesLeft: number } | Failure

/** 1.0.2: this computer's approval to use Control away from home */
export type ComputerApproval = { approved: boolean; name: string; canApprove: boolean }

export type ControlApi = {
  platform: string
  serverUrl: string
  /** 1.0.2 approved computers (use Control away from the home network) */
  computer: {
    status: () => Promise<ComputerApproval>
    approve: (code: string) => Promise<CallResult>
    forget: () => Promise<void>
  }
  signIn: {
    password: (username: string, password: string) => Promise<SignInPasswordResult>
    code: (kind: 'code' | 'backupCode', value: string) => Promise<SignInCodeResult>
    signOut: () => Promise<void>
  }
  call: (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown
  ) => Promise<CallResult>
  exportAudit: () => Promise<{ ok: true; saved: boolean } | { ok: false; message: string }>
  /** Accounts → Export data (saved as a .json file) */
  exportAccount: (
    id: string,
    note: string
  ) => Promise<{ ok: true; saved: boolean } | { ok: false; message: string }>
  copy: (text: string) => Promise<void>
  openExternal: (url: string) => Promise<void>
  setScreen: (screen: 'signin' | 'app') => void
  onSignedOut: (callback: (reason: 'expired' | 'ended') => void) => () => void
  /**
   * A native notification for a Control alert (title ≤120, body ≤300 characters, page one
   * of Control's pages). Clicking it brings Control forward and calls onOpenPage.
   */
  notify: (alert: { title: string; body: string; page: string }) => void
  onOpenPage: (callback: (page: string) => void) => () => void
  /** Control's own unexpected errors go to the server's error reports */
  reportError: (report: { message: string; stack?: string; where?: string }) => void
}
