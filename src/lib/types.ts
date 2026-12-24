export const DEPARTMENTS = ['PLAN', 'LAND', 'ENG', 'PRO', 'SITE', 'TRN', 'COMM'] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const DEPARTMENT_NAMES: Record<Department, string> = {
  PLAN: 'Planning & Project Control',
  LAND: 'Land & Statutory Approvals',
  ENG: 'Engineering & Design',
  PRO: 'Procurement & Logistics',
  SITE: 'Site Execution',
  TRN: 'Transmission & Evacuation',
  COMM: 'Testing & Commissioning',
};

/** Every department a user account can belong to (project departments + marketing and sales). */
export const USER_DEPARTMENTS = [...DEPARTMENTS, 'MKT', 'SALES'] as const;
export const USER_DEPARTMENT_NAMES: Record<string, string> = { ...DEPARTMENT_NAMES, MKT: 'Marketing & Communications', SALES: 'Sales' };

export const STATUSES = ['Not Started', 'In Progress', 'Completed', 'Delayed', 'On Hold'] as const;
export type ActivityStatus = (typeof STATUSES)[number];

export const PROJECT_TYPES = ['Solar EPC', 'Solar IPP', 'BESS', 'Rooftop'] as const;
export const PROJECT_STATUSES = ['Planning', 'In Progress', 'On Hold', 'Completed'] as const;

export interface Project {
  id: string;
  name: string;
  /** Company project ID, e.g. S001PR0210 (shown on screens, PDF and Excel). */
  projectCode?: string;
  /** Site group shown as one column on the Project Storage page (e.g. Sirungattur). '' = Other projects. */
  siteGroup?: string;
  /** Expected COD fixed by Planning for this project; without it the finish of the last activity is used. */
  expectedCod?: string;
  /** Planned COD fixed by Planning; without it the last planned finish is used. */
  plannedCod?: string;
  capacityMw: number;
  projectType: string;
  state: string;
  district: string;
  village: string;
  plannedStartDate: string; // YYYY-MM-DD
  plannedEndDate: string;
  actualStartDate: string | null;
  actualEndDate: string | null;
  description: string;
  status: string;
  createdAt?: string;
  updatedAt?: string;
  /** Automatic quantity/milestone progress (Rajasthan): set by the server when the project has one. */
  progressModel?: import('./qtyProgress').ProgressModel | null;
  /** Set by the server: this project has a password. */
  locked?: boolean;
  /** Set by the server: the project is open for this account (no password, or the password was entered). */
  unlocked?: boolean;
}

export interface Activity {
  id: string; // `${projectId}__${activityId}`
  projectId: string;
  sNo: number;
  activityId: string;
  activityName: string;
  section: string;
  department: Department | string;
  plannedDuration: number; // working days (0 = milestone)
  plannedStartDate: string;
  plannedEndDate: string;
  baselineStartDate: string | null;
  baselineEndDate: string | null;
  actualDuration: number | null;
  actualStartDate: string | null;
  actualEndDate: string | null;
  progressPercent: number;
  weightage: number;
  isMilestone: boolean;
  delayDays: number;
  delayLabel: string;
  status: ActivityStatus | string;
  remarks: string;
  incharge: string; // activity incharge (staff name)
  delayReason: string; // why the activity is delayed, entered by staff
  inchargePerf?: number | null; // manual incharge performance % (overrides the automatic 100/0)
  quantity?: number | null; // scope quantity, e.g. 39872 (modules), 2384 (metres of fencing)
  uom?: string; // unit of measure of the quantity: Nos, Meters, Set, LS, Acres…
  bomQty?: number | null; // material quantity from the SCM report, column "Qty (BoM/PR)": the total to be supplied, not a delivered quantity
  bomUom?: string; // unit of the BoM quantity
  qtyNa?: boolean | null;
  notApplicable?: boolean | null; // NA in Progress %: the activity does not apply; no weightage, left out of progress
  pctManual?: boolean | null; // Progress % typed directly (until a completed quantity is entered again) // Completed Qty marked NA: not quantity based, Progress % entered directly
  completedQty?: number | null; // quantity completed / received and accepted (progress = completed ÷ quantity, projects with a progress model)
  approvedOn?: string | null; // date the final approval was officially received (approval milestones)
  scmStatus?: string; // supply status from the SCM report, e.g. "Dispatched (in transit)" or "Manufacturing ×4 · Ready / inspection ×2"
  updatedAt?: string;
  updatedBy?: string;
}

export interface Holiday {
  date: string;
  name: string;
  type: string;
}

