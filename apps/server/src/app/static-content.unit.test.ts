import { describe, expect, it } from 'vitest';

import { resolveStaticRoot, staticRootCandidates } from './static-content.js';
import { OAK_ASSETS_MARKER, OAK_DS_MARKER } from './static-asset-paths.js';

/**
 * The static root resolves, or boot refuses — described with literals.
 *
 * The resolver is pure (filesystem access injected), so the three states a
 * deployment can be in are each one predicate away: no candidate directory
 * at all, a directory without the copied assets, and a servable root.
 */
describe('resolveStaticRoot', () => {
  const root = '/srv/app/public';

  it('refuses when no candidate directory exists', () => {
    const result = resolveStaticRoot(['/a/public', '/b/public'], () => false);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.reason).toBe('no-root');
      expect(result.error.detail).toContain('/a/public');
    }
  });

  it('refuses a root that exists without the copied assets', () => {
    const result = resolveStaticRoot([root], (p) => p === root);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.reason).toBe('missing-asset');
      expect(result.error.detail).toContain(OAK_DS_MARKER);
    }
  });

  it('refuses a root carrying the design system but not the brand assets', () => {
    const present = new Set([root, `${root}/${OAK_DS_MARKER}`]);
    const result = resolveStaticRoot([root], (p) => present.has(p));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.reason).toBe('missing-asset');
      expect(result.error.detail).toContain(OAK_ASSETS_MARKER);
    }
  });

  it('resolves the first candidate that carries both copied trees', () => {
    const present = new Set([root, `${root}/${OAK_DS_MARKER}`, `${root}/${OAK_ASSETS_MARKER}`]);
    const result = resolveStaticRoot(['/absent/public', root], (p) => present.has(p));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe(root);
    }
  });
});

/**
 * Where the server looks for its static root.
 *
 * On Vercel the working folder is the repository root (`/var/task`), and the
 * bundle runs from `apps/server/dist/server.js`, so the root sits beside
 * `dist/`. Locally the server runs from `apps/server`, so `public` is under
 * the working folder. Neither candidate names the app's folder, so renaming
 * it can't strand the root again.
 */
describe('staticRootCandidates', () => {
  it('finds the root beside the bundle on Vercel', () => {
    const candidates = staticRootCandidates('/var/task', '/var/task/apps/server/dist');

    expect(candidates[0]).toBe('/var/task/apps/server/public');
  });

  it('falls back to public under the working folder for local runs', () => {
    const candidates = staticRootCandidates('/repo/apps/server', '/repo/apps/server/src/app');

    expect(candidates).toContain('/repo/apps/server/public');
  });

  it('names no app folder', () => {
    const candidates = staticRootCandidates('/var/task', '/var/task/apps/server/dist');

    expect(candidates.every((candidate) => !candidate.includes('oak-curriculum-mcp'))).toBe(true);
  });
});
