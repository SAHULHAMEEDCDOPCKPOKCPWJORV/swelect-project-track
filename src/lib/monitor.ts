// Live activity monitoring: event types, wording and the fixed notification recipient.
// Shared by the server (which creates the notifications) and the screens (which show them).
import type { AuditLog } from './types';

/**
 * The ONLY recipient of central monitoring notifications. Fixed in code (and by a CHECK constraint
 * in the database): it is never taken from the request, the actor or any setting.
 */
export const MONITOR_EMAIL = 'plan@swelectes.com';
export const isMonitorAccount = (u: { email?: string | null } | null | undefined) => !!u?.email && u.email.trim().toLowerCase() === MONITOR_EMAIL;

/** Notification categories, each with its own on/off preference. */
export const NOTIFY_TYPES = [
  { key: 'login', pref: 'loginNotifications', label: 'Logins', hint: 'Sign-ins and failed sign-in attempts' },
  { key: 'logout', pref: 'logoutNotifications', label: 'Logouts', hint: 'Sign-outs and expired sessions' },
  { key: 'project_open', pref: 'projectOpenNotifications', label: 'Project opening', hint: 'Project opened, closed, unlocked' },
  { key: 'project', pref: 'projectNotifications', label: 'Project changes', hint: 'Created, edited, deleted; contracts, manpower' },
  { key: 'wbs', pref: 'wbsNotifications', label: 'WBS', hint: 'Sections, section weights, PO section' },
  { key: 'activity_create', pref: 'activityCreateNotifications', label: 'Activity creation', hint: 'New activities' },
  { key: 'activity_edit', pref: 'activityEditNotifications', label: 'Activity editing', hint: 'Names, remarks, in-charge, quantities' },
  { key: 'activity_delete', pref: 'activityDeleteNotifications', label: 'Activity deletion', hint: 'Deleted activities' },
  { key: 'schedule', pref: 'scheduleNotifications', label: 'Schedule changes', hint: 'Planned / actual dates, durations, holds, baseline' },
  { key: 'progress', pref: 'progressNotifications', label: 'Progress', hint: 'Progress % and completed quantities' },
  { key: 'completion', pref: 'completionNotifications', label: 'Completion', hint: 'An activity reaches 100%' },
  { key: 'admin', pref: 'administrativeNotifications', label: 'Administrative', hint: 'Users, access, passwords, backups, holidays, audit access' },
] as const;
export type NotifyType = (typeof NOTIFY_TYPES)[number]['key'];
export type PrefKey = (typeof NOTIFY_TYPES)[number]['pref'];

export interface NotificationPrefs extends Record<PrefKey, boolean> {
  /** Browser / phone alerts for this account. */
  browserNotificationsEnabled: boolean;
}
export const DEFAULT_PREFS: NotificationPrefs = {
  ...(Object.fromEntries(NOTIFY_TYPES.map((t) => [t.pref, true])) as Record<PrefKey, boolean>),
  browserNotificationsEnabled: false,
};

export interface MonitorChange { field: string; label: string; old: string | null; new: string | null }
export interface MonitorNotification {
  id: string;
  type: NotifyType;
  title: string;
  message: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  actorEmail: string | null;
  actorRole: string | null;
  projectId: string | null;
  metadata: {
    action: string; actionLabel: string; actorName?: string | null; projectName?: string | null; section?: string | null;
    activityId?: string | null; activityName?: string | null; changes: MonitorChange[]; details?: string | null; auditIds: string[]; at: string;
  };
}

const SCHEDULE_FIELDS = new Set(['plannedStartDate', 'plannedEndDate', 'plannedDuration', 'actualStartDate', 'actualEndDate', 'actualDuration', 'predecessors', 'dependencies', 'baselineStartDate', 'baselineEndDate', 'status']);
const PROGRESS_FIELDS = new Set(['progressPercent', 'completedQty', 'progressMode', 'notApplicable']);

