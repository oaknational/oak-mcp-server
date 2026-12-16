import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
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
const KNOWN_PRODUCTION_GAPS = SERVER_NEEDS_WITH_SENTRY_AND_POSTHOG;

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
});

describe('missingProductionVariables', () => {
  it('passes when the Terraform declares every variable', () => {
    expect(missingProductionVariables(declared, ['sentry', 'posthog'])).toEqual([]);
  });

  it('holds production Terraform to the committed production profile', () => {
    expect(readProductionSinks(profile)).toEqual(['sentry', 'posthog']);
    expect(missingProductionVariables(project, readProductionSinks(profile))).toEqual(
      KNOWN_PRODUCTION_GAPS,
    );
  });
});
