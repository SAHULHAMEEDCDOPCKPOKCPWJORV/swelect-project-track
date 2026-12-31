'use client';
import type { UserUpdates } from './userUpdates';
import type { Activity, AppUser, AuditLog, Holiday, Project, SessionUser } from './types';
import type { BackupDashboard, BackupJob, BackupSchedule, BackupScope, FullBackupMeta, RestoreMode, RestorePreview } from './fullBackupTypes';
import type { Level, ModuleKey } from './access';
import type { Digest, NewsItem, FetchReport } from '@/server/news';
import type { ReputationReport, Review } from '@/server/reputation';
import type { AccountView, PostView, SyncResult } from '@/server/social';
import type { Lead, LeadInput, LeadPatch } from '@/server/leads';
import type { Company, NewsSource, Recipients, SalesPerson, SecretName } from '@/server/config';
import type { CompanyHoliday, MPActivitySetting, MPDaily, SiteIncharge } from './manpower';
import type { ContractPackage, ContractPayment } from './contracts';
import type { MonitorNotification, NotificationPrefs } from './monitor';
import type { PoImportInfo, PoLine, PoLineInput, PoLinks } from './poReport';

export type { Digest, NewsItem, ReputationReport, Review, AccountView, PostView, Lead, LeadPatch, Company, NewsSource, Recipients, SalesPerson, SecretName };
export interface LastFetch { at: string; added: number; sources: FetchReport[] }
export interface SocialData { accounts: AccountView[]; posts: PostView[]; contentTypes: { type: string; posts: number; avgEngagement: number }[]; weekdays: { day: string; posts: number; avgEngagement: number }[]; results?: SyncResult[] }
export interface GroupStat { name: string; leads: number; open: number; won: number; lost: number; conversion: number; winRate: number | null; wonValue: number; avgDaysToWin: number | null; overdue: number }
export interface LeadStats { total: number; newToday: number; dueToday: number; overdue: number; noFollowup: number; open: number; wonThisMonth: number; conversion: number; pipelineValue: number; funnel: { stage: string; count: number }[]; byStage: { stage: string; count: number }[]; byCampaign: GroupStat[]; bySource: GroupStat[]; byOwner: GroupStat[] }
export interface HomeData {
  news: { count24h: number; top: NewsItem[] };
  reputation: { score: number; mentions24h: number; negative30d: number; googleRating: number | null };
  social: { connected: number; followers: number; accounts: { platform: string; followers: number | null; growth30d: number | null }[] };
  leads: { newToday: number; dueToday: number; overdue: number; open: number; wonThisMonth: number; conversion: number } | null;
}
export interface SettingsData {
  secrets: Record<SecretName, { set: boolean; value?: string; hint?: string; fromEnv?: boolean }>;
  sources: NewsSource[]; competitors: Company[]; salesTeam: SalesPerson[]; recipients: Recipients;
  lastRun: Record<string, unknown> | null; lastFetch: LastFetch | null;
}

export interface ProjectSummary {
  projectId: string;
  activities: number;
  completed: number;
  delayed: number;
  onHold: number;
  progress: number;
}

export interface LiveChange { id: string; projectId: string; projectName: string | null; activityId: string | null; action: string; by: string | null; email: string | null; at: string }

export interface ManpowerEntry { activityId: string; date: string; planned?: number | null; actual?: number | null; siteIncharge?: string | null; remarks?: string | null; offDayWork?: boolean }
export interface ContractsData { packages: ContractPackage[]; payments: ContractPayment[]; poLines: PoLine[]; poLinks: PoLinks; poImport: PoImportInfo | null; canEdit?: boolean;
  /** Stations of one combined project (e.g. Rajasthan) share their contracts: the group, and its activities with the progress of all stations together. */
  shared?: { group: string; stations: number }; activities?: Activity[] }
/** A package as sent for saving: activities by S.No (as in the Master Schedule) and/or whole sections. */
export type PackageInput = Partial<Omit<ContractPackage, 'activityIds' | 'values'>> & { sNos?: number[]; activityIds?: string[] };

