'use client';
// Shared pieces of the Contractor & Payments page: ruled grid-table styles, double-click Editable cell, figure tiles.
import { useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';

export const dmy = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '—');
// Grid tables (every cell ruled, shaded header, alternate rows, bold total row) like a work-order / RA-bill sheet.
export const th = 'border border-dark-500 bg-dark-750 px-3 py-3 text-left text-sm font-bold uppercase tracking-wide text-slate-50';
export const td = 'border border-dark-600 px-3 py-3 text-base text-slate-50';
export const tableCls = 'w-full border-collapse [&_tbody_tr:nth-child(even)]:bg-dark-900/50';
export const totalRow = 'bg-dark-750 font-bold [&>td]:border-t-2 [&>td]:border-t-dark-500 [&>td]:text-slate-50';
export const num = 'whitespace-nowrap text-right font-mono font-semibold tabular-nums';

export type Kind = 'text' | 'money' | 'percent' | 'date';
/**
 * Shows a value as plain text; editors double-click it (or press Enter on it) to edit.
 * Enter or clicking away saves, Esc cancels. Viewers just see the text.
 */
export function Editable({ value, kind = 'text', canEdit, onCommit, label, display, placeholder, className, align, max = 1e12, options, allowEmpty }: {
  value: string | number | null; kind?: Kind; canEdit: boolean; onCommit: (v: string | number | null) => void | Promise<unknown>;
  label: string; display?: ReactNode; placeholder?: string; className?: string; align?: 'right'; max?: number;
  /** a pick list instead of typing: [value, label] */
  options?: [string, string][];
  /** a date may be cleared */
  allowEmpty?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState('');
  const [bad, setBad] = useState(false);
  const lastTap = useRef(0); // iPhone / Android: two taps within 350 ms = double-click (Safari may not send dblclick)
  const start = () => {
    if (!canEdit) return;
    window.getSelection()?.removeAllRanges();
    setV(value == null ? '' : kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? '' : String(value));
    setBad(false);
    setEditing(true);
  };
  const commit = () => {
    const t = kind === 'money' || kind === 'percent' ? v.replace(/[,₹%\s]/g, '') : v.trim();
    if (kind === 'money' || kind === 'percent') {
      if (t !== '' && (!Number.isFinite(Number(t)) || Number(t) < 0 || Number(t) > max)) { setBad(true); return; }
      const n = t === '' ? null : Number(t);
      setEditing(false);
      if (n !== value) onCommit(n);
      return;
    }
    if (kind === 'date' && !(allowEmpty && t === '') && !/^\d{4}-\d{2}-\d{2}$/.test(t)) { setBad(true); return; }
    setEditing(false);
    if (t !== (value ?? '')) onCommit(t);
  };
  if (editing && options) {
    return (
      <select autoFocus aria-label={label} value={v} onBlur={() => setEditing(false)}
        onChange={(e) => { setEditing(false); if (e.target.value !== (value ?? '')) onCommit(e.target.value); }}
        onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); }}
        className="w-full min-w-[9rem] rounded border border-solar-amber bg-dark-950 px-2 py-1.5 text-base text-white focus:outline-none">
        {!options.some(([o]) => o === v) && <option value={v}>{v || '—'}</option>}
        {options.map(([o, l]) => <option key={o} value={o}>{l}</option>)}
      </select>
    );
  }
  if (editing) {
    return (
      <input autoFocus aria-label={label} type={kind === 'date' ? 'date' : 'text'} inputMode={kind === 'money' || kind === 'percent' ? 'decimal' : undefined}
        value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} placeholder={placeholder}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setEditing(false); setBad(false); } }}
        className={clsx('w-full min-w-[7rem] rounded border bg-dark-950 px-2 py-1.5 text-base text-white focus:outline-none', align === 'right' && 'text-right font-mono', bad ? 'border-rose-500' : 'border-solar-amber')} />
    );
  }
  const empty = (value == null || value === '') && display === undefined;
  return (
    <span role={canEdit ? 'button' : undefined} tabIndex={canEdit ? 0 : undefined} aria-label={canEdit ? `${label} (double-click to edit)` : undefined}
      title={canEdit ? 'Double-click to edit' : undefined} onDoubleClick={start}
      onTouchEnd={(e) => { if (!canEdit) return; const now = Date.now(); if (now - lastTap.current < 350) { e.preventDefault(); lastTap.current = 0; start(); } else lastTap.current = now; }}
      onKeyDown={(e) => { if (canEdit && (e.key === 'Enter' || e.key === 'F2')) { e.preventDefault(); start(); } }}
      className={clsx('block min-h-[1.5rem] rounded px-1 -mx-1', canEdit && 'cursor-text select-none hover:bg-solar-amber/10 hover:outline hover:outline-1 hover:outline-solar-amber/50 focus:outline focus:outline-1 focus:outline-solar-amber', align === 'right' && 'text-right', empty && 'italic text-slate-400', className)}>
      {display ?? (empty ? (placeholder ?? '—') : String(value))}
    </span>
  );
}

export function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'amber' | 'emerald' | 'sky' | 'rose' | 'slate' }) {
  const c = { amber: 'text-solar-gold', emerald: 'text-emerald-300', sky: 'text-sky-300', rose: 'text-rose-300', slate: 'text-slate-200' }[tone ?? 'slate'];
  return (
    <div className="rounded-xl border border-dark-600 bg-dark-900/60 px-5 py-4">
      <div className="text-sm font-bold uppercase tracking-wide text-slate-200">{label}</div>
      <div className={clsx('mt-1 font-mono text-2xl font-bold', c)}>{value}</div>
      {sub && <div className="mt-0.5 text-sm text-slate-300">{sub}</div>}
    </div>
  );
}

