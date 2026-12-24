'use client';
// If one page hits an unexpected error, only that page shows a message with a way back; the menu and the rest of the
// app keep working (without this the whole screen would go blank). Files of an older version that no longer exist
// after an update are fetched by one automatic reload.
import { Component, type ReactNode } from 'react';

const isOldFiles = (e: unknown) => /ChunkLoadError|Loading chunk|Failed to load chunk|dynamically imported module/i.test(`${(e as Error)?.name} ${(e as Error)?.message}`);
/** Reloads once (at most every minute) when the app's files are from an older version. */
export function reloadIfOldFiles(e: unknown): boolean {
  if (!isOldFiles(e)) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem('swelect.reloadedAt') ?? 0) < 60_000) return false;
    sessionStorage.setItem('swelect.reloadedAt', String(Date.now()));
  } catch { return false; }
  location.reload();
  return true;
}

export function PageProblem({ title = 'This page could not be shown', text, onRetry }: { title?: string; text?: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mx-auto mt-10 max-w-lg rounded-2xl border border-dark-700 bg-[#0b111c] p-8 text-center">
      <div className="text-lg font-bold text-white">{title}</div>
      <p className="mt-2 text-sm text-slate-300">{text ?? 'Your saved data is safe. Try again, or open another page from the menu.'}</p>
      <div className="mt-5 flex justify-center gap-3">
        <button onClick={onRetry} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500">Try again</button>
        <button onClick={() => location.reload()} className="rounded-lg border border-dark-600 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-dark-800">Reload the app</button>
      </div>
    </div>
  );
}

export default class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: Error) { console.error('[page error]', e); reloadIfOldFiles(e); }
  componentDidUpdate(prev: { resetKey?: string }) { if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false }); }
  render() { return this.state.failed ? <PageProblem onRetry={() => this.setState({ failed: false })} /> : this.props.children; }
}