export const FIELD_LABEL: Record<string, string> = {
  progressPercent: 'Progress %', completedQty: 'Completed Qty', progressMode: 'Progress Mode', notApplicable: 'Not Applicable',
  plannedStartDate: 'Planned Start Date', plannedEndDate: 'Planned Finish Date', plannedDuration: 'Planned Duration',
  actualStartDate: 'Actual Start Date', actualEndDate: 'Actual Finish Date', actualDuration: 'Actual Duration',
  predecessors: 'Dependency', dependencies: 'Dependency', status: 'Status', remarks: 'Remarks', incharge: 'In-charge',
  delayReason: 'Delay Reason', inchargePerf: 'In-charge Performance', activityName: 'Activity Name', section: 'WBS Section',
  department: 'Department', quantity: 'Quantity', uom: 'Unit', bomQty: 'BOM Qty', bomUom: 'BOM Unit', approvedOn: 'Approved On',
  weightage: 'Weightage', isMilestone: 'Milestone',
};
export const fieldLabel = (f: string) => FIELD_LABEL[f] ?? f.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const HIDDEN_FIELDS = new Set(['signIn', 'projectPassword', 'opened', 'closed', 'secrets', 'session', 'monitor', 'history', 'export', 'photo']);

const ACTION_LABEL: Record<string, string> = {
  LOGIN: 'Login', LOGIN_FAILED: 'Failed Login Attempt', LOGOUT: 'Logout', SESSION_EXPIRED: 'Session Expired',
  PROJECT_OPENED: 'Project Opened', PROJECT_CLOSED: 'Project Closed', PROJECT_UNLOCKED: 'Project Unlocked', PROJECT_UNLOCK_FAILED: 'Wrong Project Password',
  PROJECT_CREATED: 'Project Created', PROJECT_UPDATED: 'Project Edited', PROJECT_DELETED: 'Project Deleted', PROJECT_RESTORED: 'Project Restored',
  ACTIVITY_ADDED: 'Activity Created', ACTIVITY_DELETED: 'Activity Deleted', ACTIVITY_UPDATED: 'Activity Updated', SCHEDULE_IMPORTED: 'Schedule Imported',
  REBASELINED: 'Baseline Changed', RESCHEDULED: 'Project Rescheduled', HOLD_APPLIED: 'Activity Put On Hold', HOLD_RELEASED: 'Hold Released',
  AUDIT_VIEWED: 'Audit Log Viewed', AUDIT_EXPORTED: 'Audit Log Exported', PHOTO_UPLOADED: 'Site Photo Uploaded', PHOTO_DELETED: 'Site Photo Deleted',
};
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? a.toLowerCase().split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Which notification category one history entry belongs to. */
export function categoryOf(l: Pick<AuditLog, 'action' | 'fieldName' | 'oldValue' | 'newValue'>): NotifyType {
  const a = l.action;
  if (a === 'LOGIN' || a === 'LOGIN_FAILED') return 'login';
  if (a === 'LOGOUT' || a === 'SESSION_EXPIRED') return 'logout';
  if (/^PROJECT_(OPENED|CLOSED|UNLOCKED|UNLOCK_FAILED)$/.test(a)) return 'project_open';
  if (a === 'ACTIVITY_ADDED') return 'activity_create';
  if (a === 'ACTIVITY_DELETED') return 'activity_delete';
  if (a === 'PROGRESS_WEIGHTS_UPDATED' || /^PO_SECTION_/.test(a) || a === 'MANPOWER_SECTIONS_SET') return 'wbs';
  if (a === 'REBASELINED' || a === 'RESCHEDULED' || a === 'HOLD_APPLIED' || a === 'HOLD_RELEASED') return 'schedule';
  if (a === 'ACTIVITY_UPDATED' || a === 'SCHEDULE_IMPORTED') {
    const f = l.fieldName ?? '';
    if (f === 'progressPercent' && Number(l.newValue) === 100 && Number(l.oldValue) !== 100) return 'completion';
    if (f === 'section') return 'wbs';
    if (SCHEDULE_FIELDS.has(f)) return 'schedule';
    if (PROGRESS_FIELDS.has(f)) return 'progress';
    return 'activity_edit';
  }
  if (/^(PROJECT_|CONTRACT_|MANPOWER_|SITE_INCHARGE_|PHOTO_)/.test(a)) return 'project';
  return 'admin';
}

/** Headline action for a group of entries (e.g. "Activity Completed", "Activity Reopened"). */
function groupAction(rows: AuditLog[], type: NotifyType): string {
  const r = rows[0];
  if (type === 'completion') return 'Activity Completed';
  if (rows.some((x) => x.fieldName === 'progressPercent' && Number(x.oldValue) === 100 && Number(x.newValue) < 100)) return 'Activity Reopened';
  if (r.action === 'ACTIVITY_UPDATED' && type === 'schedule') return 'Schedule Changed';
  if (r.action === 'ACTIVITY_UPDATED' && type === 'progress') return 'Progress Updated';
  return actionLabel(r.action);
}

