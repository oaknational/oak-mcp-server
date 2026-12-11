import { request } from '../test-helpers/loopback-request.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import express, { type Express } from 'express';
import { GRAPH_CORPUS_SCHEMA_VERSION } from '@oaknational/graph-corpus-sdk/store';

import { createApp } from '../application.js';
import { getScratchStaticRoot } from '../test-helpers/static-root-fixture.js';
import { createFakeHttpObservability } from '../test-helpers/observability-fakes.js';
import { createMockRuntimeConfig } from '../test-helpers/auth-error-test-helpers.js';
import { createFakeLogger } from '../test-helpers/fakes.js';
import { TEST_UPSTREAM_METADATA } from '../test-helpers/upstream-metadata-fixture.js';
import { addHealthEndpoints } from './health-endpoints.js';
import { GRAPH_STALE_AFTER_MS, createGraphHealthReader } from './graph-health.js';

const GRAPH_GENERATED_AT = '2026-11-08T00:05:00.000Z';

/**
 * The health endpoint has to be reachable on the surface that is actually
 * monitored (MCP-580).
 *
 * ADR-162 makes exposing a healthy `/healthz` this repository's ONE monitoring
 * obligation; everything else about uptime is operated outside it. On the
 * canonical host that obligation was unmet, and the two ways it failed are the
 * two things this suite pins:
 *
 * 1. Root `/healthz` never arrives. The Cloudflare origin rule forwards `/mcp`
 *    and `/mcp/*` and nothing else, so a root-level probe stays on the main
 *    website and collects that site's 404 HTML. The health path therefore has
 *    to live inside the routed surface — the same cure shape MCP-509 used for
 *    the landing page's assets, and it needs no edge change.
 * 2. `/mcp/healthz` DID arrive and still failed, twice over: without an SSE
 *    `Accept` header the `/mcp` accept gate answered 406 before routing, and
 *    with one Express answered its own 404 because no such route existed.
 *
 * Both of those gates are `app.use('/mcp', …)` mounts matching the whole
 * subtree, so the health route only wins by being registered ahead of them.
 * That ordering is not asserted directly — it is measured, by probing a SIBLING
 * path beneath `/mcp` for each gate's own answer. A reorder turns the health
 * case red while the sibling stays green, which is what makes these 200s
 * measurements rather than the absence of a gate.
 *
 * Paths are spelled as literals throughout, deliberately. What has to be true
 * is that the SERVED path is one the edge rule forwards; composing the probes
 * from the same constant the product code composes would keep this suite green
 * while the served path drifted somewhere Cloudflare never routes.
 */
