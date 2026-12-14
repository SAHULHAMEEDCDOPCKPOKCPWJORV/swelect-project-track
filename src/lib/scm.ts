// Supply (SCM) stages of a material and the progress % each stands for. Used for the "SCM status" column of the
// Master Schedule: the SCM weekly report gives a total quantity (Qty BoM/PR) and a status per line, but no delivered
// quantity, so a material activity's progress comes from how far its supply has gone.
export const SCM_STAGES = [
  { label: 'Not ordered', pct: 0 },
  { label: 'PO issued', pct: 10 },
  { label: 'Manufacturing', pct: 30 },
  { label: 'Ready / inspection', pct: 60 },
  { label: 'MDCC – ready to dispatch', pct: 75 },
  { label: 'Dispatched (in transit)', pct: 90 },
  { label: 'Delivered', pct: 100 },
] as const;

/** Progress % of a single stage name, or null when the text is not one stage (e.g. a mix of several lines). */
export function scmStagePct(status: string | null | undefined): number | null {
  const s = String(status ?? '').trim().toLowerCase();
  return SCM_STAGES.find((x) => x.label.toLowerCase() === s)?.pct ?? null;
}

/** Stage of one SCM report line from its ordering and delivery status (as written in the report). */
export function scmLineStage(ordering: string, delivery: string): (typeof SCM_STAGES)[number] {
  const o = ordering.trim(), d = delivery.trim();
  const at = (label: string) => SCM_STAGES.find((x) => x.label === label)!;
  if (!o || o === '0' || /technical evaluation|po creation|under approval|^hold$/i.test(o)) return at('Not ordered');
  if (/delivered|in-stock at/i.test(d)) return at('Delivered');
  if (/^dispatched/i.test(d)) return at('Dispatched (in transit)');
  if (/^mdcc/i.test(d)) return at('MDCC – ready to dispatch');
  if (/materi?a?i?ls ready|^inspection/i.test(d)) return at('Ready / inspection');
  if (/^manufacturing in progress/i.test(d)) return at('Manufacturing');
  return at('PO issued');
}
