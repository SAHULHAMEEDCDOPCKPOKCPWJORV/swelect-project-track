/**
 * WhatsApp alerts: when a watched account (by default user@ and admin@) signs in, opens a project
 * or changes anything, the owner gets a WhatsApp message with the date and time (India time).
 * Sent through Green-API (a WhatsApp linked by QR code, like WhatsApp Web), or Meta's WhatsApp Cloud API.
 * The keys and the owner's number are kept in Connections & Settings (or the env vars of the same names).
 */
import type { AuditLog } from '@/lib/types';
import { getSecrets } from './config';
import { getSetting, setSetting } from './db';

export const DEFAULT_WATCH = ['user@swelectes.com', 'admin@swelectes.com'];

const LABEL: Record<string, string> = {
  LOGIN: '🔑 Signed in',
  LOGIN_FAILED: '⚠️ FAILED sign-in attempt',
  LOGOUT: '🚪 Signed out',
  PROJECT_OPENED: '📂 Opened project',
  PROJECT_UNLOCKED: '📂 Unlocked project',
  PROJECT_UNLOCK_FAILED: '⚠️ Wrong project password',
  ACTIVITY_UPDATED: '✏️ Changed activity',
  ACTIVITY_ADDED: '➕ Added activity',
  ACTIVITY_DELETED: '🗑️ Deleted activity',
  PROJECT_CREATED: '🆕 Created project',
  PROJECT_UPDATED: '✏️ Changed project details',
  PROJECT_DELETED: '🗑️ Deleted project',
};
const label = (a: string) => LABEL[a] ?? `✏️ ${a.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}`;

/** 19-12-2026 11:25:04 AM, India time. */
export function istTime(iso: string): string {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('day')}-${g('month')}-${g('year')} ${g('hour')}:${g('minute')}:${g('second')} ${g('dayPeriod').toUpperCase()}`;
}

const FIELD: Record<string, string> = {
  progressPercent: 'Progress %', actualStartDate: 'Actual start', actualEndDate: 'Actual end', actualDuration: 'Actual duration',
  plannedStartDate: 'Planned start', plannedEndDate: 'Planned end', plannedDuration: 'Planned duration', completedQty: 'Completed qty',
  remarks: 'Remarks', status: 'Status', delayReason: 'Delay reason', incharge: 'In-charge', activityName: 'Activity name', notApplicable: 'NA',
};
const cut = (s: unknown, n: number) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

const dmy = (v: unknown) => { const t = String(v ?? ''); const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : t; };

function line(l: AuditLog): string {
  const parts = [`🕒 ${istTime(l.timestamp)}`, label(l.action)];
  if (l.projectName) parts.push(`Project: ${cut(l.projectName, 70)}`);
  if (l.section) parts.push(`Section: ${cut(l.section, 50)}`);
  if (l.activityId || l.activityName) parts.push(`Activity: ${cut([l.activityId, l.activityName].filter(Boolean).join(' '), 80)}`);
  const quiet = l.action === 'LOGIN' || l.action === 'PROJECT_OPENED' || l.action === 'PROJECT_UNLOCKED';
  if (l.fieldName && !['signIn', 'projectPassword', 'opened'].includes(l.fieldName)) parts.push(`Change: ${FIELD[l.fieldName] ?? cut(l.fieldName, 40)}: ${cut(dmy(l.oldValue) || '—', 50)} → ${cut(dmy(l.newValue) || '—', 70)}`);
  else if (!quiet && l.newValue) parts.push(cut(l.newValue, 140));
  return parts.join('\n');
}

/** The messages to send for these log rows: one per account, at most 8 changes listed each. */
export function buildMessages(logs: AuditLog[], watch: string[]): string[] {
  const w = new Set(watch.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const by = new Map<string, AuditLog[]>();
  for (const l of logs) {
    const e = String(l.userEmail ?? '').trim().toLowerCase();
    if (!w.has(e)) continue;
    by.set(e, [...(by.get(e) ?? []), l]);
  }
  return [...by.entries()].map(([email, rows]) => {
    const shown = rows.slice(0, 10).map(line);
    const more = rows.length > 10 ? `\n…and ${rows.length - 10} more change(s). See Activity History.` : '';
    return `🔔 SWELECT alert\n👤 ${email}\n\n${shown.join('\n\n')}${more}`;
  });
}

export async function whatsappConfig() {
  const s = await getSecrets();
  const watch = (s.WHATSAPP_WATCH ? s.WHATSAPP_WATCH.split(/[\s,;]+/) : DEFAULT_WATCH).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const greenUrl = (s.GREENAPI_URL?.trim() || 'https://api.green-api.com').replace(/\/+$/, '');
  return {
    to: s.WHATSAPP_PHONE?.replace(/\D/g, ''), token: s.WHATSAPP_TOKEN, phoneId: s.WHATSAPP_PHONE_ID?.replace(/\D/g, ''), template: s.WHATSAPP_TEMPLATE?.trim(), watch,
    greenId: s.GREENAPI_ID?.replace(/\D/g, ''), greenToken: s.GREENAPI_TOKEN?.trim(), greenUrl: /^https:\/\/[a-z0-9.-]+$/i.test(greenUrl) ? greenUrl : 'https://api.green-api.com',
  };
}
/** Connected through Green-API (WhatsApp linked by QR code) or Meta's Cloud API. */
export const isReady = (c: { to?: string; token?: string; phoneId?: string; greenId?: string; greenToken?: string }) => !!c.to && (!!(c.greenId && c.greenToken) || !!(c.token && c.phoneId));
type Cfg = Awaited<ReturnType<typeof whatsappConfig>>;

/** A template variable cannot hold new lines, tabs or more than 4 spaces in a row. */
export const oneLine = (t: string) => t.replace(/\n{2,}/g, ' ‖ ').replace(/\n/g, ' · ').replace(/\s+/g, ' ').trim().slice(0, 1000);

/** Sends one WhatsApp message (Green-API when set, otherwise Meta's Cloud API). Throws with a readable reason when it fails. */
export async function sendWhatsApp(text: string, cfg?: Cfg): Promise<void> {
  const c = cfg ?? (await whatsappConfig());
  if (!isReady(c)) throw new Error('WhatsApp is not set up: add the Instance ID, API token and your number in Connections & Settings.');
  if (c.greenId && c.greenToken) {
    const r = await fetch(`${c.greenUrl}/waInstance${c.greenId}/sendMessage/${encodeURIComponent(c.greenToken)}`, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chatId: `${c.to}@c.us`, message: text.slice(0, 4000) }),
    });
    const j = (await r.json().catch(() => null)) as { idMessage?: string; message?: string } | null;
    console.log('[whatsapp] green-api send', r.status, j?.idMessage ? 'sent' : JSON.stringify(j)?.slice(0, 200));
    if (r.ok && j?.idMessage) return;
    const why = r.status === 401 || r.status === 403 ? 'wrong Instance ID or API token' : r.status === 466 ? 'free plan limit reached' : j?.message || (r.ok ? 'WhatsApp is not linked yet: scan the QR code in the Green-API console' : 'no answer');
    throw new Error(`WhatsApp send failed (${r.status}): ${why}`);
  }
  const msg = c.template
    ? { type: 'template', template: { name: c.template, language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: oneLine(text) }] }] } }
    : { type: 'text', text: { preview_url: false, body: text.slice(0, 4000) } };
  const r = await fetch(`https://graph.facebook.com/v25.0/${c.phoneId}/messages`, {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
    headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: c.to, ...msg }),
  });
  if (r.ok) return;
  const j = (await r.json().catch(() => null)) as { error?: { message?: string; error_data?: { details?: string } } } | null;
  throw new Error(`WhatsApp send failed (${r.status}): ${j?.error?.error_data?.details || j?.error?.message || 'no answer'}`);
}