describe('health endpoint inside the routed surface (MCP-580)', () => {
  let app: Express;

  /** The health path inside the routed surface (MCP-580). */
  const ROUTED_HEALTH = '/mcp/healthz';

  /** The root-path form every root-served deployment answers. */
  const ROOT_HEALTH = '/healthz';

  /** What an external uptime monitor sends; curl's default. */
  const MONITOR_ACCEPT = '*/*';

  /** What a browser sends on a document navigation. */
  const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

  const HEALTH_BODY = {
    status: 'ok',
    mode: 'streamable-http',
    auth: 'disabled',
    graph: { generatedAt: GRAPH_GENERATED_AT, stale: false },
  };

  beforeAll(async () => {
    app = await createApp({
      staticRoot: await getScratchStaticRoot(),
      runtimeConfig: createMockRuntimeConfig({
        dangerouslyDisableAuth: true,
        env: { ALLOWED_HOSTS: 'localhost,127.0.0.1,::1' },
      }),
      observability: createFakeHttpObservability(),
      getWidgetHtml: () => '<!doctype html><html><body>test-widget</body></html>',
      readGraphHealth: () => Promise.resolve({ generatedAt: GRAPH_GENERATED_AT, stale: false }),
    });
  });

  it('answers a monitor-shaped GET on the routed path with the health payload', async () => {
    const res = await request(app).get(ROUTED_HEALTH).set('Accept', MONITOR_ACCEPT);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual(HEALTH_BODY);
  });

  it('answers a monitor-shaped HEAD on the routed path', async () => {
    const res = await request(app).head(ROUTED_HEALTH).set('Accept', MONITOR_ACCEPT);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  it('forbids any intermediary from storing either health answer', async () => {
    // The routed path is served through Cloudflare, so a cache is in the path
    // by construction. A stored 200 is the one failure mode that makes a
    // liveness probe lie, and it lies most confidently at the moment the
    // process dies. HEAD as well as GET: a monitor configured for HEAD gets the
    // same guarantee, or the directive is decorative for half its callers.
    for (const path of [ROUTED_HEALTH, ROOT_HEALTH]) {
      const get = await request(app).get(path).set('Accept', MONITOR_ACCEPT);
      const head = await request(app).head(path).set('Accept', MONITOR_ACCEPT);

      expect(get.headers['cache-control'], `GET ${path} is storable`).toBe('no-store');
      expect(head.headers['cache-control'], `HEAD ${path} is storable`).toBe('no-store');
    }
  });

  it('is not captured by the /mcp accept gate that still answers a sibling path', async () => {
    const gated = await request(app).get('/mcp/not-a-health-path').set('Accept', MONITOR_ACCEPT);

    expect(gated.status).toBe(406);
    expect(gated.body).toEqual({ error: 'Accept header must include text/event-stream' });
  });

  it('answers a browser-shaped probe with health JSON, where the sibling path refuses', async () => {
    // Some uptime services probe with a browser Accept. Until 2026-08-20 the
    // `/mcp` HTML negotiation would hand them a page, which satisfies a bare
    // status-code check while saying nothing about this process; now the same
    // Accept draws the protocol gate's 406. Either way the hazard is the
    // health route being shadowed by whatever answers `/mcp` for browsers, so
    // the sibling probe stays as the CONTROL: it proves something is mounted
    // and answering on `/mcp` under this Accept, which makes the JSON below
    // the health route winning rather than the control being absent.
    const sibling = await request(app)
      .get('/mcp')
      .set('Host', 'localhost')
      .set('Accept', BROWSER_ACCEPT);
    const health = await request(app).get(ROUTED_HEALTH).set('Accept', BROWSER_ACCEPT);

    expect(sibling.status).toBe(406);
    expect(health.status).toBe(200);
    expect(health.headers['content-type']).toMatch(/application\/json/);
    expect(health.body).toEqual(HEALTH_BODY);
  });

  it('keeps the root health path answering for root-served deployments', async () => {
    const res = await request(app).get(ROOT_HEALTH).set('Accept', MONITOR_ACCEPT);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(HEALTH_BODY);
  });
});

describe('graph field on /healthz', () => {
  const generatedAtMs = Date.parse(GRAPH_GENERATED_AT);

  function snapshotText(generatedAt: string): string {
    return JSON.stringify({
      schemaVersion: GRAPH_CORPUS_SCHEMA_VERSION,
      downloadedAt: '2026-11-08T00:00:00.000Z',
      generatedAt,
      corpus: {
        nodes: [],
        edges: [],
        sequences: [],
        unitLessonRuns: [],
        keywordDefinitions: [],
        stats: { totalNodes: 0, totalEdges: 0 },
      },
    });
  }

  function buildApp(options: {
    readonly now: number;
    readonly readLatest: () => Promise<string | null>;
  }) {
    const onBecameStale = vi.fn();
    const app = express();
    addHealthEndpoints(
      app,
      createFakeLogger(),
      createGraphHealthReader({
        readLatest: options.readLatest,
        now: () => options.now,
        onBecameStale,
        waitUntil: () => undefined,
      }),
      'required-for-post',
    );
    return { app, onBecameStale };
  }

  it('reports a fresh graph with 200', async () => {
    const { app, onBecameStale } = buildApp({
      now: generatedAtMs + 60_000,
      readLatest: () => Promise.resolve(snapshotText(GRAPH_GENERATED_AT)),
    });

    const res = await request(app).get('/healthz');

    expect(res.status).toBe(200);
    expect(res.body.graph).toEqual({ generatedAt: GRAPH_GENERATED_AT, stale: false });
    expect(onBecameStale).not.toHaveBeenCalled();
  });

  it('reports a stale graph with 200 and raises one staleness alert', async () => {
    const { app, onBecameStale } = buildApp({
      now: generatedAtMs + GRAPH_STALE_AFTER_MS + 1,
      readLatest: () => Promise.resolve(snapshotText(GRAPH_GENERATED_AT)),
    });

    const first = await request(app).get('/healthz');
    const second = await request(app).get('/healthz');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.graph).toEqual({ generatedAt: GRAPH_GENERATED_AT, stale: true });
    expect(onBecameStale).toHaveBeenCalledOnce();
  });

  it('reports a missing snapshot as stale with 200', async () => {
    const { app } = buildApp({
      now: generatedAtMs,
      readLatest: () => Promise.reject(new Error('no store configured')),
    });

    const res = await request(app).get('/healthz');

    expect(res.status).toBe(200);
    expect(res.body.graph).toEqual({ generatedAt: null, stale: true });
  });

  it('answers 200 within the bound when the store never answers, without a staleness alert', async () => {
    const { app, onBecameStale } = buildApp({
      now: generatedAtMs,
      readLatest: () => new Promise<never>(() => undefined),
    });

    const started = performance.now();
    const res = await request(app).get('/healthz');
    const elapsedMs = performance.now() - started;

    expect(res.status).toBe(200);
    expect(res.body.graph).toEqual({ generatedAt: null, stale: true });
    expect(elapsedMs).toBeLessThan(1500);
    expect(onBecameStale).not.toHaveBeenCalled();
  });

  it('reports an unparseable generatedAt as stale', async () => {
    const { app } = buildApp({
      now: generatedAtMs,
      readLatest: () => Promise.resolve(snapshotText('not-a-date')),
    });

    const res = await request(app).get('/healthz');

    expect(res.status).toBe(200);
    expect(res.body.graph).toEqual({ generatedAt: 'not-a-date', stale: true });
  });

  it('still answers 200 when the staleness alert throws', async () => {
    const app = express();
    addHealthEndpoints(
      app,
      createFakeLogger(),
      createGraphHealthReader({
        readLatest: () => Promise.resolve(null),
        now: () => generatedAtMs,
        waitUntil: () => undefined,
        onBecameStale: () => {
          throw new Error('sentry unavailable');
        },
      }),
      'required-for-post',
    );

    const res = await request(app).get('/healthz');

    expect(res.status).toBe(200);
    expect(res.body.graph).toEqual({ generatedAt: null, stale: true });
  });
});

describe('health endpoint auth field through the app wiring', () => {
  it('reports required-for-post when the app runs with auth on', async () => {
    const app = await createApp({
      staticRoot: await getScratchStaticRoot(),
      runtimeConfig: createMockRuntimeConfig({
        dangerouslyDisableAuth: false,
        env: { ALLOWED_HOSTS: 'localhost,127.0.0.1,::1' },
      }),
      observability: createFakeHttpObservability(),
      getWidgetHtml: () => '<!doctype html><html><body>test-widget</body></html>',
      readGraphHealth: () => Promise.resolve({ generatedAt: GRAPH_GENERATED_AT, stale: false }),
      upstreamMetadata: TEST_UPSTREAM_METADATA,
    });

    const res = await request(app).get('/mcp/healthz').set('Accept', '*/*');

    expect(res.status).toBe(200);
    expect(res.body.auth).toBe('required-for-post');
  });
});

describe('health endpoint auth field', () => {
  const readGraphHealth = () => Promise.resolve({ generatedAt: null, stale: true });

  it.each(['required-for-post', 'disabled'] as const)('reports %s as given', async (authMode) => {
    const app = express();
    addHealthEndpoints(app, createFakeLogger(), readGraphHealth, authMode);

    const res = await request(app).get('/healthz');

    expect(res.body.auth).toBe(authMode);
  });
});
