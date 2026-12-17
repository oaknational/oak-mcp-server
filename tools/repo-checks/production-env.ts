import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

interface EnvSchema {
  safeParse(
    env: Record<string, string>,
  ):
    | { success: true }
    | { success: false; error: { message: string; issues: { path: PropertyKey[] }[] } };
}

/**
 * The server's own env schema, loaded at run time so the server's source
 * stays out of the root type program, as `surface-diff.ts` does. The server
 * resolves its packages through the test run's source aliases.
 */
async function loadServerEnv(): Promise<{ schema: EnvSchema; posthogHost: string }> {
  const env: unknown = await import(new URL('../../apps/server/src/env.ts', import.meta.url).href);
  const analytics: unknown = await import(
    new URL('../../apps/server/src/env-product-analytics.ts', import.meta.url).href
  );
  const schema = (env as { HttpEnvSchema?: Partial<EnvSchema> }).HttpEnvSchema;
  const posthogHost = (analytics as { POSTHOG_EU_INGESTION_HOST?: unknown })
    .POSTHOG_EU_INGESTION_HOST;
  if (typeof schema?.safeParse !== 'function' || typeof posthogHost !== 'string') {
    throw new Error('The server no longer exports HttpEnvSchema and POSTHOG_EU_INGESTION_HOST.');
  }
  return { schema: schema as EnvSchema, posthogHost };
}

const server = await loadServerEnv();

/**
 * Values the env schema accepts for variables with a fixed shape. Any other
 * variable the schema asks for gets a plain string.
 */
const VALID_EXAMPLES: Readonly<Record<string, string>> = {
  CLERK_PUBLISHABLE_KEY: 'pk_live_example',
  CLERK_SECRET_KEY: 'sk_live_example',
  POSTHOG_HOST: server.posthogHost,
  SENTRY_MODE: 'sentry',
};

/** Vercel sets these itself, so Terraform never declares them. */
const PLATFORM_ENV: Readonly<Record<string, string>> = { VERCEL: '1', VERCEL_ENV: 'production' };

const PRODUCTION_GROUPS = new Set(['prod', 'shared']);

export function readProductionSinks(profilePath: string): string[] {
  const profile = JSON.parse(readFileSync(profilePath, 'utf8')) as { observabilitySinks: string[] };
  return profile.observabilitySinks;
}

/**
 * Names the variables the server's env schema requires in production for a
 * sink selection.
 *
 * @remarks
 * The schema's refinements stop at the first failing stage, so one parse
 * shows only part of what is needed. Each round fills the variables the last
 * round reported missing, until the schema accepts the environment.
 */
export function requiredProductionVariables(sinks: readonly string[]): string[] {
  const env: Record<string, string> = {
    ...PLATFORM_ENV,
    OBSERVABILITY_SINKS: JSON.stringify(sinks),
  };
  const required = new Set(sinks.length > 0 ? ['OBSERVABILITY_SINKS'] : []);
  for (;;) {
    const result = server.schema.safeParse(env);
    if (result.success) {
      return [...required].sort();
    }
    const missing = result.error.issues
      .map((issue) => issue.path[0])
      .filter((name): name is string => typeof name === 'string' && env[name] === undefined);
    if (missing.length === 0) {
      throw new Error(
        `The server env schema rejects the example production environment. Add a valid example to VALID_EXAMPLES:\n${result.error.message}`,
      );
    }
    for (const name of missing) {
      required.add(name);
      env[name] = VALID_EXAMPLES[name] ?? 'example-value-for-the-env-check';
    }
  }
}

/** Keys of every `prod = { ... }` or `shared = { ... }` map in the folder's Terraform files. */
export function declaredProductionVariables(terraformDir: string): string[] {
  const names = new Set<string>();
  for (const file of globSync('*.tf', { cwd: terraformDir })) {
    const source = withoutComments(readFileSync(join(terraformDir, file), 'utf8'));
    for (const opening of source.matchAll(/\b(\w+)\s*=\s*\{/g)) {
      if (!PRODUCTION_GROUPS.has(opening[1] ?? '')) {
        continue;
      }
      for (const key of mapBody(source, opening.index + opening[0].length).matchAll(
        /^\s*([A-Z][A-Z0-9_]*)\s*=/gm,
      )) {
        names.add(key[1] ?? '');
      }
    }
  }
  return [...names].sort();
}

/** Matches a string literal first, so comment markers inside one survive. */
const STRING_OR_COMMENT = /"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|(?:#|\/\/)[^\n]*/g;

function withoutComments(source: string): string {
  return source.replaceAll(STRING_OR_COMMENT, (match) => (match.startsWith('"') ? match : ''));
}

function mapBody(source: string, start: number): string {
  let depth = 1;
  for (let index = start; index < source.length; index += 1) {
    depth += source[index] === '{' ? 1 : source[index] === '}' ? -1 : 0;
    if (depth === 0) {
      return source.slice(start, index);
    }
  }
  return source.slice(start);
}

/**
 * Compares what production lacks with the gaps the test exempts. A variable
 * missing but not exempt is unexpected. An exempt gap no longer missing is
 * closed and comes off the list.
 */
export function compareWithKnownGaps(
  missing: readonly string[],
  knownGaps: readonly string[],
): { unexpected: string[]; closed: string[] } {
  return {
    unexpected: missing.filter((name) => !knownGaps.includes(name)),
    closed: knownGaps.filter((name) => !missing.includes(name)),
  };
}

export function missingProductionVariables(
  terraformDir: string,
  sinks: readonly string[],
): string[] {
  const declared = new Set(declaredProductionVariables(terraformDir));
  return requiredProductionVariables(sinks).filter((name) => !declared.has(name));
}
