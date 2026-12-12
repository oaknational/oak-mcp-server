/**
 * Tests (G4b c2): the keyword view describes bounded anchored
 * frequency-ranked keyword retrieval over a corpus value.
 *
 * @remarks
 * The anchor is `subject` + `keyStage` (lesson attributes — keywords reach
 * them via their placing lessons), narrowable by unit and lesson slugs.
 * Ranking is by in-scope placement count (`scopedLessonCount` — how many
 * anchor-matching lessons place the keyword), descending, with the
 * kind-qualified keyword id as the deterministic tie-break. Results are
 * bounded top-N ({@link DEFAULT_KEYWORD_LIMIT} default,
 * {@link MAX_KEYWORD_LIMIT} ceiling) with honest totals, and each entry
 * carries every definition its in-scope lessons wrote, with how many of them
 * wrote it — never a definition from outside the scope (COM-768). These
 * tests run over the invented fixture corpus and
 * check results against a separately-computed reference adjacency built here
 * from `fixtureCorpus.edges` (same corpus source, deliberately simpler
 * accumulation than the projection's), plus implementation-independent
 * ordering and boundedness invariants — the invariants, not the reference
 * counts, are the assertions that survive an equivalent reimplementation.
 */
import { unwrapErr } from '@oaknational/result';
import type { GraphCorpusNode } from '@oaknational/sdk-codegen/graph-corpus';
import { describe, expect, it } from 'vitest';

import { DEFAULT_KEYWORD_LIMIT, MAX_KEYWORD_LIMIT } from './keyword-view.js';
import { fixtureCorpus } from './__tests__/fixture-corpus.js';
import { bareSlug, required, unwrapOk } from './test-helpers.js';
import { createCurriculumGraphViews } from './views.js';

const { keywordsForSubjectKeyStage } = createCurriculumGraphViews(fixtureCorpus);

/** Lesson nodes by id (reference index; string-keyed so reference adjacency ids look up directly). */
const lessonNodesById: ReadonlyMap<string, GraphCorpusNode> = new Map(
  fixtureCorpus.nodes.filter((node) => node.kind === 'lesson').map((node) => [node.id, node]),
);

/** Reference adjacency: lesson id → sorted keyword ids (from containsKeyword edges). */
const keywordIdsByLessonId = (() => {
  const adjacency = new Map<string, string[]>();
  for (const edge of fixtureCorpus.edges) {
    if (edge.type !== 'containsKeyword') {
      continue;
    }
    const existing = adjacency.get(edge.source);
    if (existing) {
      existing.push(edge.target);
    } else {
      adjacency.set(edge.source, [edge.target]);
    }
  }
  for (const targets of adjacency.values()) {
    targets.sort((a, b) => a.localeCompare(b));
  }
  return adjacency;
})();

/** Reference adjacency: unit id → sorted lesson ids (from containsLesson edges). */
const lessonIdsByUnitId = (() => {
  const adjacency = new Map<string, string[]>();
  for (const edge of fixtureCorpus.edges) {
    if (edge.type !== 'containsLesson') {
      continue;
    }
    const existing = adjacency.get(edge.source);
    if (existing) {
      existing.push(edge.target);
    } else {
      adjacency.set(edge.source, [edge.target]);
    }
  }
  for (const targets of adjacency.values()) {
    targets.sort((a, b) => a.localeCompare(b));
  }
  return adjacency;
})();

/** Reference: the definition texts a lesson wrote for a keyword (from the keywordDefinitions section). */
function definitionsWrittenBy(lessonId: string, keywordId: string): readonly string[] {
  return fixtureCorpus.keywordDefinitions
    .filter(
      (entry) => entry.keywordId === keywordId && entry.lessonIds.some((id) => id === lessonId),
    )
    .map((entry) => entry.definition);
}

/** Reference in-scope keyword counts for a subject+keyStage: keyword id → placing-lesson count. */
function referenceScopedCounts(subject: string, keyStage: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [lessonId, keywordIds] of keywordIdsByLessonId) {
    const lesson = lessonNodesById.get(lessonId);
    if (lesson?.kind !== 'lesson') {
      continue;
    }
    if (lesson.subject !== subject || lesson.keyStage !== keyStage) {
      continue;
    }
    for (const keywordId of keywordIds) {
      counts.set(keywordId, (counts.get(keywordId) ?? 0) + 1);
    }
  }
  return counts;
}

const richAnchor = required(
  (() => {
    const pairCounts = new Map<string, number>();
    for (const lessonId of keywordIdsByLessonId.keys()) {
      const lesson = lessonNodesById.get(lessonId);
      if (lesson?.kind !== 'lesson') {
        continue;
      }
      const key = `${lesson.subject}\u001f${lesson.keyStage}`;
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    }
    return [...pairCounts.entries()]
      .map(([key, count]) => {
        const [subject = '', keyStage = ''] = key.split('\u001f');
        return { subject, keyStage, count };
      })
      .sort((a, b) => b.count - a.count || a.subject.localeCompare(b.subject))[0];
  })(),
  'fixture has no keyworded lessons',
);

