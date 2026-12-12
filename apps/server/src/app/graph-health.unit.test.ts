import { describe, expect, it } from 'vitest';

import { GRAPH_CORPUS_SCHEMA_VERSION } from '@oaknational/graph-corpus-sdk/store';

import { createGraphHealthReader } from './graph-health.js';

const FIRST_GENERATED_AT = '2026-12-09T10:47:07.366Z';
const SECOND_GENERATED_AT = '2026-12-10T03:00:00.000Z';
const NOW_MS = Date.parse('2026-12-10T09:00:00.000Z');
const SIX_MINUTES_MS = 6 * 60 * 1000;

function snapshotText(generatedAt: string): string {
  return JSON.stringify({
    schemaVersion: GRAPH_CORPUS_SCHEMA_VERSION,
    downloadedAt: generatedAt,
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

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('createGraphHealthReader background reads', () => {
  it('hands the first read to waitUntil, so it finishes after the response is sent', async () => {
    const latest = deferred<string | null>();
    const handed: Promise<unknown>[] = [];
    const readGraphHealth = createGraphHealthReader({
      readLatest: () => latest.promise,
      onBecameStale: () => undefined,
      now: () => NOW_MS,
      waitUntil: (promise) => {
        handed.push(promise);
      },
    });

    const first = readGraphHealth();
    latest.resolve(snapshotText(FIRST_GENERATED_AT));
    await first;
    await Promise.all(handed);

    expect(handed).toHaveLength(1);
    expect(await readGraphHealth()).toEqual({ generatedAt: FIRST_GENERATED_AT, stale: false });
  });

  it('hands the reread after the cache expires to waitUntil', async () => {
    let nowMs = NOW_MS;
    let text = snapshotText(FIRST_GENERATED_AT);
    const handed: Promise<unknown>[] = [];
    const readGraphHealth = createGraphHealthReader({
      readLatest: () => Promise.resolve(text),
      onBecameStale: () => undefined,
      now: () => nowMs,
      waitUntil: (promise) => {
        handed.push(promise);
      },
    });
    await readGraphHealth();

    text = snapshotText(SECOND_GENERATED_AT);
    nowMs += SIX_MINUTES_MS;
    const served = await readGraphHealth();
    await Promise.all(handed);

    expect(served).toEqual({ generatedAt: FIRST_GENERATED_AT, stale: false });
    expect(handed).toHaveLength(2);
    expect(await readGraphHealth()).toEqual({ generatedAt: SECOND_GENERATED_AT, stale: false });
  });
});
