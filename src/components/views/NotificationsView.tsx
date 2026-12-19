'use client';
// Central Monitoring Notifications (plan@swelectes.com only) and the header bell.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, BellRing, Check, CheckCheck, Eye, EyeOff, FolderOpen, ListChecks, Search, Settings2, Smartphone, Trash2, X } from 'lucide-react';
import { useApp } from '../AppShell';
import { Badge, Button, C, Card, Empty, Input, Select, Spinner } from '../ui';
import { PageTitle } from '../mkt';
import { api } from '@/lib/api';
import { alertBody, fmtDate, fmtTime, fmtValue, MONITOR_EMAIL, NOTIFY_TYPES, type MonitorNotification, type NotificationPrefs, type NotifyType } from '@/lib/monitor';
import { currentPushEndpoint, showBrowserAlert, subscribePush, thisDevice, unsubscribePush, useMonitorSignal } from '@/lib/monitorLive';

const TYPE_COLOR: Record<NotifyType, string> = {
  login: C.slate, logout: C.slate, project_open: C.blue, project: C.gold, wbs: C.violet, activity_create: C.emerald, activity_edit: C.cyan,
  activity_delete: C.rose, schedule: C.orange, progress: C.amber, completion: C.emerald, admin: '#94a3b8',
};
const typeLabel = (t: string) => NOTIFY_TYPES.find((x) => x.key === t)?.label ?? t;
const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${fmtDate(iso)} ${fmtTime(iso)}`;
};
/** Tells the bell and the page to reload after a change made in the other one. */
const CHANGED = 'swelect:notifications-changed';
const changed = () => window.dispatchEvent(new Event(CHANGED));
const OPEN_KEY = 'swelect.openNotification';

/** Opens the project (and its activity, in the Master Schedule filter) a notification is about. */
function useOpenRelated() {
  const { projects, openProject, toast } = useApp();
  return (n: MonitorNotification, activity: boolean) => {
    if (!n.projectId || !projects.some((p) => p.id === n.projectId)) { toast('That project is no longer available.', 'err'); return; }
    if (activity && n.metadata.activityId) { try { sessionStorage.setItem('swelect.focusActivity', n.metadata.activityId); } catch { /* ignore */ } }
    openProject(n.projectId, 'schedule');
  };
}

// ───────────────────────── header bell ─────────────────────────
export function NotificationBell() {
  const { setView, toast } = useApp();
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<MonitorNotification[] | null>(null);
  const [open, setOpen] = useState(false);
  const seen = useRef<Set<string> | null>(null);
  const prefs = useRef<NotificationPrefs | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async (alert: boolean) => {
    try {
      const r = await api.notifications({ limit: 8 });
      setItems(r.items); setUnread(r.unread);
      const fresh = seen.current ? r.items.filter((n) => !seen.current!.has(n.id) && !n.isRead) : [];
      seen.current = new Set([...(seen.current ?? []), ...r.items.map((n) => n.id)]);
      // In-app browser alert while the tab is in the background (if this device has no push subscription, which alerts by itself)
      if (alert && fresh.length && document.visibilityState === 'hidden') {
        prefs.current ??= (await api.notificationPrefs().catch(() => null))?.prefs ?? null;
        if (prefs.current?.browserNotificationsEnabled && !(await currentPushEndpoint())) for (const n of fresh.slice(0, 5)) await showBrowserAlert({ id: n.id, title: n.title, body: alertBody(n) });
      }
    } catch { /* offline or signed out: the bell just keeps its last state */ }
  }, []);
  useEffect(() => { void refresh(false); }, [refresh]);
  useEffect(() => { const h = () => { prefs.current = null; void refresh(false); }; window.addEventListener(CHANGED, h); return () => window.removeEventListener(CHANGED, h); }, [refresh]);
  useMonitorSignal(true, (k) => { if (k !== 'activity') void refresh(true); });
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const go = (id?: string) => { if (id) { try { sessionStorage.setItem(OPEN_KEY, id); } catch { /* ignore */ } } setOpen(false); setView('notifications'); changed(); };
  return (
    <div ref={box} className="relative">
      <button onClick={() => { setOpen((o) => !o); if (!open) void refresh(false); }} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} title="Monitoring notifications"
        className="relative flex items-center rounded-lg border border-dark-600 bg-dark-900 p-2 text-slate-300 hover:border-solar-amber/60 hover:text-white">
        {unread ? <BellRing className="h-4 w-4 text-solar-gold" /> : <Bell className="h-4 w-4" />}
        {unread > 0 && <span className="absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-brand-rose px-1 text-center font-mono text-[10px] font-bold leading-[18px] text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-[min(92vw,380px)] overflow-hidden rounded-xl border border-dark-600 bg-[#0d121c] shadow-2xl">
          <div className="flex items-center justify-between border-b border-dark-700 px-3 py-2.5">
            <span className="text-sm font-semibold text-white">Notifications <span className="text-xs font-normal text-slate-400">({unread} unread)</span></span>
            {unread > 0 && <button className="flex items-center gap-1 text-xs text-solar-gold hover:underline" onClick={async () => { try { setUnread((await api.markNotifications('all', true)).unread); void refresh(false); changed(); } catch (e) { toast((e as Error).message, 'err'); } }}><CheckCheck className="h-3.5 w-3.5" />Mark all as read</button>}
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {!items ? <Spinner /> : !items.length ? <div className="p-6 text-center text-sm text-slate-400">No notifications yet.</div> : items.map((n) => (
              <button key={n.id} onClick={() => go(n.id)} className={`flex w-full gap-2.5 border-b border-dark-800 px-3 py-2.5 text-left hover:bg-dark-800/70 ${n.isRead ? '' : 'bg-solar-amber/[0.06]'}`}>
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.isRead ? 'bg-transparent' : 'bg-solar-gold'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-slate-100">{n.title}</span>
                  <span className="block truncate text-xs text-slate-400">{n.actorEmail}{n.metadata.projectName ? ` · ${n.metadata.projectName}` : ''}</span>
                  <span className="block text-[11px] text-slate-500">{ago(n.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
          <button onClick={() => go()} className="block w-full border-t border-dark-700 px-3 py-2.5 text-center text-xs font-semibold text-solar-gold hover:bg-dark-800">View all notifications</button>
        </div>
      )}
    </div>
  );
}

// ───────────────────────── page ─────────────────────────
export default function NotificationsView() {
  const { toast } = useApp();
  const openRelated = useOpenRelated();
  const [tab, setTab] = useState<'feed' | 'settings'>('feed');
  const [items, setItems] = useState<MonitorNotification[] | null>(null);
  const [more, setMore] = useState(false);
  const [unread, setUnread] = useState(0);
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState<'all' | 'unread' | 'read'>('all');
  const [sel, setSel] = useState<string | null>(() => { try { const v = sessionStorage.getItem(OPEN_KEY); sessionStorage.removeItem(OPEN_KEY); return v; } catch { return null; } });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async (append = false) => {
    try {
      const before = append && items?.length ? items[items.length - 1].createdAt : undefined;
      const r = await api.notifications({ limit: 50, unread: status === 'unread', type: type || undefined, q: q.trim() || undefined, before });
      setItems((cur) => (append && cur ? [...cur, ...r.items] : r.items)); setMore(r.more); setUnread(r.unread); setErr('');
    } catch (e) { setErr((e as Error).message); setItems((c) => c ?? []); }
  }, [items, status, type, q]);
  // reload when the filters change (search waits a moment while typing)
  useEffect(() => { const t = setTimeout(() => void load(false), q ? 300 : 0); return () => clearTimeout(t); }, [status, type, q]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const h = () => void load(false); window.addEventListener(CHANGED, h); return () => window.removeEventListener(CHANGED, h); }, [load]);
  useMonitorSignal(true, (k) => { if (k !== 'activity') void load(false); });
  // pick up a notification chosen in the bell while this page is already open
  useEffect(() => { const h = () => { try { const v = sessionStorage.getItem(OPEN_KEY); if (v) { sessionStorage.removeItem(OPEN_KEY); setSel(v); } } catch { /* ignore */ } }; window.addEventListener(CHANGED, h); return () => window.removeEventListener(CHANGED, h); }, []);

  const view = useMemo(() => (items ?? []).filter((n) => status !== 'read' || n.isRead), [items, status]);
  const current = view.find((n) => n.id === sel) ?? (items ?? []).find((n) => n.id === sel) ?? null;
  // opening an unread notification marks it read
  useEffect(() => {
    if (current && !current.isRead) {
      api.markNotifications([current.id], true).then((r) => { setUnread(r.unread); setItems((c) => c?.map((n) => (n.id === current.id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n)) ?? c); changed(); }).catch(() => undefined);
    }
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (key: string, fn: () => Promise<{ unread: number }>, done: string) => {
    setBusy(key);
    try { setUnread((await fn()).unread); await load(false); changed(); toast(done); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };

  if (err && !items?.length) return <Card><div className="p-2 text-sm text-rose-300">{err}</div></Card>;
  return (
    <div className="space-y-5">
      <PageTitle icon={<Bell className="h-5 w-5" />} title="Central Monitoring Notifications" subtitle={<>Every sign-in, project and activity change by other users. Delivered only to <b className="text-solar-gold">{MONITOR_EMAIL}</b>.</>}
        right={<div className="flex gap-2"><Button size="sm" variant={tab === 'feed' ? 'primary' : 'outline'} onClick={() => setTab('feed')}><ListChecks className="h-4 w-4" />Feed{unread ? ` (${unread})` : ''}</Button><Button size="sm" variant={tab === 'settings' ? 'primary' : 'outline'} onClick={() => setTab('settings')}><Settings2 className="h-4 w-4" />Settings</Button></div>} />
      {tab === 'settings' ? <NotificationSettings /> : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          <Card bodyClass="p-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-dark-700 p-3">
              <div className="relative min-w-[170px] flex-1"><Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" /><Input placeholder="Search user, project, activity…" value={q} onChange={(e) => setQ(e.target.value)} className="w-full py-1.5 pl-8 text-xs" /></div>
              <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-auto py-1.5 text-xs"><option value="all">All</option><option value="unread">Unread</option><option value="read">Read</option></Select>
              <Select value={type} onChange={(e) => setType(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All types</option>{NOTIFY_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select>
              <Button size="sm" variant="outline" disabled={!unread} loading={busy === 'all'} onClick={() => act('all', () => api.markNotifications('all', true), 'All marked as read')}><CheckCheck className="h-3.5 w-3.5" />Mark all as read</Button>
              <Button size="sm" variant="outline" loading={busy === 'clear'} onClick={() => { if (confirm('Delete all read notifications? This cannot be undone. (Activity History keeps every event.)')) void act('clear', () => api.deleteNotifications('read'), 'Read notifications cleared'); }}><Trash2 className="h-3.5 w-3.5" />Clear read</Button>
            </div>
            {!items ? <Spinner /> : !view.length ? <div className="p-6"><Empty icon={<Bell className="h-6 w-6" />} title="No notifications" text={q || type || status !== 'all' ? 'Nothing matches these filters.' : 'When other users sign in or change something, it appears here.'} /></div> : (
              <div>
                {view.map((n) => (
                  <button key={n.id} onClick={() => setSel(n.id)} className={`flex w-full gap-3 border-b border-dark-800 px-3 py-2.5 text-left hover:bg-dark-800/60 ${sel === n.id ? 'bg-dark-800' : n.isRead ? '' : 'bg-solar-amber/[0.06]'}`}>
                    <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${n.isRead ? 'bg-transparent ring-1 ring-dark-600' : 'bg-solar-gold'}`} title={n.isRead ? 'Read' : 'Unread'} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2"><span className={`truncate text-sm ${n.isRead ? 'text-slate-300' : 'font-semibold text-white'}`}>{n.title}</span><Badge color={TYPE_COLOR[n.type]} className="shrink-0">{typeLabel(n.type)}</Badge></span>
                      <span className="block truncate text-xs text-slate-400">{n.actorEmail}{n.metadata.projectName ? ` · ${n.metadata.projectName}` : ''}{n.metadata.changes[0] ? ` · ${n.metadata.changes[0].label}: ${fmtValue(n.metadata.changes[0].old)} → ${fmtValue(n.metadata.changes[0].new)}` : ''}</span>
                    </span>
                    <span className="shrink-0 text-right font-mono text-[11px] text-slate-500">{fmtTime(n.createdAt)}<br />{fmtDate(n.createdAt)}</span>
                  </button>
                ))}
                {more && <div className="p-3 text-center"><Button size="sm" variant="outline" onClick={() => void load(true)}>Load older</Button></div>}
              </div>
            )}
          </Card>
          <div className="xl:sticky xl:top-24 xl:self-start">
            {!current ? <Card><div className="p-4 text-center text-sm text-slate-400">Choose a notification to see the details and the change comparison.</div></Card> : (
              <Card title={current.metadata.actionLabel} subtitle={`${fmtDate(current.createdAt)} · ${fmtTime(current.createdAt)}`} right={<button onClick={() => setSel(null)} aria-label="Close" className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>}>
                <div className="space-y-3 text-sm">
                  <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5">
                    {([['User', current.actorEmail ?? '—'], ['Role', current.actorRole ?? '—'], ['Project', current.metadata.projectName ?? '—'], ['Section', current.metadata.section ?? '—'],
                      ['Activity', [current.metadata.activityId, current.metadata.activityName].filter(Boolean).join(' ') || '—'], ['Type', typeLabel(current.type)], ['Recipient', MONITOR_EMAIL]] as [string, string][])
                      .map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-400">{k}</dt><dd className="break-words text-slate-100">{v}</dd></div>)}
                  </dl>
                  {current.metadata.changes.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold uppercase text-slate-400">What changed</div>
                      {current.metadata.changes.map((c, i) => (
                        <div key={i} className="rounded-lg border border-dark-600 bg-dark-900 p-2.5">
                          <div className="mb-1 text-xs font-semibold text-slate-300">{c.label}</div>
                          <div className="grid grid-cols-2 gap-2">
                            <div><div className="text-[10px] uppercase text-slate-500">Previous</div><div className="break-words font-mono text-[13px] text-rose-300">{fmtValue(c.old)}</div></div>
                            <div><div className="text-[10px] uppercase text-slate-500">Updated</div><div className="break-words font-mono text-[13px] text-emerald-300">{fmtValue(c.new)}</div></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {current.metadata.details && <div className="rounded-lg border border-dark-600 bg-dark-900 p-2.5 text-slate-200">{current.metadata.details}</div>}
                  <details className="rounded-lg border border-dark-700 bg-dark-950 p-2.5"><summary className="cursor-pointer text-xs text-slate-400">Full message</summary><pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-slate-300">{current.message}</pre></details>
                  <div className="flex flex-wrap gap-2">
                    {current.projectId && <Button size="sm" onClick={() => openRelated(current, false)}><FolderOpen className="h-3.5 w-3.5" />Open project</Button>}
                    {current.projectId && current.metadata.activityId && current.type !== 'activity_delete' && <Button size="sm" variant="outline" onClick={() => openRelated(current, true)}>Open activity</Button>}
                    <Button size="sm" variant="outline" loading={busy === 'read'} onClick={() => act('read', () => api.markNotifications([current.id], !current.isRead), current.isRead ? 'Marked as unread' : 'Marked as read')}>{current.isRead ? <><EyeOff className="h-3.5 w-3.5" />Mark as unread</> : <><Eye className="h-3.5 w-3.5" />Mark as read</>}</Button>
                    <Button size="sm" variant="danger" loading={busy === 'del'} onClick={() => { if (confirm('Delete this notification? (Activity History keeps the event.)')) void act('del', async () => { const r = await api.deleteNotifications([current.id]); setSel(null); return r; }, 'Notification deleted'); }}><Trash2 className="h-3.5 w-3.5" />Delete</Button>
                  </div>
                </div>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ───────────────────────── settings ─────────────────────────
function NotificationSettings() {
  const { toast } = useApp();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [devices, setDevices] = useState<{ endpoint: string; device: string | null; since: string }[]>([]);
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const perm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  const reload = useCallback(async () => {
    try {
      const [p, d, ep] = await Promise.all([api.notificationPrefs(), api.pushInfo(), currentPushEndpoint()]);
      setPrefs(p.prefs); setDevices(d.devices); setHere(ep && d.devices.some((x) => x.endpoint === ep) ? ep : null);
    } catch (e) { toast((e as Error).message, 'err'); }
  }, [toast]);
  useEffect(() => { void reload(); }, [reload]);
  const save = async (patch: Partial<NotificationPrefs>) => {
    try { setPrefs((await api.saveNotificationPrefs(patch)).prefs); changed(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const enableDevice = async () => {
    setBusy('push');
    try {
      const { publicKey } = await api.pushInfo();
      const sub = await subscribePush(publicKey);
      await api.pushSubscribe(sub.toJSON(), thisDevice());
      if (!prefs?.browserNotificationsEnabled) await save({ browserNotificationsEnabled: true });
      await reload();
      toast('Alerts are on for this device');
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };
  const disableDevice = async () => {
    setBusy('push');
    try { const ep = await unsubscribePush(); if (ep) await api.pushUnsubscribe(ep); await reload(); toast('Alerts are off for this device'); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };
  if (!prefs) return <Spinner />;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="What to notify about" subtitle={`Notifications always go to ${MONITOR_EMAIL} only; the recipient is fixed. Your own actions are recorded in Activity History but never notified to yourself.`}>
        <div className="divide-y divide-dark-800">
          {NOTIFY_TYPES.map((t) => (
            <label key={t.key} className="flex cursor-pointer items-center justify-between gap-3 py-2.5">
              <span><span className="block text-sm text-slate-100">{t.label}</span><span className="block text-xs text-slate-500">{t.hint}</span></span>
              <input type="checkbox" className="h-4 w-4 accent-amber-500" checked={prefs[t.pref]} onChange={(e) => void save({ [t.pref]: e.target.checked })} />
            </label>
          ))}
        </div>
      </Card>
      <Card title="Browser & phone alerts" subtitle="Pop-up alerts on this device, also when the app is in the background or closed (where the browser supports it). Free, no extra service.">
        <div className="space-y-3 text-sm">
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span><span className="block text-slate-100">Browser / phone alerts</span><span className="block text-xs text-slate-500">Master switch for all devices</span></span>
            <input type="checkbox" className="h-4 w-4 accent-amber-500" checked={prefs.browserNotificationsEnabled} onChange={(e) => void save({ browserNotificationsEnabled: e.target.checked })} />
          </label>
          <div className="rounded-lg border border-dark-600 bg-dark-900 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-slate-200"><Smartphone className="h-4 w-4 text-solar-gold" />This device: {here ? <b className="text-emerald-300">alerts on</b> : <span className="text-slate-400">alerts off</span>}</span>
              {here ? <Button size="sm" variant="outline" loading={busy === 'push'} onClick={() => void disableDevice()}><BellOff className="h-3.5 w-3.5" />Turn off</Button>
                : <Button size="sm" loading={busy === 'push'} disabled={perm === 'unsupported'} onClick={() => void enableDevice()}><BellRing className="h-3.5 w-3.5" />Turn on</Button>}
            </div>
            {perm === 'denied' && <p className="mt-2 text-xs text-rose-300">Notifications are blocked for this site in the browser settings. Allow them there first.</p>}
            {perm === 'unsupported' && <p className="mt-2 text-xs text-slate-400">This browser has no notifications. On iPhone/iPad: Share → Add to Home Screen, open the app from there, then turn this on.</p>}
          </div>
          {devices.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-semibold uppercase text-slate-400">Devices with alerts ({devices.length})</div>
              <ul className="space-y-1">{devices.map((d) => <li key={d.endpoint} className="flex items-center justify-between rounded border border-dark-700 px-2.5 py-1.5 text-xs text-slate-300"><span>{d.device ?? 'Device'}{d.endpoint === here ? ' (this one)' : ''}</span><span className="text-slate-500">since {fmtDate(d.since)}</span></li>)}</ul>
            </div>
          )}
          <p className="flex items-start gap-1.5 text-xs text-slate-500"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />Each event alerts once per device. Clicking an alert opens it here.</p>
        </div>
      </Card>
    </div>
  );
}
