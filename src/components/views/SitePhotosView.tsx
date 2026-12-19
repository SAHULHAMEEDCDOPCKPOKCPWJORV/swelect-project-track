'use client';
// Site Photos: the site account takes a photo with the camera or uploads from the gallery; each photo is
// shrunk on the phone and saved straight away (no Save button). Everyone who can open the project sees them.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Download, Image as ImageIcon, ImagePlus, Loader2, RotateCcw, Trash2, Check, AlertTriangle, X } from 'lucide-react';
import { useApp } from '../AppShell';
import { Button, Card, Empty, Input, Select, Spinner } from '../ui';
import { PageTitle } from '../mkt';
import { canUploadPhotos, PHOTO_UPLOADER_EMAIL, type SitePhoto } from '@/lib/sitePhotos';
import { fmtDate, fmtTime } from '@/lib/monitor';
import { isActualsOnly, isViewOnly } from '@/lib/types';
import { useMonitorSignal } from '@/lib/monitorLive';

type Job = { key: string; name: string; state: 'shrinking' | 'uploading' | 'saved' | 'failed'; error?: string; file: File; source: 'camera' | 'gallery'; caption: string; section: string };

/** Resizes a photo in the browser (keeps the camera's rotation) and returns JPEG bytes. */
async function shrink(file: File, maxSide: number, quality: number): Promise<{ blob: Blob; w: number; h: number }> {
  let src: ImageBitmap | HTMLImageElement;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    src = await new Promise<HTMLImageElement>((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('This file is not a photo the browser can open.')); im.src = URL.createObjectURL(file); });
  }
  const w0 = 'naturalWidth' in src ? src.naturalWidth : src.width, h0 = 'naturalHeight' in src ? src.naturalHeight : src.height;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error('The photo could not be prepared.');
  g.drawImage(src, 0, 0, w, h);
  if ('close' in src) src.close();
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', quality));
  if (!blob) throw new Error('The photo could not be prepared.');
  return { blob, w, h };
}

const dayKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));
const kb = (n: number | null) => (n == null ? '' : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

export default function SitePhotosView() {
  const { project, activities, user, toast } = useApp();
  const pid = project?.id ?? '';
  const [photos, setPhotos] = useState<SitePhoto[] | null>(null);
  const [err, setErr] = useState('');
  const [jobs, setJobsState] = useState<Job[]>([]);
  const jobsRef = useRef<Job[]>([]); // the queue itself (state is only for showing it)
  const setJobs = useCallback((fn: (js: Job[]) => Job[]) => { jobsRef.current = fn(jobsRef.current); setJobsState(jobsRef.current); }, []);
  const [caption, setCaption] = useState('');
  const [section, setSection] = useState('');
  const [fSection, setFSection] = useState('');
  const [fDay, setFDay] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const uploader = canUploadPhotos(user);

  const load = useCallback(async () => {
    if (!pid) return;
    try {
      const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/photos`, { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Photos could not be loaded');
      // keep the links of photos already on screen (no flicker when the list refreshes)
      setPhotos((cur) => { const old = new Map((cur ?? []).map((p) => [p.id, p])); return (j.photos as SitePhoto[]).map((p) => (old.has(p.id) ? { ...p, url: old.get(p.id)!.url, thumbUrl: old.get(p.id)!.thumbUrl } : p)); });
      setErr('');
    } catch (e) { setErr((e as Error).message); setPhotos((c) => c ?? []); }
  }, [pid]);
  useEffect(() => { setPhotos(null); void load(); }, [load]);
  useMonitorSignal(!!pid && !uploader, (k) => { if (k !== 'notify') void load(); }); // new photos appear for viewers within seconds

  // upload queue: one photo at a time (keeps phones fast), saved as soon as it is chosen
  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (;;) {
        const j = jobsRef.current.find((x) => x.state === 'shrinking' && !x.error);
        if (!j) break;
        const set = (patch: Partial<Job>) => setJobs((js) => js.map((x) => (x.key === j.key ? { ...x, ...patch } : x)));
        try {
          const main = await shrink(j.file, 1920, 0.82);
          const thumb = await shrink(j.file, 480, 0.7).catch(() => null);
          set({ state: 'uploading' });
          const fd = new FormData();
          fd.append('photo', main.blob, j.name.replace(/\.[^.]+$/, '') + '.jpg');
          if (thumb) fd.append('thumb', thumb.blob, 'thumb.jpg');
          fd.append('caption', j.caption); fd.append('section', j.section); fd.append('source', j.source);
          fd.append('takenAt', new Date(j.file.lastModified || Date.now()).toISOString()); fd.append('width', String(main.w)); fd.append('height', String(main.h));
          const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/photos`, { method: 'POST', body: fd });
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || `Upload failed (${r.status})`);
          set({ state: 'saved' });
          await load();
        } catch (e) { set({ state: 'failed', error: (e as Error).message }); }
      }
    } finally { busy.current = false; }
  }, [pid, load, setJobs]);

  const add = (files: FileList | null, source: 'camera' | 'gallery') => {
    if (!files?.length) return;
    const list = [...files].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    if (!list.length) { toast('Please choose photos (JPEG, PNG, WebP or HEIC).', 'err'); return; }
    setJobs((js) => [...js.filter((j) => j.state !== 'saved'), ...list.map((file, i) => ({ key: `${Date.now()}-${i}-${file.name}`, name: file.name || 'photo.jpg', state: 'shrinking' as const, file, source, caption: caption.trim(), section }))]);
    setTimeout(() => void run(), 0);
  };
  const retry = (key: string) => { setJobs((js) => js.map((j) => (j.key === key ? { ...j, state: 'shrinking', error: undefined } : j))); setTimeout(() => void run(), 0); };

  const sections = useMemo(() => [...new Set(activities.map((a) => a.section).filter(Boolean))], [activities]);
  const view = useMemo(() => (photos ?? []).filter((p) => (!fSection || p.section === fSection) && (!fDay || dayKey(p.uploadedAt) === fDay)), [photos, fSection, fDay]);
  const days = useMemo(() => [...new Set((photos ?? []).map((p) => dayKey(p.uploadedAt)))], [photos]);
  const groups = useMemo(() => { const m = new Map<string, SitePhoto[]>(); for (const p of view) { const k = dayKey(p.uploadedAt); m.set(k, [...(m.get(k) ?? []), p]); } return [...m.entries()]; }, [view]);
  const cur = open != null ? view[open] : null;
  const canDelete = (p: SitePhoto) => (uploader && p.uploadedById === user.id) || (user.role === 'Admin' && !isActualsOnly(user) && !isViewOnly(user));
  const del = async (p: SitePhoto) => {
    if (!confirm('Delete this photo? It cannot be brought back (Activity History keeps a note of it).')) return;
    try {
      const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/photos/${p.id}`, { method: 'DELETE' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Delete failed');
      setOpen(null); toast('Photo deleted'); await load();
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  useEffect(() => {
    if (open == null) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); if (e.key === 'ArrowRight') setOpen((i) => (i == null ? i : Math.min(view.length - 1, i + 1))); if (e.key === 'ArrowLeft') setOpen((i) => (i == null ? i : Math.max(0, i - 1))); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, view.length]);

  if (!project) return <Card><div className="p-3 text-sm text-slate-400">Open a project to see its site photos.</div></Card>;
  const pending = jobs.filter((j) => j.state === 'shrinking' || j.state === 'uploading').length;

  return (
    <div className="space-y-5">
      <PageTitle icon={<Camera className="h-5 w-5" />} title="Site Photos" subtitle={<>{project.name} · {photos?.length ?? 0} photos{!uploader && <> · added by the site account ({PHOTO_UPLOADER_EMAIL})</>}</>} />

      {uploader && (
        <Card>
          <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto_auto] md:items-end">
            <label className="text-xs text-slate-400">Section (optional)
              <Select value={section} onChange={(e) => setSection(e.target.value)} className="mt-1 w-full"><option value="">No section</option>{sections.map((s) => <option key={s}>{s}</option>)}</Select>
            </label>
            <label className="text-xs text-slate-400">Note (optional)
              <Input value={caption} maxLength={200} onChange={(e) => setCaption(e.target.value)} placeholder="e.g. MMS erection, Block 2" className="mt-1 w-full" />
            </label>
            <Button className="h-12 px-5 text-base" onClick={() => cam.current?.click()}><Camera className="h-5 w-5" />Take photo</Button>
            <Button variant="outline" className="h-12 px-5 text-base" onClick={() => gal.current?.click()}><ImagePlus className="h-5 w-5" />Upload photos</Button>
          </div>
          {/* camera: opens the phone camera directly; gallery: choose one or many photos */}
          <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { add(e.target.files, 'camera'); e.target.value = ''; }} />
          <input ref={gal} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { add(e.target.files, 'gallery'); e.target.value = ''; }} />
          <p className="mt-2 text-xs text-slate-500">Photos are saved automatically as soon as you take or choose them. They are made smaller first (about 0.3–0.8 MB each).</p>
          {jobs.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {jobs.map((j) => (
                <li key={j.key} className="flex items-center gap-2 rounded-lg border border-dark-700 bg-dark-900 px-3 py-2 text-xs">
                  {j.state === 'saved' ? <Check className="h-4 w-4 text-emerald-400" /> : j.state === 'failed' ? <AlertTriangle className="h-4 w-4 text-rose-400" /> : <Loader2 className="h-4 w-4 animate-spin text-solar-gold" />}
                  <span className="min-w-0 flex-1 truncate text-slate-200">{j.source === 'camera' ? 'Camera photo' : j.name}</span>
                  <span className={j.state === 'failed' ? 'text-rose-300' : j.state === 'saved' ? 'text-emerald-300' : 'text-slate-400'}>{j.state === 'shrinking' ? 'Preparing…' : j.state === 'uploading' ? 'Saving…' : j.state === 'saved' ? 'Saved' : j.error}</span>
                  {j.state === 'failed' && <button onClick={() => retry(j.key)} className="flex items-center gap-1 text-solar-gold hover:underline"><RotateCcw className="h-3.5 w-3.5" />Retry</button>}
                </li>
              ))}
              {!pending && <li><button className="text-xs text-slate-400 hover:text-white" onClick={() => setJobs((js) => js.filter((j) => j.state === 'failed'))}>Clear list</button></li>}
            </ul>
          )}
        </Card>
      )}

      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-dark-700 p-3">
          <Select value={fDay} onChange={(e) => setFDay(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All dates</option>{days.map((d) => <option key={d} value={d}>{fmtDate(`${d}T06:00:00Z`)}</option>)}</Select>
          <Select value={fSection} onChange={(e) => setFSection(e.target.value)} className="w-auto max-w-[240px] py-1.5 text-xs"><option value="">All sections</option>{[...new Set((photos ?? []).map((p) => p.section).filter(Boolean) as string[])].map((s) => <option key={s}>{s}</option>)}</Select>
          <span className="ml-auto text-xs text-slate-400">{view.length} photo{view.length === 1 ? '' : 's'}</span>
        </div>
        {!photos ? <Spinner label="Loading photos…" /> : err && !photos.length ? <div className="p-4 text-sm text-rose-300">{err}</div> : !view.length ? (
          <div className="p-6"><Empty icon={<ImageIcon className="h-6 w-6" />} title="No site photos yet" text={uploader ? 'Take a photo or upload from the gallery. It is saved straight away.' : `Photos uploaded by ${PHOTO_UPLOADER_EMAIL} appear here.`} /></div>
        ) : (
          <div className="space-y-5 p-3">
            {groups.map(([d, list]) => (
              <div key={d}>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{fmtDate(`${d}T06:00:00Z`)} · {list.length}</div>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                  {list.map((p) => (
                    <button key={p.id} onClick={() => setOpen(view.indexOf(p))} className="group relative aspect-square overflow-hidden rounded-lg border border-dark-700 bg-dark-900">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.thumbUrl} alt={p.caption ?? 'Site photo'} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
                      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-4 text-left text-[10px] text-white">{fmtTime(p.uploadedAt)}{p.section ? ` · ${p.section}` : ''}</span>
                      {p.source === 'camera' && <Camera className="absolute right-1.5 top-1.5 h-3.5 w-3.5 text-white drop-shadow" />}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {cur && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-black/95" role="dialog" aria-label="Site photo">
          <div className="flex items-center justify-between gap-2 p-3 text-sm text-slate-200">
            <span className="min-w-0 truncate">{(open ?? 0) + 1} / {view.length} · {fmtDate(cur.uploadedAt)} {fmtTime(cur.uploadedAt)}</span>
            <div className="flex items-center gap-2">
              <a href={cur.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded-lg border border-dark-600 px-2.5 py-1.5 text-xs hover:border-solar-amber"><Download className="h-3.5 w-3.5" />Open full size</a>
              {canDelete(cur) && <button onClick={() => void del(cur)} className="flex items-center gap-1 rounded-lg border border-rose-500/50 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/10"><Trash2 className="h-3.5 w-3.5" />Delete</button>}
              <button onClick={() => setOpen(null)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-white/10"><X className="h-5 w-5" /></button>
            </div>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={cur.url} alt={cur.caption ?? 'Site photo'} className="max-h-full max-w-full object-contain" />
            {open! > 0 && <button onClick={() => setOpen(open! - 1)} aria-label="Previous" className="absolute left-2 rounded-full bg-black/60 p-2 text-white hover:bg-black/80"><ChevronLeft className="h-6 w-6" /></button>}
            {open! < view.length - 1 && <button onClick={() => setOpen(open! + 1)} aria-label="Next" className="absolute right-2 rounded-full bg-black/60 p-2 text-white hover:bg-black/80"><ChevronRight className="h-6 w-6" /></button>}
          </div>
          <div className="space-y-0.5 p-3 text-xs text-slate-300">
            {cur.caption && <div className="text-sm text-white">{cur.caption}</div>}
            <div>{cur.section ?? 'No section'} · {cur.source === 'camera' ? 'Taken with the camera' : 'Uploaded from the gallery'} · by {cur.uploadedByEmail ?? '—'} · {cur.width && cur.height ? `${cur.width}×${cur.height}` : ''} {kb(cur.sizeBytes)}</div>
          </div>
        </div>
      )}
    </div>
  );
}