const richCounts = referenceScopedCounts(richAnchor.subject, richAnchor.keyStage);

/** A unit (in the rich anchor's scope) whose lessons carry keywords, chosen deterministically. */
const keywordedUnit = required(
  [...lessonIdsByUnitId.entries()]
    .filter(([, lessonIds]) =>
      lessonIds.some((lessonId) => {
        const lesson = lessonNodesById.get(lessonId);
        return (
          lesson?.kind === 'lesson' &&
          lesson.subject === richAnchor.subject &&
          lesson.keyStage === richAnchor.keyStage &&
          keywordIdsByLessonId.has(lessonId)
        );
      }),
    )
    .map(([unitId]) => unitId)
    .sort((a, b) => a.localeCompare(b))[0],
  'fixture has no in-scope unit with keyworded lessons',
);

/** An in-scope lesson with keywords, chosen deterministically. */
const keywordedLesson = required(
  [...keywordIdsByLessonId.keys()]
    .filter((lessonId) => {
      const lesson = lessonNodesById.get(lessonId);
      return (
        lesson?.kind === 'lesson' &&
        lesson.subject === richAnchor.subject &&
        lesson.keyStage === richAnchor.keyStage
      );
    })
    .sort((a, b) => a.localeCompare(b))[0],
  'fixture has no in-scope keyworded lesson',
);

