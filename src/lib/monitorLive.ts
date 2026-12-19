'use client';
// Instant refresh for the bell, the notifications page and the Live Activity Monitor.
// The server sends a data-free signal on the Supabase Realtime channel "swelect-monitor" whenever a new
// history entry or notification is recorded; this hook then calls `onSignal`, and the page reloads
// through the signed-in API (which checks the account). No data travels on the public channel.
// If the channel is down, a light check runs every 60 s instead (only then), and when the app comes back.
import { useEffect, useRef, useState } from 'react';

const TOPIC = 'swelect-monitor';

export function useMonitorSignal(enabled: boolean, onSignal: (kind: 'activity' | 'notify' | 'check') => void): 'live' | 'fallback' | 'off' {
  const [state, setState] = useState<'live' | 'fallback' | 'off'>('off');
  const cb = useRef(onSignal);
  cb.current = onSignal;
  useEffect(() => {
    if (!enabled) return;
    let stopped = false, up = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const fire = (kind: 'activity' | 'notify' | 'check') => { clearTimeout(debounce); debounce = setTimeout(() => !stopped && cb.current(kind), 250); };
    const fallback = () => { clearInterval(timer); if (!up) timer = setInterval(() => document.visibilityState === 'visible' && fire('check'), 60_000); };
    const onVisible = () => document.visibilityState === 'visible' && fire('check');
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    setState('fallback');
    fallback();
    let remove: (() => void) | undefined;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (url && key) {
      import('@supabase/supabase-js').then(({ createClient }) => {
        if (stopped) return;
        const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
        const ch = sb.channel(TOPIC)
          .on('broadcast', { event: 'change' }, (m) => fire((m.payload as { kind?: string })?.kind === 'notify' ? 'notify' : 'activity'))
          .subscribe((s) => {
            const was = up;
            up = s === 'SUBSCRIBED';
            setState(up ? 'live' : 'fallback');
            if (up && !was) fire('check'); // catch anything missed while (re)connecting
            fallback();
          });
        remove = () => { void sb.removeChannel(ch); };
      }).catch(() => undefined);
    }
    return () => {
      stopped = true;
      clearInterval(timer); clearTimeout(debounce);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      remove?.();
      setState('off');
    };
  }, [enabled]);
  return state;
}

/** Browser / phone alerts: shows a notification for each new item (one per notification id, never twice). */
export async function showBrowserAlert(n: { id: string; title: string; body: string }) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts = { body: n.body, tag: n.id, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: `/?notification=${n.id}` } } as NotificationOptions;
    if (reg) await reg.showNotification(`SWELECT · ${n.title}`, opts);
    else new Notification(`SWELECT · ${n.title}`, opts);
  } catch { /* the browser refused: nothing else to do */ }
}

const b64ToBytes = (b64: string) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
/** Subscribes this device to push alerts (asks for permission). Returns the subscription or throws a readable error. */
export async function subscribePush(publicKey: string): Promise<PushSubscription> {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('This browser does not support notifications. On iPhone, add the app to the Home Screen first and open it from there.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser settings, then try again.');
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;
  const old = await reg.pushManager.getSubscription();
  if (old) return old;
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
}
export async function currentPushEndpoint(): Promise<string | null> {
  try { return (await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription())?.endpoint ?? null; } catch { return null; }
}
export async function unsubscribePush(): Promise<string | null> {
  const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription();
  if (!sub) return null;
  const ep = sub.endpoint;
  await sub.unsubscribe().catch(() => undefined);
  return ep;
}
export const thisDevice = () => {
  const ua = navigator.userAgent;
  const os = /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'Windows PC' : /Mac/i.test(ua) ? 'Mac' : 'Device';
  const br = window.matchMedia?.('(display-mode: standalone)').matches ? 'installed app' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os}, ${br}`;
};
