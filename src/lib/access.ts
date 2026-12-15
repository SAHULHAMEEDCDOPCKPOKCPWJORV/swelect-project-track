// Department-based visibility: PLAN and COMM (and any Admin) see every section;
// other departments see only the activities their department owns.
import type { Activity } from './types';
import { ALLOWED_EMAILS, isActualsOnly, isHistoryOwner, isViewOnly } from './types';

export const FULL_ACCESS_DEPTS = ['PLAN', 'COMM'];

export const hasFullAccess = (u: { email?: string; department: string; role: string }) => u.role === 'Admin' || isViewOnly(u) || isActualsOnly(u) || FULL_ACCESS_DEPTS.includes(u.department);

export const canSeeActivity = (u: { department: string; role: string }, a: Pick<Activity, 'department'>) =>
  hasFullAccess(u) || String(a.department) === u.department;

// ───────── Access control: which parts of the app each account can use ─────────
export const MODULES = [
  { key: 'projects', label: 'Projects', hint: 'Project list, Master Schedule, Gantt, dashboard, delays, reports, holidays' },
  { key: 'manpower', label: 'Manpower Management', hint: 'Civil, Site Execution & Construction daily manpower: Site Execution and Planning teams only' },
  { key: 'contracts', label: 'Contractor & Payments', hint: 'Contractor packages, contract values and payments (financial): Planning and Commercial teams only' },
  { key: 'news', label: 'Solar News', hint: 'Daily industry news digest' },
  { key: 'reputation', label: 'Reputation', hint: 'Mentions, reviews, reputation report' },
  { key: 'social', label: 'Social Media', hint: 'Own channels and competitor benchmark' },
  { key: 'leads', label: 'Leads', hint: 'Leads, follow-ups, campaign conversion (contains customer phone numbers)' },
  { key: 'users', label: 'User list', hint: 'See who has an account' },
  { key: 'audit', label: 'Activity History', hint: 'Who changed what, and when' },
] as const;
export type ModuleKey = (typeof MODULES)[number]['key'];
export type Level = 'none' | 'view' | 'edit';
export type AccessMap = Record<ModuleKey, Level>;
type U = { email?: string; department: string; role: string; canEdit?: boolean; access?: Partial<Record<string, Level>> };
const viewAll = () => Object.fromEntries(MODULES.map((m) => [m.key, 'view'])) as AccessMap;
/** user@: project and manpower work only; no user list, no Activity History, no MarCom. */
const actualsAccess = () => Object.fromEntries(MODULES.map((m) => [m.key, m.key === 'projects' || m.key === 'manpower' ? 'edit' : 'none'])) as AccessMap;

const PROJECT_DEPTS = ['PLAN', 'LAND', 'ENG', 'PRO', 'SITE', 'TRN', 'COMM'];
/** What an account can use when the admin has not set anything for it. */
export function defaultAccess(u: U): AccessMap {
  const project = PROJECT_DEPTS.includes(u.department);
  const sales = u.department === 'SALES';
  const mkt = u.department === 'MKT';
  return {
    projects: project ? 'edit' : 'none',
    // Civil, Site Execution & Construction manpower: Site Execution and Planning only (admins always have it).
    manpower: u.department === 'SITE' || u.department === 'PLAN' ? 'edit' : 'none',
    // Contract values and payments are financial: Planning and Commercial only (admins always have it).
    contracts: u.department === 'PLAN' || u.department === 'COMM' ? 'edit' : 'none',
    news: 'view',
    reputation: mkt ? 'edit' : 'view',
    social: mkt ? 'edit' : 'view',
    leads: sales || mkt ? 'edit' : 'none',
    users: 'view',
    audit: project ? 'view' : 'none',
  };
}
/** Admins always have everything; others get the admin's settings, falling back to the defaults. */
export function effectiveAccess(u: U, override?: Partial<Record<string, Level>> | null): AccessMap {
  if (isViewOnly(u)) return viewAll(); // management: every page, view only
  if (isActualsOnly(u)) return actualsAccess();
  if (u.role === 'Admin') return Object.fromEntries(MODULES.map((m) => [m.key, 'edit'])) as AccessMap;
  const d = defaultAccess(u);
  for (const m of MODULES) { const v = override?.[m.key]; if (v === 'none' || v === 'view' || v === 'edit') d[m.key] = v; }
  return d;
}
// Activity History: among the live accounts plan@swelectes.com (HISTORY_EMAILS) may use it, admin@swelectes.com (view-only)
// may read it, user@ never, whatever else is set.
const historyLevel = (u: U): Level | null => (u?.email && ALLOWED_EMAILS.includes(u.email.trim().toLowerCase()) ? (isHistoryOwner(u) ? 'edit' : isViewOnly(u) ? 'view' : 'none') : null);
export const levelOf = (u: U, m: ModuleKey): Level => (m === 'audit' && historyLevel(u) ? historyLevel(u)! : isViewOnly(u) ? 'view' : isActualsOnly(u) ? actualsAccess()[m] : u.role === 'Admin' ? 'edit' : ((u.access?.[m] as Level | undefined) ?? defaultAccess(u)[m]));
export const canView = (u: U, m: ModuleKey) => levelOf(u, m) !== 'none';
export const canEditModule = (u: U, m: ModuleKey) => !isViewOnly(u) && levelOf(u, m) === 'edit' && u.canEdit !== false;
export const canUseLeads = (u: U) => canView(u, 'leads');