describe('keyword view — bounded anchored frequency-ranked retrieval', () => {
  it('returns the top in-scope keywords ranked by scoped placement count with honest totals', () => {
    const result = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage);

    const { keywords, totalMatchingKeywords, hasMore, limit } = unwrapOk(result);
    expect(limit).toBe(DEFAULT_KEYWORD_LIMIT);
    expect(totalMatchingKeywords).toBe(richCounts.size);
    expect(keywords).toHaveLength(Math.min(DEFAULT_KEYWORD_LIMIT, richCounts.size));
    expect(hasMore).toBe(richCounts.size > DEFAULT_KEYWORD_LIMIT);
    for (const entry of keywords) {
      expect(entry.scopedLessonCount).toBe(richCounts.get(entry.keyword.id));
    }
    // Ranked: scoped count descending, keyword id ascending as the tie-break.
    for (let i = 1; i < keywords.length; i += 1) {
      const prev = required(keywords[i - 1], 'ranked entry missing');
      const curr = required(keywords[i], 'ranked entry missing');
      const ordered =
        prev.scopedLessonCount > curr.scopedLessonCount ||
        (prev.scopedLessonCount === curr.scopedLessonCount &&
          prev.keyword.id.localeCompare(curr.keyword.id) < 0);
      expect(ordered).toBe(true);
    }
  });

  it("serves only the definitions in-scope lessons wrote, never another subject's", () => {
    const maths = unwrapOk(
      keywordsForSubjectKeyStage('maths', 'ks2', { limit: MAX_KEYWORD_LIMIT }),
    );
    const science = unwrapOk(
      keywordsForSubjectKeyStage('science', 'ks3', { limit: MAX_KEYWORD_LIMIT }),
    );
    const numeral = (entries: typeof maths.keywords) =>
      required(
        entries.find((entry) => entry.keyword.id === 'keyword:numeral'),
        'numeral missing from scope',
      );

    expect(numeral(maths.keywords).definitions).toStrictEqual([
      {
        term: 'numeral',
        definition: 'Invented definition of numeral.',
        lessonCount: numeral(maths.keywords).scopedLessonCount,
      },
    ]);
    expect(numeral(science.keywords).definitions).toStrictEqual([
      { term: 'numeral', definition: 'Invented science definition of numeral.', lessonCount: 1 },
    ]);
  });

  it('lists every in-scope wording with its lesson count, most-written first', () => {
    const result = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      limit: MAX_KEYWORD_LIMIT,
    });

    const fraction = required(
      unwrapOk(result).keywords.find((entry) => entry.keyword.id === 'keyword:fraction'),
      'fraction missing from scope',
    );
    expect(fraction.definitions).toStrictEqual([
      // Most-written first, even though it sorts later by text.
      { term: 'fraction', definition: 'Invented rewording of fraction.', lessonCount: 3 },
      { term: 'fraction', definition: 'Invented definition of fraction.', lessonCount: 1 },
    ]);
    for (const entry of unwrapOk(result).keywords) {
      // Each fixture lesson writes one definition per keyword, so the counts
      // add up to the keyword's in-scope lessons.
      const total = entry.definitions.reduce((sum, definition) => sum + definition.lessonCount, 0);
      expect(total).toBe(entry.scopedLessonCount);
      for (let i = 1; i < entry.definitions.length; i += 1) {
        const prev = required(entry.definitions[i - 1], 'definition missing');
        const curr = required(entry.definitions[i], 'definition missing');
        expect(prev.lessonCount).toBeGreaterThanOrEqual(curr.lessonCount);
      }
    }
  });

  it('respects an explicit limit and accepts the ceiling inclusively', () => {
    const limited = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      limit: 3,
    });
    const atCeiling = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      limit: MAX_KEYWORD_LIMIT,
    });

    const limitedValue = unwrapOk(limited);
    expect(limitedValue.keywords).toHaveLength(3);
    expect(limitedValue.limit).toBe(3);
    expect(limitedValue.hasMore).toBe(true);
    expect(unwrapOk(atCeiling).limit).toBe(MAX_KEYWORD_LIMIT);
  });

  it('rejects a limit beyond the ceiling, a non-positive limit, and a non-integer limit', () => {
    const beyond = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      limit: MAX_KEYWORD_LIMIT + 1,
    });
    const zero = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      limit: 0,
    });
    const fractional = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      limit: 2.5,
    });

    for (const result of [beyond, zero, fractional]) {
      const error = unwrapErr(result);
      expect(error.kind).toBe('KeywordLimitInvalid');
      expect(error.maxLimit).toBe(MAX_KEYWORD_LIMIT);
    }
  });

  it('narrows to unit anchors: only keywords placed by in-scope lessons of those units', () => {
    const result = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      unitSlugs: [bareSlug(keywordedUnit), 'no-such-unit-slug-xyz'],
    });

    const value = unwrapOk(result);
    expect(value.resolvedUnitAnchors).toStrictEqual([keywordedUnit]);
    expect(value.unknownUnitAnchors).toStrictEqual(['no-such-unit-slug-xyz']);
    expect(value.keywords.length).toBeGreaterThan(0);
    const unitLessonIds = new Set(lessonIdsByUnitId.get(keywordedUnit) ?? []);
    for (const entry of value.keywords) {
      // Count fidelity: the scoped count is bounded by the unit's lesson set,
      // and the definitions' counts add up to it — an out-of-unit lesson
      // inflating either would break this without a recomputed reference.
      expect(entry.scopedLessonCount).toBeLessThanOrEqual(unitLessonIds.size);
      const total = entry.definitions.reduce((sum, definition) => sum + definition.lessonCount, 0);
      expect(total).toBe(entry.scopedLessonCount);
      const inUnit = new Set(
        [...unitLessonIds].flatMap((lessonId) => definitionsWrittenBy(lessonId, entry.keyword.id)),
      );
      for (const definition of entry.definitions) {
        expect(inUnit.has(definition.definition)).toBe(true);
      }
    }
  });

  it('returns a well-formed empty result when every unit narrowing slug is unknown', () => {
    const result = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      unitSlugs: ['no-such-unit-slug-xyz'],
    });

    const value = unwrapOk(result);
    expect(value.keywords).toStrictEqual([]);
    expect(value.totalMatchingKeywords).toBe(0);
    expect(value.hasMore).toBe(false);
    expect(value.resolvedUnitAnchors).toStrictEqual([]);
    expect(value.unknownUnitAnchors).toStrictEqual(['no-such-unit-slug-xyz']);
  });

  it('narrows to lesson anchors: scoped counts reflect only those lessons', () => {
    const result = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      lessonSlugs: [bareSlug(keywordedLesson), 'no-such-lesson-slug-xyz'],
    });

    const value = unwrapOk(result);
    expect(value.resolvedLessonAnchors).toStrictEqual([keywordedLesson]);
    expect(value.unknownLessonAnchors).toStrictEqual(['no-such-lesson-slug-xyz']);
    const referenceKeywords = keywordIdsByLessonId.get(keywordedLesson) ?? [];
    expect(value.totalMatchingKeywords).toBe(referenceKeywords.length);
    for (const entry of value.keywords) {
      expect(referenceKeywords).toContain(entry.keyword.id);
      expect(entry.scopedLessonCount).toBe(1);
      expect(entry.definitions.map((definition) => definition.definition)).toStrictEqual(
        definitionsWrittenBy(keywordedLesson, entry.keyword.id),
      );
      expect(entry.definitions.map((definition) => definition.lessonCount)).toStrictEqual([1]);
    }
  });

  it('treats empty narrowing lists as no narrowing (absent and [] are equivalent)', () => {
    const absent = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage);
    const empty = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      unitSlugs: [],
      lessonSlugs: [],
    });

    expect(unwrapOk(empty)).toStrictEqual(unwrapOk(absent));
  });

  it('returns a well-formed empty result for an unknown subject or key stage', () => {
    const result = keywordsForSubjectKeyStage('no-such-subject-xyz', 'ks2');

    const value = unwrapOk(result);
    expect(value.keywords).toStrictEqual([]);
    expect(value.totalMatchingKeywords).toBe(0);
    expect(value.hasMore).toBe(false);
  });

  it('validates the limit before anchor work: an invalid limit errs even on an unknown subject', () => {
    const result = keywordsForSubjectKeyStage('no-such-subject-xyz', 'ks2', {
      limit: MAX_KEYWORD_LIMIT + 1,
    });

    expect(result.ok).toBe(false);
  });

  it('is deterministic: the same anchored call returns a deeply equal result', () => {
    const first = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      limit: 10,
    });
    const second = keywordsForSubjectKeyStage(richAnchor.subject, richAnchor.keyStage, {
      limit: 10,
    });

    expect(first).toStrictEqual(second);
  });
});