export interface ManpowerData {
  project: { id: string; name: string; location: string; capacityMw: number };
  activities: Activity[]; daily: MPDaily[]; settings: MPActivitySetting[]; incharges: SiteIncharge[]; holidays: CompanyHoliday[];
  today: string; canEdit: boolean; isAdmin: boolean;
  /** Chosen manpower sections (null = Civil, Site Execution & Construction) and all sections of the project's schedule. */
  sections?: string[] | null; allSections?: string[];
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Time of this browser's last successful save, so live updates can skip echoes of our own changes. */
export let lastLocalWrite = 0;

/** A request that got no answer (no internet, or the connection is too slow). Not an ApiError: the server never answered. */
export class NetworkError extends Error {}

/** One try, given up after `ms` so that a weak connection can never leave a page waiting for ever. */
async function send(url: string, init: RequestInit, ms: number): Promise<{ res: Response; data: { error?: string } }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const data = await res.json().catch((e) => { if (ctl.signal.aborted) throw e; return {}; });
    return { res, data };
  } catch {
    throw new NetworkError(ctl.signal.aborted ? 'The connection is too slow: no answer from the server. Please try again.' : 'No internet connection. Please check it and try again.');
  } finally {
    clearTimeout(timer);
  }
}

async function req<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const read = !init?.method || init.method === 'GET';
  const long = url.startsWith('/api/backups') || url.startsWith('/api/automation');
  const o: RequestInit = {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : init?.body,
    credentials: 'same-origin',
    cache: 'no-store',
  };
  const once = () => send(url, o, long ? 330_000 : read ? 25_000 : 90_000);
  let a: Awaited<ReturnType<typeof once>>;
  try {
    a = await once();
    // Reading is safe to repeat: a short interruption is tried once more. Saving is never sent twice.
    if (read && [502, 503, 504].includes(a.res.status)) { await new Promise((ok) => setTimeout(ok, 800)); a = await once(); }
  } catch (e) {
    if (!read || (typeof navigator !== 'undefined' && !navigator.onLine)) throw e;
    await new Promise((ok) => setTimeout(ok, 800));
    a = await once();
  }
  // Signed out (session ended): the app goes back to the sign-in page instead of failing on every click.
  if (a.res.status === 401 && !url.startsWith('/api/auth/') && typeof window !== 'undefined') window.dispatchEvent(new Event('swelect:signed-out'));
  if (!a.res.ok) throw new ApiError(a.res.status, a.data.error ?? `Request failed (${a.res.status})`);
  if (!read) lastLocalWrite = Date.now();
  return a.data as T;
}

export interface MonitorData {
  logs: AuditLog[]; truncated: boolean; from: string; to: string | null;
  stats: { totalUsers: number; activeUsers: number; active: { email: string; lastSeenAt: string; device: string | null }[]; totalProjects: number; todayLogins: number; todayProjectChanges: number; todayActivityChanges: number; todayCompleted: number; unread: number | null };
  recipient: { email: string; configured: boolean };
}

export interface BackupMeta {
  id: string; createdAt: string; kind: 'auto' | 'manual' | 'uploaded' | 'pre-restore'; createdBy: string; sizeBytes: number;
  summary: { projects: { id: string; name: string; projectCode?: string; activities: number }[]; activities: number; holidays: number };
}
export interface AccessUser extends AppUser { defaults: Record<ModuleKey, Level>; override: Partial<Record<ModuleKey, Level>> | null }
export interface AccessData { modules: { key: ModuleKey; label: string; hint: string }[]; users: AccessUser[] }

