import { err, isOk, ok, type Result } from '@oaknational/result';
import type { GraphCorpus } from '@oaknational/sdk-codegen/graph-corpus';

import { isRecord, parseGraphCorpus } from './corpus-shape.js';
import type { ObjectStore, VersionedObject } from './object-store.js';

/**
 * Version of the stored snapshot shape. Snapshots live under
 * `graph-corpus/v<version>/`, so a server only ever reads snapshots of its own
 * shape. Version 2 moved keyword definitions off the keyword node, which held
 * whichever lesson sorted first, into `keywordDefinitions`, every definition
 * lessons wrote (COM-768).
 */
export const GRAPH_CORPUS_SCHEMA_VERSION = 2;

/** Dated copies kept beside `latest.json`. */
export const RETAINED_DATED_COPIES = 8;

export interface GraphCorpusSnapshot {
  readonly schemaVersion: number;
  /** When the bulk data was downloaded from the Oak API. */
  readonly downloadedAt: string;
  /** When `vocab-gen` built the corpus. */
  readonly generatedAt: string;
  /** Digest of the bulk data files the corpus was built from. Absent on older snapshots. */
  readonly sourceDigest?: string;
  readonly corpus: GraphCorpus;
}

const PREFIX = `graph-corpus/v${String(GRAPH_CORPUS_SCHEMA_VERSION)}/`;
export const LATEST_KEY = `${PREFIX}latest.json`;
const DATED_KEY = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/;

export function datedSnapshotKey(downloadedAt: Date): string {
  return `${PREFIX}${downloadedAt.toISOString().replace(/[:.]/g, '-')}.json`;
}

/**
 * Parses a stored snapshot, checking the envelope, the schema version and
 * that every node, edge, sequence and unit lesson run in the corpus is one
 * the curriculum views can read.
 */
export function parseGraphCorpusSnapshot(text: string): Result<GraphCorpusSnapshot, string> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return err(`snapshot is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(value)) {
    return err('snapshot is not an object');
  }
  const { schemaVersion, downloadedAt, generatedAt, sourceDigest, corpus } = value;
  if (schemaVersion !== GRAPH_CORPUS_SCHEMA_VERSION) {
    return err(
      `snapshot schemaVersion ${String(schemaVersion)} does not match ${String(GRAPH_CORPUS_SCHEMA_VERSION)}`,
    );
  }
  if (typeof downloadedAt !== 'string' || typeof generatedAt !== 'string') {
    return err('snapshot is missing downloadedAt or generatedAt');
  }
  const parsed = parseGraphCorpus(corpus);
  if (!isOk(parsed)) {
    return err(`snapshot corpus ${parsed.error}`);
  }
  return ok({
    schemaVersion,
    downloadedAt,
    generatedAt,
    ...(typeof sourceDigest === 'string' ? { sourceDigest } : {}),
    corpus: parsed.value,
  });
}

export interface WrittenSnapshot {
  readonly latestKey: string;
  readonly datedKey: string;
  readonly prunedKeys: readonly string[];
}

const DEFAULT_READ_TIMEOUT_MS = 30_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`graph corpus read timed out after ${String(ms)} ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

export interface GraphCorpusSnapshotStore {
  /**
   * The raw `latest.json` text, or `null` when nothing is stored. Rejects when
   * the object store has not answered within the read timeout.
   */
  readLatest(): Promise<string | null>;
  /** {@link readLatest} with the version {@link writeIfLatestIs} compares against. */
  readLatestVersioned(): Promise<VersionedObject | null>;
  /**
   * Writes `latest.json`, then the dated copy, then deletes all but the
   * newest {@link RETAINED_DATED_COPIES} dated copies.
   */
  write(snapshot: GraphCorpusSnapshot): Promise<WrittenSnapshot>;
  /**
   * {@link write}, but only while `latest.json` is still at `version`, or
   * still absent when `version` is `null`. Resolves `null`, writing nothing,
   * when another writer has replaced it since it was read.
   */
  writeIfLatestIs(
    version: string | null,
    snapshot: GraphCorpusSnapshot,
  ): Promise<WrittenSnapshot | null>;
}

export function createGraphCorpusSnapshotStore(
  objects: ObjectStore,
  options: { readonly readTimeoutMs?: number } = {},
): GraphCorpusSnapshotStore {
  const readTimeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
  const writeDatedCopy = async (
    snapshot: GraphCorpusSnapshot,
    body: string,
  ): Promise<WrittenSnapshot> => {
    const dated = datedSnapshotKey(new Date(snapshot.downloadedAt));
    await objects.put(dated, body);
    const datedKeys = (await objects.list(PREFIX))
      .filter((key) => DATED_KEY.test(key.slice(PREFIX.length)))
      .sort();
    const prunedKeys = datedKeys.slice(0, Math.max(0, datedKeys.length - RETAINED_DATED_COPIES));
    await objects.delete(prunedKeys);
    return { latestKey: LATEST_KEY, datedKey: dated, prunedKeys };
  };
  return {
    readLatest: () => withTimeout(objects.get(LATEST_KEY), readTimeoutMs),
    readLatestVersioned: () => withTimeout(objects.getVersioned(LATEST_KEY), readTimeoutMs),
    async write(snapshot) {
      const body = JSON.stringify(snapshot);
      await objects.put(LATEST_KEY, body);
      return writeDatedCopy(snapshot, body);
    },
    async writeIfLatestIs(version, snapshot) {
      const body = JSON.stringify(snapshot);
      if (!(await objects.putIfVersion(LATEST_KEY, body, version))) {
        return null;
      }
      return writeDatedCopy(snapshot, body);
    },
  };
}
