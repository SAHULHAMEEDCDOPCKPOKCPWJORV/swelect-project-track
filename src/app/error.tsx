'use client';
import { useEffect } from 'react';
import { PageProblem, reloadIfOldFiles } from '@/components/ErrorBoundary';

/** Last safety net for the whole app: a message with a way back, never a blank screen. */
export default function AppError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { reloadIfOldFiles(error); }, [error]);
  return <div className="min-h-screen bg-dark-950 p-4"><PageProblem title="The app hit a problem" text="Your saved data is safe. Try again or reload the app." onRetry={reset} /></div>;
}