export interface AuditLog {
  id: string;
  projectId: string;
  projectName: string | null;
  userId: string | null;
  userEmail: string | null;
  department: string | null;
  /** Who did it: name and role at the time (recorded from 19-12-2026). */
  actorName?: string | null;
  actorRole?: string | null;
  action: string;
  activityId: string | null;
  activityName: string | null;
  /** Master Schedule section of the activity (recorded with every activity change). */
  section?: string | null;
  fieldName: string | null;
  /** Activity History only: the project is locked in this browser, so old/new values are withheld. */
  valuesHidden?: boolean;
  oldValue: string | null;
  newValue: string | null;
  timestamp: string;
}

export interface AppUser {
  id: string;
  email: string;
  department: string;
  role: 'Admin' | 'Department Lead' | 'Viewer' | string;
  name: string;
  isActive: boolean;
  canEdit: boolean;
  canExport: boolean;
  canApprove: boolean;
  mustChangePassword?: boolean;
  createdAt?: string;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  department: string;
  role: string;
  canEdit: boolean;
  canExport: boolean;
  canApprove: boolean;
  mustChangePassword: boolean;
  /** Which parts of the app this account can use (set by an admin under Access Control). */
  access?: Record<string, 'none' | 'view' | 'edit'>;
}

export const isAdmin = (u: { role: string } | null | undefined) => u?.role === 'Admin';

/**
 * The only three accounts that can sign in:
 *  - admin@swelectes.com: view-only; its email and password are fixed, it opens every project
 *    directly (no project password).
 *  - plan@swelectes.com: can change everything (and its own password) and also opens every project
 *    directly (no project password).
 *  - user@swelectes.com: actuals only, and must enter a project's password to open it.
 */
export const VIEW_ONLY_EMAIL = 'admin@swelectes.com';
export const MANAGEMENT_EMAIL = VIEW_ONLY_EMAIL;
export const ALLOWED_EMAILS = [MANAGEMENT_EMAIL, 'plan@swelectes.com', 'user@swelectes.com'];
/** The protected main admin (email and password fixed, cannot be changed or switched off). */
export const OWNER_EMAILS = [MANAGEMENT_EMAIL];
/** Activity History: of the live accounts only these may open it; their own sign-ins and opens are left out of it, their changes are listed. */
export const HISTORY_EMAILS = ['plan@swelectes.com'];
/** Accounts listed in Activity History → Today (sign-ins, projects opened, changes). */
export const TODAY_WATCH_EMAILS = ['admin@swelectes.com', 'user@swelectes.com'];
export const isHistoryOwner = (u: { email?: string } | null | undefined) => !!u?.email && HISTORY_EMAILS.includes(u.email.trim().toLowerCase());
/** While true, only the allowed accounts can open the app. */
export const OWNER_ONLY = true;
export const canSignIn = (u: { email: string } | null | undefined) => !!u && ALLOWED_EMAILS.includes(u.email.trim().toLowerCase());
/** View-only accounts: see every page and project, but can never change any data. */
export const VIEW_ONLY_EMAILS = [MANAGEMENT_EMAIL];
export const isViewOnly = (u: { email?: string } | null | undefined) => !!u?.email && VIEW_ONLY_EMAILS.includes(u.email.trim().toLowerCase());
/**
 * Actual-only accounts (user@swelectes.com): may enter actual start, actual end, actual duration, progress %,
 * status (on hold / release), activity incharge and delay reason
 * on existing activities; cannot change planned dates/durations, create, edit or password-protect projects, and
 * never see Activity History, User Management or Access Control.
 */
export const ACTUALS_ONLY_EMAILS = ['user@swelectes.com'];
export const isActualsOnly = (u: { email?: string } | null | undefined) => !!u?.email && ACTUALS_ONLY_EMAILS.includes(u.email.trim().toLowerCase());
/** The only activity fields an actual-only account may change. */
export const ACTUAL_FIELDS = ['actualStartDate', 'actualEndDate', 'actualDuration', 'progressPercent', 'status', 'incharge', 'delayReason', 'completedQty', 'approvedOn', 'notApplicable'] as const;
/** Open password-protected projects directly, without the project password (what they may change is unchanged). */
export const LOCK_BYPASS_EMAILS = [MANAGEMENT_EMAIL, 'plan@swelectes.com'];
export const bypassesProjectLock = (u: { email: string } | null | undefined) => !!u && LOCK_BYPASS_EMAILS.includes(u.email.trim().toLowerCase());
export const CREDIT = 'This website is completely developed by Mr. SAHUL HAMEED M';
export const isCredit = (msg: string | null | undefined) => !!msg && msg.includes('SAHUL HAMEED M');
export const isOwner = (u: { email: string } | null | undefined) => !!u && OWNER_EMAILS.includes(u.email.toLowerCase());
