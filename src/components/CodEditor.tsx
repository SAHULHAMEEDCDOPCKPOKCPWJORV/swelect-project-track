'use client';
// Dashboard: double-click on Planned COD or Expected COD → choose another date.
import { useState } from 'react';
import { useApp } from './AppShell';
import { Button, Input, Modal } from './ui';
import { api } from '@/lib/api';
import { fmt, isValidIso } from '@/lib/calendar';

export type CodKind = 'planned' | 'expected';
export default function CodEditor({ kind, value, auto, fixed, onClose }: { kind: CodKind; value: string; /** Date the schedule gives. */ auto: string; fixed: boolean; onClose: () => void }) {
  const { project, reloadProject, toast } = useApp();
  const [date, setDate] = useState(value);
  const [busy, setBusy] = useState(false);
  const name = kind === 'planned' ? 'Planned COD' : 'Expected COD';
  const save = async (v: string | null) => {
    if (v !== null && (!isValidIso(v) || v < '2000-01-01')) { toast('Choose a valid date', 'err'); return; }
    setBusy(true);
    try {
      await api.setCod(project!.id, { [kind]: v });
      await reloadProject();
      toast(v ? `${name} changed to ${fmt(v)}` : `${name} follows the schedule again`);
      onClose();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Change ${name}`}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(date); }}>
        <label className="block"><span className="mb-1.5 block text-sm font-medium text-slate-300">{name}</span>
          <Input autoFocus type="date" className="w-full font-mono" value={date} onChange={(e) => setDate(e.target.value)} aria-label={name} /></label>
        <p className="text-xs text-slate-400">Date from the Master Schedule: <b className="text-slate-200">{auto ? fmt(auto) : 'none'}</b> ({kind === 'planned' ? 'last planned finish' : 'actual finish of the last activity'}). Only the date on the dashboard and in the reports changes, not the schedule.</p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {fixed && <Button type="button" variant="outline" className="mr-auto" disabled={busy} onClick={() => save(null)}>Use the schedule date</Button>}
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}
