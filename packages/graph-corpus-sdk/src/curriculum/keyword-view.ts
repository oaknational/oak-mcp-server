/**
 * Keyword view (G4b c2) — bounded anchored frequency-ranked keyword retrieval
 * over the one curriculum graph corpus.
 *
 * The anchor is `subject` + `keyStage` (lesson attributes — keywords reach
 * them via their placing lessons), narrowable by unit and lesson slugs.
 * Ranking is by in-scope placement count (how many anchor-matching lessons
 * place the keyword), descending — the bounded "most relevant vocabulary for
 * this teaching context" contract — with the kind-qualified keyword id as the
 * deterministic tie-break.
 *
 * Results are bounded top-N ({@link DEFAULT_KEYWORD_LIMIT} default, ceiling
 * {@link MAX_KEYWORD_LIMIT}) with honest totals (`totalMatchingKeywords`,
 * `hasMore`). Each entry carries every definition written by an in-scope
 * lesson, with how many in-scope lessons wrote it. No definition is picked
 * over another, and none comes from outside the scope: narrowed to one
 * lesson, a keyword carries that lesson's own definition (COM-768).
 */

import { ok, err, type Result } from '@oaknational/result';
import {
  type GraphCorpusKeywordDefinition,
  type GraphCorpusKeywordNode,
  type GraphCorpusLessonNode,
  type GraphCorpusLessonNodeId,
  type GraphCorpusNodeId,
  type GraphCorpusUnitNodeId,
} from '@oaknational/sdk-codegen/graph-corpus';

import { resolveAnchors, type ResolvedAnchors } from './anchor-resolution.js';
import type { CurriculumKeywordProjection } from './keyword-projection.js';

/** Default top-N keyword bound — a lean page of ranked vocabulary for one teaching context. */
export const DEFAULT_KEYWORD_LIMIT = 25;

/** Inclusive top-N ceiling; a larger limit is `KeywordLimitInvalid` (bounded-retrieval contract). */
export const MAX_KEYWORD_LIMIT = 100;

/** One definition written by in-scope lessons, with how many of them wrote it. */
export interface ScopedKeywordDefinition {
  readonly term: string;
  readonly definition: string;
  readonly lessonCount: number;
}

/**
 * One ranked keyword: its node, its in-scope placement count, and every
 * definition its in-scope lessons wrote, most-written first.
 */
export interface RankedKeyword {
  readonly keyword: GraphCorpusKeywordNode;
  readonly scopedLessonCount: number;
  readonly definitions: readonly ScopedKeywordDefinition[];
}

/** Anchored result: ranked bounded keywords with honest totals and anchor resolution reports. */
export interface KeywordSubgraph {
  readonly keywords: readonly RankedKeyword[];
  readonly totalMatchingKeywords: number;
  readonly limit: number;
  readonly hasMore: boolean;
  readonly resolvedUnitAnchors: readonly GraphCorpusUnitNodeId[];
  readonly unknownUnitAnchors: readonly string[];
  readonly resolvedLessonAnchors: readonly GraphCorpusLessonNodeId[];
  readonly unknownLessonAnchors: readonly string[];
}

/** Caller options: unit/lesson narrowing (empty ≡ absent) and the top-N limit. */
export interface KeywordRetrievalOptions {
  readonly unitSlugs?: readonly string[];
  readonly lessonSlugs?: readonly string[];
  readonly limit?: number;
}

/** The limit failed validation: it must be an integer in [1, max]. */
export interface KeywordLimitInvalid {
  readonly kind: 'KeywordLimitInvalid';
  readonly limit: number;
  readonly maxLimit: number;
}

/** Resolves the caller limit against the default and the [1, max] validity contract. */
function validateLimit(limit: number | undefined): Result<number, KeywordLimitInvalid> {
  const resolved = limit ?? DEFAULT_KEYWORD_LIMIT;
  if (!Number.isInteger(resolved) || resolved < 1 || resolved > MAX_KEYWORD_LIMIT) {
    return err({ kind: 'KeywordLimitInvalid', limit: resolved, maxLimit: MAX_KEYWORD_LIMIT });
  }
  return ok(resolved);
}

/** A keyword with the in-scope lessons that place it, before its definitions are scoped. */
interface ScopedKeyword {
  readonly keyword: GraphCorpusKeywordNode;
  readonly lessons: readonly GraphCorpusLessonNode[];
}

/**
 * The definitions written by the given lessons, each with how many of them
 * wrote it: most-written first, then by term and text. A definition no
 * in-scope lesson wrote is left out.
 */
function scopeDefinitions(
  definitions: readonly GraphCorpusKeywordDefinition[],
  lessons: readonly GraphCorpusLessonNode[],
): readonly ScopedKeywordDefinition[] {
  const inScope = new Set<GraphCorpusNodeId>(lessons.map((lesson) => lesson.id));
  return definitions
    .map((entry): ScopedKeywordDefinition => ({
      term: entry.term,
      definition: entry.definition,
      lessonCount: entry.lessonIds.filter((lessonId) => inScope.has(lessonId)).length,
    }))
    .filter((entry) => entry.lessonCount > 0)
    .sort(
      (a, b) =>
        b.lessonCount - a.lessonCount ||
        a.term.localeCompare(b.term) ||
        a.definition.localeCompare(b.definition),
    );
}

