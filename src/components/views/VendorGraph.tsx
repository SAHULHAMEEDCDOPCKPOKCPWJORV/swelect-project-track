'use client';
// Vendor-wise graph (top of Contractor & Payments): one row per vendor with all its contracts.
//   Progress % — the vendor's contracts in the Master Schedule (weighted), as a thick bar.
//   Amounts — PO value, work done (PO value × progress %), invoiced, paid, balance (PO value − paid);
//   one ₹ scale for every vendor, so the bars can be compared down the page.
import { Users } from 'lucide-react';
import { Card } from '../ui';
import { pct, rupees } from '@/lib/contracts';
import { shortRupees, type VendorRow } from '@/lib/contractBoard';

const COL = { po: '#94a3b8', workDone: '#06b6d4', invoiced: '#3b82f6', paid: '#10b981', balance: '#f59e0b' };
const AMOUNTS = [['po', 'PO value'], ['workDone', 'Work done'], ['invoiced', 'Invoiced'], ['paid', 'Paid'], ['balance', 'Balance']] as const;

export default function VendorGraph({ vendors }: { vendors: VendorRow[] }) {
  // a vendor entered as "N/A" (e.g. Bay work) has no work to show
  const rows = vendors.filter((v) => !/^n\/?a$/i.test(v.vendor.trim()));
  if (!rows.length) return null;
  const max = Math.max(0, ...rows.flatMap((v) => AMOUNTS.map(([k]) => Math.abs(v[k] ?? 0))));

  return (
    <Card
      title={<span className="flex items-center gap-2"><Users className="h-5 w-5 text-solar-gold" />Vendor-wise — progress & amounts</span>}
      subtitle="Each vendor with all its contracts · progress % from the Master Schedule · work done = PO value × progress % · balance = PO value − paid · k = thousand, L = lakh"
    >
      <div data-testid="vendor-graph">
        <div className="mb-3 hidden grid-cols-[230px_minmax(0,1fr)_minmax(0,1.25fr)] gap-6 border-b border-dark-600 pb-2 text-xs font-bold uppercase tracking-wide text-slate-400 lg:grid">
          <span>Vendor · contracts</span>
          <span>Progress %</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            Amounts
            {AMOUNTS.map(([k, n]) => (
              <span key={k} className="flex items-center gap-1 normal-case tracking-normal text-slate-300"><i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COL[k] }} />{n}</span>
            ))}
          </span>
        </div>

        {max === 0 && (
          <div className="mb-3 rounded-lg border border-dashed border-dark-600 px-3 py-2.5 text-sm text-slate-400">
            No amounts entered yet — double-click PO value, Invoiced or Paid in the vendor-wise table below and the amount bars appear here.
          </div>
        )}
        <div className="divide-y divide-dark-700">
          {rows.map((v) => {
            const p = v.progressPct;
            const money = AMOUNTS.some(([k]) => v[k] != null);
            return (
              <div key={v.vendor} className="grid gap-3 py-4 first:pt-1 lg:grid-cols-[230px_minmax(0,1fr)_minmax(0,1.25fr)] lg:items-center lg:gap-6" data-testid="vendor-graph-row">
                <div>
                  <div className="text-[16px] font-extrabold leading-tight text-white">{v.vendor}</div>
                  <div className="mt-0.5 text-sm font-bold leading-tight" style={{ color: 'var(--vendor-label, #fbbf24)' }}>{v.rows.map((r) => r.pkg.name).join(' · ')}</div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="h-7 flex-1 overflow-hidden rounded-lg bg-dark-700" role="progressbar" aria-label={`Progress of ${v.vendor}`} aria-valuenow={p ?? 0} aria-valuemin={0} aria-valuemax={100}>
                    {p != null && p > 0 && <div className="h-full rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-500" style={{ width: `${Math.min(100, p)}%` }} />}
                  </div>
                  <span className="w-[76px] text-right font-mono text-xl font-extrabold tabular-nums" style={{ color: 'var(--progress-label, #c084fc)' }}>{p == null ? '—' : pct(p)}</span>
                </div>

                <div className="space-y-2">
                  {money ? AMOUNTS.map(([k, n]) => {
                    const a = v[k];
                    const w = a == null || max === 0 ? 0 : (Math.abs(a) / max) * 100;
                    return (
                      <div key={k} className="grid grid-cols-[78px_minmax(0,1fr)] items-center gap-2 lg:grid-cols-[minmax(0,1fr)]">
                        <span className="text-xs font-semibold text-slate-400 lg:hidden">{n}</span>
                        <div className="flex min-h-5 items-center gap-2" title={`${n}: ${a == null ? 'not entered' : rupees(a)}`}>
                          {/* bar up to 80 % of the width, its amount right at the end of the bar */}
                          {w > 0 && <div className="h-5 shrink-0 rounded-md" style={{ width: `${Math.max(1.5, w * 0.8)}%`, background: k === 'balance' && a != null && a < 0 ? '#f43f5e' : COL[k] }} />}
                          <span className={`shrink-0 font-mono text-[15px] font-extrabold tabular-nums ${a == null ? 'text-slate-500' : 'text-white'}`}>{a == null ? '—' : shortRupees(a)}</span>
                        </div>
                      </div>
                    );
                  }) : (
                    <div className="text-sm text-slate-500">{max > 0 ? 'Amounts not entered yet' : ''}</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
