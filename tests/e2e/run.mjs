// Starts the built app on throwaway demo data and runs the end-to-end tests against it.
// Usage: npm run build && npm run test:e2e
import { spawn } from 'node:child_process';

const PORT = Number(process.env.TEST_PORT || 3456);
const start = async (port) => {
  const env = { ...process.env, SWELECT_STORE: 'memory', SWELECT_TEST_ALL_USERS: '1', SESSION_SECRET: 'test-only-secret', DEMO_PASSWORD: 'Demo-pass1', SWELECT_GROUP_TOTALS: '{"Rajasthan":{"totalMw":52.5}}', PROJECT_TYPES_FILE: 'tests/fixtures/projectTypes.json', PORT: String(port) };
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`http://localhost:${port}/api/health`)).ok) break; } catch { /* not up yet */ }
    if (i > 60) { server.kill('SIGTERM'); throw new Error('Server did not start'); }
    await new Promise((r) => setTimeout(r, 500));
  }
  return server;
};
const run = (f, base) => new Promise((res) => spawn(process.execPath, [f], { env: { ...process.env, TEST_BASE_URL: base }, stdio: 'inherit' }).on('exit', res));

// Each group gets a fresh server: the per-account sign-in limit (10 per 15 minutes) is counted per server.
const groups = [
  ['tests/e2e/audit-trail.e2e.mjs', 'tests/e2e/project-lock.e2e.mjs', 'tests/e2e/manpower.e2e.mjs', 'tests/e2e/project-hidden.e2e.mjs', 'tests/e2e/project-code.e2e.mjs', 'tests/e2e/project-groups.e2e.mjs', 'tests/e2e/manpower-sections.e2e.mjs', 'tests/e2e/contracts.e2e.mjs'],
  ['tests/e2e/monitor.e2e.mjs', 'tests/e2e/photos.e2e.mjs'],
  ['tests/e2e/project-types.e2e.mjs'],
  ['tests/e2e/qty-progress.e2e.mjs'],
  ['tests/e2e/contracts-shared.e2e.mjs'],
];
let failed = 0;
for (const [i, files] of groups.entries()) {
  const port = PORT + i;
  const server = await start(port);
  for (const f of files) {
    console.log(`\n▶ ${f}`);
    if ((await run(f, `http://localhost:${port}`)) !== 0) { failed++; break; }
  }
  server.kill('SIGTERM');
  if (failed) break;
}
process.exit(failed ? 1 : 0);