/** 19-12-2026 */
export function fmtDate(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso)).replace(/\//g, '-');
}
/** 12:16 PM */
export function fmtTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
}
/** Dates in values as DD-MM-YYYY. */
export const fmtValue = (v: string | null | undefined): string => {
  if (v == null || v === '') return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v).trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(v);
};

export interface NotificationDraft {
  type: NotifyType; title: string; message: string; actorEmail: string | null; actorUserId: string | null; actorRole: string | null;
  projectId: string | null; auditLogId: string; metadata: MonitorNotification['metadata'];
}

/**
 * Turns history entries from one save into notifications: one per actor + project + activity + category,
 * with every changed field listed separately.
 */
export function draftNotifications(logs: AuditLog[]): NotificationDraft[] {
  const groups = new Map<string, { type: NotifyType; rows: AuditLog[] }>();
  for (const l of logs) {
    const type = categoryOf(l);
    const k = [l.userEmail ?? '', l.projectId, l.activityId ?? '', type, l.activityId ? '' : l.action].join('|');
    const g = groups.get(k) ?? { type, rows: [] };
    g.rows.push(l);
    groups.set(k, g);
  }
  return [...groups.values()].map(({ type, rows }) => {
    const r = rows[0];
    const label = groupAction(rows, type);
    const changes: MonitorChange[] = rows.filter((x) => x.fieldName && !HIDDEN_FIELDS.has(x.fieldName))
      .map((x) => ({ field: x.fieldName!, label: fieldLabel(x.fieldName!), old: x.oldValue, new: x.newValue }));
    const details = !changes.length && r.newValue && !['LOGIN', 'PROJECT_OPENED', 'PROJECT_UNLOCKED', 'PROJECT_CLOSED'].includes(r.action) ? r.newValue : null;
    const project = r.projectId === 'GLOBAL' ? null : r.projectName;
    const activity = r.activityId || r.activityName ? [r.activityId, r.activityName].filter(Boolean).join(' ') : null;
    const lines = [
      '🔔 SWELECT ALERT', '',
      `👤 User: ${r.userEmail ?? 'unknown'}`,
      `🕒 Date: ${fmtDate(r.timestamp)}`,
      `⏰ Time: ${fmtTime(r.timestamp)}`,
      ...(project ? [`📂 Project: ${project}`] : []),
      ...(r.section ? [`📌 Section: ${r.section}`] : []),
      `✏️ Action: ${label}`,
      ...(activity ? [`Activity: ${activity}`] : []),
      ...changes.flatMap((c) => ['', `Changed Field: ${c.label}`, `Previous Value: ${fmtValue(c.old)}`, `New Value: ${fmtValue(c.new)}`]),
      ...(details ? ['', `Details: ${details}`] : []),
      '', `📩 Notification Recipient: ${MONITOR_EMAIL}`,
    ];
    const title = `${label}${activity ? ` · ${r.activityId ?? activity}` : project ? ` · ${project}` : ''}`;
    return {
      type, title, message: lines.join('\n'), actorEmail: r.userEmail, actorUserId: r.userId, actorRole: r.actorRole ?? r.department ?? null,
      projectId: r.projectId === 'GLOBAL' ? null : r.projectId, auditLogId: r.id,
      metadata: {
        action: r.action, actionLabel: label, actorName: r.actorName ?? null, projectName: project, section: r.section ?? null,
        activityId: r.activityId, activityName: r.activityName, changes, details, auditIds: rows.map((x) => x.id), at: r.timestamp,
      },
    };
  });
}

/** One-line text for browser/phone alerts. */
export const alertBody = (n: Pick<MonitorNotification, 'actorEmail' | 'metadata'>) => {
  const m = n.metadata, c = m.changes[0];
  return [n.actorEmail, m.projectName, m.activityId ? `${m.activityId} ${m.activityName ?? ''}`.trim() : null, c ? `${c.label}: ${fmtValue(c.old)} → ${fmtValue(c.new)}${m.changes.length > 1 ? ` (+${m.changes.length - 1} more)` : ''}` : m.details]
    .filter(Boolean).join(' · ');
};