async function notify(logs: AuditLog[]) {
  if (process.env.SWELECT_STORE === 'memory' && !process.env.WHATSAPP_PHONE) return; // local/tests: nothing to send
  const cfg = await whatsappConfig();
  if (!isReady(cfg)) return;
  for (const m of buildMessages(logs, cfg.watch)) await sendWhatsApp(m, cfg).catch((e) => console.error('[whatsapp]', (e as Error).message));
}

/** Called for every new activity-history row; never slows down or breaks the change itself. */
export function queueWhatsApp(logs: AuditLog[]): void {
  // Only fresh changes: restored history rows (old timestamps) are never sent.
  const now = Date.now();
  logs = logs.filter((l) => l.userEmail && Math.abs(now - Date.parse(l.timestamp)) < 5 * 60_000);
  if (!logs.length) return;
  const job = () => notify(logs).catch((e) => console.error('[whatsapp]', (e as Error).message));
  import('next/server')
    .then(({ after }) => { try { after(job); } catch { void job(); } })
    .catch(() => void job());
}

/** Phone/computer and browser, from the browser's user-agent text. */
export function deviceOf(ua: string, installed: boolean): string {
  const os = /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'Windows PC' : /Macintosh|Mac OS X/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Unknown device';
  const br = installed ? 'installed app' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os}, ${br}`;
}

/** The app was opened (or reloaded) by a signed-in user: alert if it is a watched account. Reloads within 2 minutes are not sent again. */
export function queueAppOpened(email: string, device: string): void {
  const job = async () => {
    const cfg = await whatsappConfig();
    const e = email.trim().toLowerCase();
    if (!isReady(cfg) || !cfg.watch.includes(e)) return;
    const key = `whatsapp.lastOpen.${e}`, now = Date.now();
    const last = await getSetting<number>(key, 0).catch(() => 0);
    if (now - Number(last || 0) < 2 * 60_000) return;
    await setSetting(key, now).catch(() => undefined);
    await sendWhatsApp(`🔔 SWELECT alert\n👤 ${e}\n\n🕒 ${istTime(new Date(now).toISOString())}\n📱 Opened the app\nDevice: ${device}`, cfg);
  };
  const run = () => job().catch((err) => console.error('[whatsapp]', (err as Error).message));
  if (process.env.SWELECT_STORE === 'memory' && !process.env.WHATSAPP_PHONE) return;
  import('next/server').then(({ after }) => { try { after(run); } catch { void run(); } }).catch(() => void run());
}

/** Green-API link state: authorized, notAuthorized, blocked, starting… (for the test button). */
export async function whatsappState(): Promise<string> {
  const c = await whatsappConfig();
  if (!c.greenId || !c.greenToken) return 'not set';
  const r = await fetch(`${c.greenUrl}/waInstance${c.greenId}/getStateInstance/${encodeURIComponent(c.greenToken)}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  const j = (await r.json().catch(() => null)) as { stateInstance?: string } | null;
  console.log('[whatsapp] green-api state', r.status, j?.stateInstance);
  if (r.status === 401 || r.status === 403) return 'wrong Instance ID or API token';
  return j?.stateInstance ?? `no answer (${r.status})`;
}
