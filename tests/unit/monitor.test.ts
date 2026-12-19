import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryOf, draftNotifications, fmtDate, fmtTime, fmtValue, isMonitorAccount, MONITOR_EMAIL, alertBody } from '../../src/lib/monitor';

const row = (o: Record<string, unknown>) => ({ id: `a${Math.random()}`, projectId: 'P1', projectName: 'Rooftop 2MW MMD', activityId: null, activityName: null, section: null, fieldName: null, oldValue: null, newValue: null, userId: 'U-USER', userEmail: 'user@swelectes.com', department: 'PLAN', actorRole: 'Site (actuals only)', timestamp: '2026-12-19T06:46:10.000Z', action: 'LOGIN', ...o }) as never;

test('monitor: the recipient is fixed to plan@swelectes.com', () => {
  assert.equal(MONITOR_EMAIL, 'plan@swelectes.com');
  assert.equal(isMonitorAccount({ email: ' Plan@SwelectES.com ' }), true);
  assert.equal(isMonitorAccount({ email: 'admin@swelectes.com' }), false);
  assert.equal(isMonitorAccount({ email: 'user@swelectes.com' }), false);
  assert.equal(isMonitorAccount(null), false);
});

test('monitor: event categories', () => {
  assert.equal(categoryOf(row({ action: 'LOGIN' })), 'login');
  assert.equal(categoryOf(row({ action: 'LOGIN_FAILED' })), 'login');
  assert.equal(categoryOf(row({ action: 'LOGOUT' })), 'logout');
  assert.equal(categoryOf(row({ action: 'SESSION_EXPIRED' })), 'logout');
  assert.equal(categoryOf(row({ action: 'PROJECT_OPENED' })), 'project_open');
  assert.equal(categoryOf(row({ action: 'PROJECT_CLOSED' })), 'project_open');
  assert.equal(categoryOf(row({ action: 'PROJECT_UPDATED' })), 'project');
  assert.equal(categoryOf(row({ action: 'CONTRACT_PAYMENT_ADDED' })), 'project');
  assert.equal(categoryOf(row({ action: 'PROGRESS_WEIGHTS_UPDATED' })), 'wbs');
  assert.equal(categoryOf(row({ action: 'ACTIVITY_ADDED' })), 'activity_create');
  assert.equal(categoryOf(row({ action: 'ACTIVITY_DELETED' })), 'activity_delete');
  assert.equal(categoryOf(row({ action: 'ACTIVITY_UPDATED', fieldName: 'actualStartDate' })), 'schedule');
  assert.equal(categoryOf(row({ action: 'ACTIVITY_UPDATED', fieldName: 'plannedDuration' })), 'schedule');
  assert.equal(categoryOf(row({ action: 'ACTIVITY_UPDATED', fieldName: 'progressPercent', oldValue: '40', newValue: '60' })), 'progress');
  assert.equal(categoryOf(row({ action: 'ACTIVITY_UPDATED', fieldName: 'progressPercent', oldValue: '90', newValue: '100' })), 'completion');
  assert.equal(categoryOf(row({ action: 'ACTIVITY_UPDATED', fieldName: 'section' })), 'wbs');
  assert.equal(categoryOf(row({ action: 'ACTIVITY_UPDATED', fieldName: 'remarks' })), 'activity_edit');
  assert.equal(categoryOf(row({ action: 'REBASELINED' })), 'schedule');
  assert.equal(categoryOf(row({ action: 'ACCESS_CHANGED' })), 'admin');
  assert.equal(categoryOf(row({ action: 'AUDIT_VIEWED' })), 'admin');
});

test('monitor: India date/time and DD-MM-YYYY values', () => {
  assert.equal(fmtDate('2026-12-19T06:46:10.000Z'), '19-12-2026');
  assert.equal(fmtTime('2026-12-19T06:46:10.000Z'), '12:16 PM');
  assert.equal(fmtValue('2026-12-08'), '08-12-2026');
  assert.equal(fmtValue(null), '—');
  assert.equal(fmtValue('60'), '60');
});

test('monitor: one notification per save, each changed field listed, SWELECT format', () => {
  const base = { action: 'ACTIVITY_UPDATED', section: 'Solar PV Installation', activityId: 'CUS-080', activityName: 'Cable tray installation' };
  const [n, ...rest] = draftNotifications([
    row({ ...base, fieldName: 'actualStartDate', oldValue: '2026-12-06', newValue: '2026-12-08' }),
    row({ ...base, fieldName: 'actualEndDate', oldValue: null, newValue: '2026-12-12' }),
  ]);
  assert.equal(rest.length, 0);
  assert.equal(n.type, 'schedule');
  assert.equal(n.actorEmail, 'user@swelectes.com');
  assert.equal(n.metadata.changes.length, 2);
  assert.equal(n.metadata.auditIds.length, 2);
  for (const line of ['🔔 SWELECT ALERT', '👤 User: user@swelectes.com', '🕒 Date: 19-12-2026', '⏰ Time: 12:16 PM', '📂 Project: Rooftop 2MW MMD', '📌 Section: Solar PV Installation',
    '✏️ Action: Schedule Changed', 'Activity: CUS-080 Cable tray installation', 'Changed Field: Actual Start Date', 'Previous Value: 06-12-2026', 'New Value: 08-12-2026',
    'Changed Field: Actual Finish Date', '📩 Notification Recipient: plan@swelectes.com']) assert.ok(n.message.includes(line), line);
  assert.match(alertBody(n as never), /Actual Start Date: 06-12-2026 → 08-12-2026 \(\+1 more\)/);
});

test('monitor: different actors, activities or categories are separate notifications', () => {
  const d = draftNotifications([
    row({ action: 'LOGIN', userEmail: 'admin@swelectes.com', projectId: 'GLOBAL', fieldName: 'signIn' }),
    row({ action: 'LOGIN', userEmail: 'user@swelectes.com', projectId: 'GLOBAL', fieldName: 'signIn' }),
    row({ action: 'ACTIVITY_UPDATED', activityId: 'A1', fieldName: 'progressPercent', oldValue: '10', newValue: '20' }),
    row({ action: 'ACTIVITY_UPDATED', activityId: 'A1', fieldName: 'actualStartDate', oldValue: null, newValue: '2026-12-01' }),
    row({ action: 'ACTIVITY_UPDATED', activityId: 'A2', fieldName: 'progressPercent', oldValue: '100', newValue: '80' }),
  ]);
  assert.equal(d.length, 5);
  assert.equal(d[0].projectId, null);
  assert.ok(!d[0].message.includes('Project:'));
  assert.equal(d.find((x) => x.metadata.activityId === 'A2')?.metadata.actionLabel, 'Activity Reopened');
  assert.ok(d.every((x) => x.message.endsWith(`Notification Recipient: ${MONITOR_EMAIL}`)));
});

test('monitor: a deleted activity keeps its name; access fields are not shown as changes', () => {
  const [del] = draftNotifications([row({ action: 'ACTIVITY_DELETED', activityId: 'X-9', activityName: 'Fencing' })]);
  assert.equal(del.metadata.activityName, 'Fencing');
  const [exp] = draftNotifications([row({ action: 'AUDIT_EXPORTED', projectId: 'GLOBAL', fieldName: 'export', newValue: 'Live Activity Monitor exported as PDF (3 entries)' })]);
  assert.equal(exp.metadata.changes.length, 0);
  assert.match(exp.metadata.details ?? '', /PDF \(3 entries\)/);
});
