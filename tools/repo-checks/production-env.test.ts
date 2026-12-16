import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  compareWithKnownGaps,
  declaredProductionVariables,
  missingProductionVariables,
  readProductionSinks,
  requiredProductionVariables,
} from './production-env.ts';

const root = join(import.meta.dirname, '../..');
const project = join(root, 'infrastructure/project');
const profile = join(project, 'production-profile.json');
const declared = join(import.meta.dirname, 'fixtures/production-env/declared');

const SERVER_NEEDS_WITH_SENTRY_AND_POSTHOG = [
  'CLERK_PUBLISHABLE_KEY',
  'CLERK_SECRET_KEY',
  'ELASTICSEARCH_API_KEY',
  'ELASTICSEARCH_URL',
  'OAK_API_KEY',
  'OBSERVABILITY_SINKS',
  'POSTHOG_HOST',
  'POSTHOG_PROJECT_API_KEY',
  'POSTHOG_PSEUDONYM_ACTIVE_KEY_ID',
  'POSTHOG_PSEUDONYM_KEYRING',
  'SENTRY_DSN',
  'SENTRY_MODE',
];

/**
 * What `infrastructure/project/` still lacks for production. Remove a name in
 * the PR that declares it. Once empty, this test is a hard gate.
 */
const KNOWN_PRODUCTION_GAPS = [
  'CLERK_PUBLISHABLE_KEY',
  'CLERK_SECRET_KEY',
  'ELASTICSEARCH_API_KEY',
  'ELASTICSEARCH_URL',
  'OAK_API_KEY',
  'OBSERVABILITY_SINKS',
  'POSTHOG_HOST',
  'POSTHOG_PROJECT_API_KEY',
  'POSTHOG_PSEUDONYM_ACTIVE_KEY_ID',
  'POSTHOG_PSEUDONYM_KEYRING',
  'SENTRY_DSN',
  'SENTRY_MODE',
];

function declaredFrom(terraform: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'production-env-'));
  try {
    writeFileSync(join(dir, 'locals.tf'), terraform);
    return declaredProductionVariables(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const declaredFixture = readFileSync(join(declared, 'locals.tf'), 'utf8');

describe('requiredProductionVariables', () => {
  it('reads the needs for sentry and posthog from the server env schema', () => {
    expect(requiredProductionVariables(['sentry', 'posthog'])).toEqual(
      SERVER_NEEDS_WITH_SENTRY_AND_POSTHOG,
    );
  });

  it('asks for no PostHog variable when posthog is not selected', () => {
    expect(requiredProductionVariables(['sentry'])).not.toContain('POSTHOG_PROJECT_API_KEY');
  });
});

describe('declaredProductionVariables', () => {
  it('reads the keys of every prod and shared map, and none of a preview map', () => {
    expect(declaredProductionVariables(declared)).toEqual(SERVER_NEEDS_WITH_SENTRY_AND_POSTHOG);
  });

  it('ignores maps inside a block comment', () => {
    expect(declaredFrom(`/*\n${declaredFixture}*/\n`)).toEqual([]);
  });

  it.each(['#', '//'])('ignores maps on lines commented out with %s', (marker) => {
    const commented = declaredFixture.replaceAll(/^/gm, `${marker} `);
    expect(declaredFrom(commented)).toEqual([]);
  });

  it('keeps comment markers that sit inside a string', () => {
    expect(declaredFrom('x = {\n  prod = {\n    A = "#/*"\n    B = "//"\n  }\n}\n')).toEqual([
      'A',
      'B',
    ]);
  });
});

describe('missingProductionVariables', () => {
  it('passes when the Terraform declares every variable', () => {
    expect(missingProductionVariables(declared, ['sentry', 'posthog'])).toEqual([]);
  });

  it('holds production Terraform to the committed production profile', () => {
    expect(readProductionSinks(profile)).toEqual(['sentry', 'posthog']);
    const missing = missingProductionVariables(project, readProductionSinks(profile));
    expect(compareWithKnownGaps(missing, KNOWN_PRODUCTION_GAPS)).toEqual({
      unexpected: [],
      closed: [],
    });
  });
});

describe('compareWithKnownGaps', () => {
  it('names a newly required variable that the gap list does not exempt', () => {
    expect(
      compareWithKnownGaps([...KNOWN_PRODUCTION_GAPS, 'NEW_SETTING'], KNOWN_PRODUCTION_GAPS),
    ).toEqual({ unexpected: ['NEW_SETTING'], closed: [] });
  });

  it('names a gap that Terraform now declares, so the list shrinks', () => {
    expect(compareWithKnownGaps(['OAK_API_KEY'], ['OAK_API_KEY', 'SENTRY_MODE'])).toEqual({
      unexpected: [],
      closed: ['SENTRY_MODE'],
    });
  });
});