export const api = {
  me: (open?: { pwa: boolean }) => req<{ user: SessionUser | null; store: string }>(open ? `/api/auth/me?open=1&pwa=${open.pwa ? 1 : 0}` : '/api/auth/me'),
  login: (email: string, password: string) => req<{ user: SessionUser }>('/api/auth/login', { method: 'POST', json: { email, password } }),
  logout: () => req('/api/auth/logout', { method: 'POST' }),
  authConfig: () => req<{ googleClientId: string | null }>('/api/auth/config'),
  googleLogin: (credential: string) => req<{ user: SessionUser }>('/api/auth/google', { method: 'POST', json: { credential } }),
  changePassword: (currentPassword: string, newPassword: string) => req('/api/auth/password', { method: 'POST', json: { currentPassword, newPassword } }),
  projects: () => req<{ projects: Project[]; summaries: ProjectSummary[]; groupOrder?: string[]; groupSeq?: Record<string, string[]>; groupTotals?: Record<string, { totalMw: number; stations: number }> }>('/api/projects'),
  project: (id: string) => req<{ project: Project; activities: Activity[] }>(`/api/projects/${encodeURIComponent(id)}`),
  projectTypes: () => req<{ types: import('./projectTypes').ProjectTypeInfo[] }>('/api/project-types'),
  projectType: (id: string) => req<{ type: import('./projectTypes').ProjectTypeDetail }>(`/api/project-types?id=${encodeURIComponent(id)}`),
  loadProjectTypes: (templates: unknown) => req<{ types: import('./projectTypes').ProjectTypeInfo[] }>('/api/project-types', { method: 'POST', json: { templates } }),
  approvedSchedule: (id: string) => req<{ approved: import('./projectTypes').ApprovedSchedule | null }>(`/api/projects/${encodeURIComponent(id)}/approved-schedule`),
  createProject: (p: Partial<Project> & { projectPassword?: string; includePo?: boolean; approved?: boolean }) => req<{ project: Project; activities: Activity[] }>('/api/projects', { method: 'POST', json: p }),
  // ── Manpower Management (Civil, Site Execution & Construction) ──
  manpower: (id: string) => req<ManpowerData>(`/api/projects/${encodeURIComponent(id)}/manpower`),
  contracts: (id: string) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`),
  addContractEntry: (id: string, e: { packageId: string; kind: 'po' | 'invoice' | 'payment'; date: string; ref: string; amount: number; note: string }) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'addEntry', ...e } }),
  deleteContractEntry: (id: string, entryId: string) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'deleteEntry', id: entryId } }),
  setContractAmount: (id: string, packageId: string, field: 'contractValue' | 'eligible' | 'invoiced' | 'paid', value: number | null) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'setAmount', packageId, field, value } }),
  saveContractPackage: (id: string, pkg: PackageInput) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'savePackage', package: pkg } }),
  setContractValue: (id: string, packageId: string, activityId: string, field: 'share' | 'done', value: number | null) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'setValue', packageId, activityId, field, value } }),
  deleteContractPackage: (id: string, packageId: string) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'deletePackage', id: packageId } }),
  addContractPayment: (id: string, p: { packageId: string; paidOn: string; ref: string; amount: number; note: string }) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'addPayment', ...p } }),
  updateContractPayment: (id: string, paymentId: string, patch: { paidOn?: string; ref?: string; amount?: number; note?: string }) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'updatePayment', id: paymentId, ...patch } }),
  importPoReport: (id: string, p: { fileName: string; projectCode: string; lines: PoLineInput[] }) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'importPo', ...p } }),
  editPo: (id: string, vendor: string, poNo: string, field: 'vendor' | 'poNo' | 'poDate' | 'scope' | 'poValue', value: string | number | null) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'editPo', vendor, poNo, field, value } }),
  editPoLine: (id: string, lineId: string, field: 'invoiceNo' | 'invoiceDate' | 'invoiceValue' | 'paymentValue' | 'paymentDate' | 'status', value: string | number | null) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'editPoLine', id: lineId, field, value } }),
  addPoContract: (id: string, c: { vendor: string; poNo?: string; poDate?: string; scope: string; poValue?: number | null; sNos?: number[]; sections?: string[] }) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'addContract', ...c } }),
  addPoInvoice: (id: string, vendor: string, poNo: string) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'addInvoice', vendor, poNo } }),
  deletePoLine: (id: string, lineId: string) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'deletePoLine', id: lineId } }),
  linkPo: (id: string, poNo: string, patch: { sNos?: number[] | null; manualPct?: number | null; workHeading?: string | null }) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'linkPo', poNo, ...patch } }),
  deleteContractPayment: (id: string, paymentId: string) => req<ContractsData>(`/api/projects/${encodeURIComponent(id)}/contracts`, { method: 'POST', json: { action: 'deletePayment', id: paymentId } }),
  projectOpened: (id: string) => req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/opened`, { method: 'POST' }),
  setManpowerSections: (id: string, sections: string[]) => req<{ sections: string[] | null }>(`/api/projects/${encodeURIComponent(id)}/manpower/sections`, { method: 'PUT', json: { sections } }),
  saveManpowerDayTotal: (id: string, date: string, total: number | null, offDayWork = false) => req<{ saved: MPDaily[]; date: string; total: number | null; split: Record<string, number> }>(`/api/projects/${encodeURIComponent(id)}/manpower`, { method: 'POST', json: { action: 'dayTotal', date, total, offDayWork } }),
  saveManpower: (id: string, entries: ManpowerEntry[]) => req<{ saved: MPDaily[] }>(`/api/projects/${encodeURIComponent(id)}/manpower`, { method: 'PUT', json: { entries } }),
  setActivityIncharge: (id: string, activityId: string, siteIncharge: string | null) => req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/manpower/settings`, { method: 'PUT', json: { activityId, siteIncharge } }),
  setActivityManpower: (id: string, activityId: string, patch: { siteIncharge?: string | null; plannedManpower?: number | null }) => req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/manpower/settings`, { method: 'PUT', json: { activityId, ...patch } }),
  addSiteIncharge: (id: string, name: string, phone?: string) => req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/manpower/incharges`, { method: 'POST', json: { name, phone } }),
  removeSiteIncharge: (id: string, name: string) => req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/manpower/incharges?name=${encodeURIComponent(name)}`, { method: 'DELETE' }),
  companyHolidays: () => req<{ holidays: CompanyHoliday[] }>('/api/company-holidays'),
  addCompanyHoliday: (h: { date: string; name: string; reference?: string; approve?: boolean }) => req<{ holiday: CompanyHoliday }>('/api/company-holidays', { method: 'POST', json: h }),
  loadTnHolidays: (year: number) => req<{ added: number }>('/api/company-holidays', { method: 'POST', json: { action: 'load-tn', year } }),
  updateCompanyHoliday: (h: { date: string; name?: string; reference?: string | null; status?: 'pending' | 'approved' | 'rejected' }) => req<{ holiday: CompanyHoliday }>('/api/company-holidays', { method: 'PATCH', json: h }),
  deleteCompanyHoliday: (date: string) => req<{ ok: boolean }>(`/api/company-holidays?date=${date}`, { method: 'DELETE' }),
  /** Opens a password-protected project; every other project is locked again. */
  unlockProject: (id: string, password: string) => req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/unlock`, { method: 'POST', json: { password } }),
  /** Locks a project again ('_all' = every project). */
  lockProject: (id: string) => req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/unlock`, { method: 'DELETE' }),
  /** Set or change a project password (it cannot be removed). */
  setProjectPassword: (id: string, json: { newPassword?: string; currentPassword?: string }) =>
    req<{ ok: boolean; locked: boolean }>(`/api/projects/${encodeURIComponent(id)}/password`, { method: 'PUT', json }),
  setCod: (id: string, cod: { planned?: string | null; expected?: string | null }) => req<{ project: Project }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'PATCH', json: { cod } }),
  updateProject: (id: string, p: Partial<Project>) => req<{ project: Project }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'PATCH', json: p }),
  setPoSection: (id: string, enabled: boolean) => req<{ project: Project; activities: Activity[]; changed: boolean }>(`/api/projects/${encodeURIComponent(id)}/po-section`, { method: 'PUT', json: { enabled } }),
  /** Needs the project's password and the signed declaration. */
  deleteProject: (id: string, password: string, declaration: boolean) => req(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE', json: { password, declaration } }),
  updateActivities: (id: string, json: { activities?: Partial<Activity>[]; action?: string; deleteIds?: string[] }) =>
    req<{ project: Project; activities: Activity[]; changed: number }>(`/api/projects/${encodeURIComponent(id)}/activities`, { method: 'PUT', json }),
  backups: () => req<{ backups: BackupMeta[]; keep: number }>('/api/backups'),
  backupNow: () => req<{ backup: BackupMeta }>('/api/backups', { method: 'POST' }),
  importBackup: (data: unknown) => req<{ backup: BackupMeta }>('/api/backups/import', { method: 'POST', json: data }),
  restoreProject: (backupId: string, projectId: string) => req<{ restored: { projectId: string; name: string; activities: number }; safety: BackupMeta }>(`/api/backups/${encodeURIComponent(backupId)}/restore`, { method: 'POST', json: { projectId, confirm: true } }),
  // Complete application backup & restore
  fullBackups: () => req<BackupDashboard>('/api/backups/full'),
  fullBackupJob: () => req<{ job: BackupJob | null }>('/api/backups/full?job=1'),
  createFullBackup: (o: { scope: BackupScope; projectId?: string; from?: string; to?: string }) => req<{ backup: FullBackupMeta }>('/api/backups/full', { method: 'POST', json: { action: 'create', ...o } }),
  saveBackupSchedule: (s: Partial<BackupSchedule>) => req<{ schedule: BackupSchedule }>('/api/backups/full', { method: 'POST', json: { action: 'schedule', ...s } }),
  uploadFullBackup: (f: Blob) => req<{ backup: FullBackupMeta }>('/api/backups/full/upload', { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream' } }),
  restorePreview: (o: { id: string; mode: RestoreMode; projectId?: string; tables?: string[] }) => req<{ preview: RestorePreview }>('/api/backups/full/restore', { method: 'POST', json: { action: 'preview', ...o } }),
  restoreApply: (o: { id: string; mode: RestoreMode; projectId?: string; tables?: string[]; confirm: string }) =>
    req<{ result: { safety: FullBackupMeta; tables: { table: string; mode: string; deleted: number; written: number }[]; documents: { uploaded: number; skipped: number } } }>('/api/backups/full/restore', { method: 'POST', json: { action: 'apply', ...o } }),
  holidays: () => req<{ holidays: Holiday[] }>('/api/holidays'),
  addHoliday: (h: Holiday) => req('/api/holidays', { method: 'POST', json: h }),
  deleteHoliday: (date: string) => req(`/api/holidays?date=${date}`, { method: 'DELETE' }),
  audit: (projectId?: string) => req<{ logs: AuditLog[] }>(`/api/audit${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  /** The Activity History page (leaves out the history owner's own actions). */
  history: (projectId?: string, initial?: boolean) => req<{ logs: AuditLog[] }>(`/api/audit?view=history&limit=3000${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}${initial ? '&initial=1' : ''}`),
  // ── Live Activity Monitor & central monitoring notifications ──
  monitor: (o: { from?: string; to?: string; initial?: boolean } = {}) => req<MonitorData>(`/api/monitor?${new URLSearchParams({ ...(o.from ? { from: o.from } : {}), ...(o.to ? { to: o.to } : {}), ...(o.initial ? { initial: '1' } : {}) })}`),
  monitorExported: (kind: 'xlsx' | 'pdf' | 'csv', rows: number, page: 'monitor' | 'history') => req<{ ok: boolean }>('/api/monitor', { method: 'POST', json: { kind, rows, page } }),
  notifications: (o: { limit?: number; unread?: boolean; type?: string; q?: string; before?: string } = {}) => req<{ items: MonitorNotification[]; more: boolean; unread: number }>(`/api/notifications?${new URLSearchParams({ limit: String(o.limit ?? 50), ...(o.unread ? { unread: '1' } : {}), ...(o.type ? { type: o.type } : {}), ...(o.q ? { q: o.q } : {}), ...(o.before ? { before: o.before } : {}) })}`),
  notificationsUnread: () => req<{ unread: number }>('/api/notifications?count=1'),
  markNotifications: (ids: string[] | 'all', read: boolean) => req<{ unread: number }>('/api/notifications', { method: 'PATCH', json: ids === 'all' ? { all: true, read } : { ids, read } }),
  deleteNotifications: (ids: string[] | 'read') => req<{ unread: number }>('/api/notifications', { method: 'DELETE', json: ids === 'read' ? { clearRead: true } : { ids } }),
  notificationPrefs: () => req<{ prefs: NotificationPrefs }>('/api/notifications/prefs'),
  saveNotificationPrefs: (prefs: Partial<NotificationPrefs>) => req<{ prefs: NotificationPrefs }>('/api/notifications/prefs', { method: 'PUT', json: { prefs } }),
  pushInfo: () => req<{ publicKey: string; devices: { endpoint: string; device: string | null; since: string }[] }>('/api/notifications/push'),
  pushSubscribe: (subscription: unknown, device: string) => req<{ ok: boolean }>('/api/notifications/push', { method: 'POST', json: { subscription, device } }),
  pushUnsubscribe: (endpoint: string) => req<{ ok: boolean }>('/api/notifications/push', { method: 'DELETE', json: { endpoint } }),
  projectClosed: (id: string) => req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/closed`, { method: 'POST' }),
  userUpdates: (id: string) => req<UserUpdates>(`/api/projects/${encodeURIComponent(id)}/updates`),
  historyToday: (date?: string) => req<{ date: string; emails: string[]; logs: AuditLog[]; progress: { userEmail: string; projectId: string; projectName: string; changes: number; before: number | null; now: number | null; hidden?: boolean }[] }>(`/api/audit/today${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  setProgressWeights: (id: string, json: { sectionWeights?: Record<string, number>; milestoneWeights?: Record<string, number> }) =>
    req<{ project: Project; activities: Activity[]; changed: number }>(`/api/projects/${encodeURIComponent(id)}/progress-model`, { method: 'PUT', json }),
  progressHistory: (projectId: string) => req<{ logs: AuditLog[] }>(`/api/audit?projectId=${encodeURIComponent(projectId)}&field=progressPercent&limit=5000`),
  users: () => req<{ users: AppUser[] }>('/api/users'),
  access: () => req<AccessData>('/api/access'),
  saveAccess: (userId: string, access: Partial<Record<ModuleKey, Level>> | null) => req<AccessData>('/api/access', { method: 'PUT', json: { userId, access } }),
  live: (since?: string) => req<{ now: string; changes: LiveChange[]; truncated?: boolean }>(`/api/live${since ? `?since=${encodeURIComponent(since)}` : ''}`),
  createUser: (u: Partial<AppUser>) => req<{ user: AppUser; temporaryPassword: string }>('/api/users', { method: 'POST', json: u }),
  updateUser: (u: Partial<AppUser> & { id: string; resetPassword?: boolean }) => req<{ ok: boolean; temporaryPassword?: string }>('/api/users', { method: 'PATCH', json: u }),
  // marketing & sales
  home: () => req<HomeData>('/api/home'),
  news: (days = 7) => req<{ items: NewsItem[]; digest: Digest; lastFetch: LastFetch | null }>(`/api/news?days=${days}`),
  refreshNews: () => req<{ items: NewsItem[]; digest: Digest; lastFetch: LastFetch | null }>('/api/news', { method: 'POST' }),
  reputation: () => req<{ report: ReputationReport; mentions: NewsItem[]; reviews: Review[] }>('/api/reputation'),
  refreshReputation: () => req<{ report: ReputationReport; mentions: NewsItem[]; reviews: Review[] }>('/api/reputation', { method: 'POST' }),
  social: () => req<SocialData>('/api/social'),
  socialAction: (json: Record<string, unknown>) => req<SocialData>('/api/social', { method: 'POST', json }),
  leads: () => req<{ leads: Lead[]; stats: LeadStats; stages: string[]; team: string[] }>('/api/leads'),
  leadHistory: (id: string) => req<{ history: { at: string; by: string; kind: string; text: string }[] }>(`/api/leads?history=${encodeURIComponent(id)}`),
  addLead: (lead: LeadInput) => req<{ lead: Lead; duplicate: boolean }>('/api/leads', { method: 'POST', json: { lead } }),
  importLeads: (rows: Record<string, unknown>[]) => req<{ added: number; merged: number; errors: string[] }>('/api/leads', { method: 'POST', json: { rows } }),
  updateLead: (id: string, patch: LeadPatch) => req<{ lead: Lead }>('/api/leads', { method: 'PATCH', json: { id, ...patch } }),
  settings: () => req<SettingsData>('/api/settings'),
  saveSettings: (json: Record<string, unknown>) => req<SettingsData>('/api/settings', { method: 'PUT', json }),
  runAutomation: (sendEmails: boolean) => req<Record<string, unknown>>('/api/automation/run', { method: 'POST', json: { sendEmails } }),
};