/** Builds one ranked entry: the keyword with the definitions its in-scope lessons wrote. */
function keywordEntry(
  projection: CurriculumKeywordProjection,
  { keyword, lessons }: ScopedKeyword,
): RankedKeyword {
  return {
    keyword,
    scopedLessonCount: lessons.length,
    definitions: scopeDefinitions(projection.definitionsByKeywordId.get(keyword.id) ?? [], lessons),
  };
}

/** The resolved narrowing state: anchor reports plus the ACTIVE lesson-id restriction sets. */
interface NarrowingScope {
  readonly units: ResolvedAnchors<GraphCorpusUnitNodeId>;
  readonly lessons: ResolvedAnchors<GraphCorpusLessonNodeId>;
  readonly unitLessonIds: ReadonlySet<GraphCorpusNodeId> | undefined;
  readonly lessonAnchorIds: ReadonlySet<GraphCorpusNodeId> | undefined;
}

/**
 * Resolves the unit/lesson narrowing options into anchor reports and
 * restriction sets. A narrowing is ACTIVE only when its slug list is
 * non-empty (empty ≡ absent); an inactive narrowing restricts nothing.
 */
function resolveNarrowing(
  projection: CurriculumKeywordProjection,
  options: KeywordRetrievalOptions,
): NarrowingScope {
  const unitSlugs = options.unitSlugs ?? [];
  const lessonSlugs = options.lessonSlugs ?? [];
  const units = resolveAnchors(
    unitSlugs,
    (slug): GraphCorpusUnitNodeId => `unit:${slug}`,
    projection.unitsById,
  );
  const lessons = resolveAnchors(
    lessonSlugs,
    (slug): GraphCorpusLessonNodeId => `lesson:${slug}`,
    projection.lessonsById,
  );
  return {
    units,
    lessons,
    unitLessonIds:
      unitSlugs.length > 0
        ? new Set(
            units.resolved.flatMap((unitId) =>
              (projection.lessonsByUnitId.get(unitId) ?? []).map((lesson) => lesson.id),
            ),
          )
        : undefined,
    lessonAnchorIds:
      lessonSlugs.length > 0 ? new Set<GraphCorpusNodeId>(lessons.resolved) : undefined,
  };
}

/** Whether a lesson is in the anchored scope: subject+keyStage match plus every active narrowing. */
function lessonInScope(
  lesson: GraphCorpusLessonNode,
  subject: string,
  keyStage: string,
  scope: NarrowingScope,
): boolean {
  return (
    lesson.subject === subject &&
    lesson.keyStage === keyStage &&
    (scope.unitLessonIds === undefined || scope.unitLessonIds.has(lesson.id)) &&
    (scope.lessonAnchorIds === undefined || scope.lessonAnchorIds.has(lesson.id))
  );
}

/** Fans out scope lessons to their keywords and ranks: scoped count descending, id ascending. */
function rankScopedKeywords(
  projection: CurriculumKeywordProjection,
  subject: string,
  keyStage: string,
  scope: NarrowingScope,
): readonly ScopedKeyword[] {
  const scopedLessonsByKeyword = new Map<
    GraphCorpusNodeId,
    { readonly keyword: GraphCorpusKeywordNode; readonly lessons: GraphCorpusLessonNode[] }
  >();
  for (const lesson of projection.lessonsById.values()) {
    if (!lessonInScope(lesson, subject, keyStage, scope)) {
      continue;
    }
    for (const keyword of projection.keywordsByLessonId.get(lesson.id) ?? []) {
      const entry = scopedLessonsByKeyword.get(keyword.id);
      if (entry) {
        entry.lessons.push(lesson);
      } else {
        scopedLessonsByKeyword.set(keyword.id, { keyword, lessons: [lesson] });
      }
    }
  }
  return [...scopedLessonsByKeyword.values()].sort(
    (a, b) => b.lessons.length - a.lessons.length || a.keyword.id.localeCompare(b.keyword.id),
  );
}

/**
 * Returns the bounded frequency-ranked keywords for one teaching context.
 *
 * The scope is every lesson matching the `subject` + `keyStage` anchor,
 * intersected with the unit and lesson narrowings when given (an empty
 * narrowing list is equivalent to absent). Unknown narrowing slugs are
 * reported, not errors; an unknown subject or key stage returns a well-formed
 * empty result on the same path. The limit validates before any anchor work.
 *
 * @param subject - The anchor subject (a corpus key, e.g. `maths` — not free text).
 * @param keyStage - The anchor key stage (a corpus key, e.g. `ks2`).
 * @param options - Optional unit/lesson narrowing and the top-N limit
 *   (default {@link DEFAULT_KEYWORD_LIMIT}, ceiling {@link MAX_KEYWORD_LIMIT}).
 */
export function keywordsForSubjectKeyStage(
  projection: CurriculumKeywordProjection,
  subject: string,
  keyStage: string,
  options: KeywordRetrievalOptions = {},
): Result<KeywordSubgraph, KeywordLimitInvalid> {
  const validated = validateLimit(options.limit);
  if (!validated.ok) {
    return err(validated.error);
  }
  const limit = validated.value;
  const scope = resolveNarrowing(projection, options);
  const ranked = rankScopedKeywords(projection, subject, keyStage, scope);
  return ok({
    keywords: ranked.slice(0, limit).map((scoped) => keywordEntry(projection, scoped)),
    totalMatchingKeywords: ranked.length,
    limit,
    hasMore: ranked.length > limit,
    resolvedUnitAnchors: scope.units.resolved,
    unknownUnitAnchors: scope.units.unknown,
    resolvedLessonAnchors: scope.lessons.resolved,
    unknownLessonAnchors: scope.lessons.unknown,
  });
}
