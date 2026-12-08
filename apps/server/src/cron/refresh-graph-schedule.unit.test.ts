import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { REFRESH_GRAPH_PATH } from './refresh-graph.js';

/**
 * Vercel Cron calls the graph refresh route on the schedule in `vercel.json`.
 * If the path there stops matching the mounted route, the graph goes stale in
 * production and nothing fails until `/healthz` reports it (MCP-1031).
 */
describe('graph refresh schedule', () => {
  const vercelJsonPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    'vercel.json',
  );
  const config: unknown = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8'));
  const crons =
    typeof config === 'object' &&
    config !== null &&
    'crons' in config &&
    Array.isArray(config.crons)
      ? (config.crons as readonly { readonly path?: unknown; readonly schedule?: unknown }[])
      : [];

  it('schedules the route the server mounts', () => {
    expect(crons.map((cron) => cron.path)).toContain(REFRESH_GRAPH_PATH);
  });

  it('runs once a day', () => {
    const refresh = crons.find((cron) => cron.path === REFRESH_GRAPH_PATH);

    expect(refresh?.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
  });
});
