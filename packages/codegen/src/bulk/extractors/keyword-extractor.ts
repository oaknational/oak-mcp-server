/**
 * Keyword extraction from bulk download lesson data.
 *
 * @remarks
 * Extracts and deduplicates all `lessonKeywords` from lesson records,
 * tracking frequency, subject distribution, and first year of introduction.
 * Every definition a lesson wrote is kept in `definitions`, with the lessons
 * that wrote it: Oak writes a definition per lesson, and one word can mean
 * different things in different subjects. Lessons are visited in
 * deterministic `(lessonSlug, unitSlug)` order, so the first-occurrence fields
 * (`definition`, `displayTerm`) are independent of bulk-file enumeration order
 * (the readdir is unsorted; the graph-corpus determinism contract requires
 * order-independent extraction).
 *
 * @example
 * ```ts
 * const keywords = extractKeywords(lessons);
 * console.log(keywords[0]);
 * // { term: 'photosynthesis', displayTerm: 'Photosynthesis', definition: '...',
 * //   frequency: 127, subjects: ['science'], ... }
 * ```
 *
 * @see ADR-086 (`docs/architecture/architectural-decisions/086-vocab-gen-graph-export-pattern.md`) for extraction methodology
 */
import type { Lesson } from '../../types/generated/bulk/index.js';

/**
 * One definition of a keyword as lessons wrote it, with the lessons that
 * wrote it.
 *
 * @remarks
 * Grouped by the exact term and definition text, trimmed and with runs of
 * whitespace collapsed. Rewordings stay separate definitions: merging them
 * would need a judgement the extractor does not make.
 */
export interface ExtractedKeywordDefinition {
  /** The term as these lessons wrote it (trimmed, case preserved) */
  readonly term: string;
  /** The definition text these lessons wrote */
  readonly definition: string;
  /** The lessons that wrote this term and definition, sorted */
  readonly lessonSlugs: readonly string[];
}

/**
 * Extracted keyword with metadata from vocabulary mining.
 *
 * @remarks
 * Keywords are deduplicated by normalised form (lowercase, trimmed).
 * `definitions` keeps every definition lessons wrote. The single `definition`
 * and the display casing are taken from the first occurrence in
 * `(lessonSlug, unitSlug)` order; only the internal synonym miner and
 * analysis report read `definition`, and no tool serves it.
 */
export interface ExtractedKeyword {
  /** The vocabulary term (normalised: lowercase, trimmed) */
  readonly term: string;
  /** The term's first-occurrence casing (trimmed, case preserved) */
  readonly displayTerm: string;
  /** Definition from first occurrence, for the internal reports only */
  readonly definition: string;
  /** Every definition lessons wrote, sorted by term then definition */
  readonly definitions: readonly ExtractedKeywordDefinition[];
  /**
   * Number of keyword occurrences across all lesson records. Can exceed the
   * unique-lesson count when a lesson repeats a keyword or appears in
   * multiple unit placements; `lessonSlugs` carries the unique lesson set.
   */
  readonly frequency: number;
  /** Unique subjects where this keyword is used */
  readonly subjects: readonly string[];
  /** Earliest year this keyword is introduced (derived from key stage) */
  readonly firstYear: number;
  /** All lesson slugs where this keyword appears */
  readonly lessonSlugs: readonly string[];
}

/**
 * Maps key stage slugs to their starting year.
 * Fixed key set: ks1, ks2, ks3, ks4.
 */
const keyStageToFirstYear: Readonly<Record<string, number>> = {
  ks1: 1,
  ks2: 3,
  ks3: 7,
  ks4: 10,
};

/**
 * Gets the first year for a key stage slug.
 */
function getFirstYearForKeyStage(keyStageSlug: string): number {
  return keyStageToFirstYear[keyStageSlug] ?? 1;
}

/**
 * Normalises a keyword for deduplication and id minting.
 *
 * @remarks
 * The graph-corpus keyword node id is `keyword:<normalised-term>`; this
 * normalisation is deliberately lowercase + trim and nothing more (no
 * unicode folding the corpus has not warranted).
 *
 * @param keyword - Raw keyword string
 * @returns Normalised form: lowercase, trimmed
 */
export function normaliseKeyword(keyword: string): string {
  return keyword.toLowerCase().trim();
}

/**
 * Internal accumulator for building keyword metadata.
 */
interface KeywordAccumulator {
  displayTerm: string;
  definition: string;
  frequency: number;
  subjects: Set<string>;
  firstYear: number;
  lessonSlugs: Set<string>;
  /** Keyed by term and definition text, see {@link definitionKey}. */
  definitions: Map<string, { term: string; definition: string; lessonSlugs: Set<string> }>;
}

/** Trims a text and collapses its runs of whitespace to one space. */
function tidyText(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/** The grouping key for one definition: the exact tidied term and text. */
function definitionKey(term: string, definition: string): string {
  return JSON.stringify([term, definition]);
}

/**
 * Records the definition this lesson wrote. A blank definition records
 * nothing: there is no text to serve.
 */
function recordDefinition(
  acc: KeywordAccumulator,
  lesson: Lesson,
  rawTerm: string,
  rawDefinition: string,
): void {
  const term = tidyText(rawTerm);
  const definition = tidyText(rawDefinition);
  if (definition === '') {
    return;
  }
  const key = definitionKey(term, definition);
  const existing = acc.definitions.get(key);
  if (existing) {
    existing.lessonSlugs.add(lesson.lessonSlug);
  } else {
    acc.definitions.set(key, { term, definition, lessonSlugs: new Set([lesson.lessonSlug]) });
  }
}

/**
 * Updates an existing accumulator with new lesson data.
 */
function updateAccumulator(acc: KeywordAccumulator, lesson: Lesson, lessonYear: number): void {
  acc.frequency += 1;
  acc.subjects.add(lesson.subjectSlug);
  acc.lessonSlugs.add(lesson.lessonSlug);
  acc.firstYear = Math.min(acc.firstYear, lessonYear);
}

/**
 * Creates a new accumulator for a keyword's first occurrence.
 */
function createAccumulator(
  lesson: Lesson,
  displayTerm: string,
  definition: string,
  lessonYear: number,
): KeywordAccumulator {
  return {
    displayTerm,
    definition,
    frequency: 1,
    subjects: new Set([lesson.subjectSlug]),
    firstYear: lessonYear,
    lessonSlugs: new Set([lesson.lessonSlug]),
    definitions: new Map(),
  };
}

/**
 * Converts an accumulator to an immutable ExtractedKeyword.
 */
function accumulatorToKeyword(term: string, acc: KeywordAccumulator): ExtractedKeyword {
  return {
    term,
    displayTerm: acc.displayTerm,
    definition: acc.definition,
    definitions: [...acc.definitions.values()]
      .map((entry): ExtractedKeywordDefinition => ({
        term: entry.term,
        definition: entry.definition,
        lessonSlugs: [...entry.lessonSlugs].sort((a, b) => a.localeCompare(b)),
      }))
      .sort((a, b) => a.term.localeCompare(b.term) || a.definition.localeCompare(b.definition)),
    frequency: acc.frequency,
    subjects: [...acc.subjects].sort((a, b) => a.localeCompare(b)),
    firstYear: acc.firstYear,
    lessonSlugs: [...acc.lessonSlugs].sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Extracts and deduplicates keywords from lesson data.
 *
 * @remarks
 * Lessons are visited in `(lessonSlug, unitSlug)` order so first-occurrence
 * fields are deterministic regardless of input order.
 *
 * @param lessons - Array of lessons to extract keywords from
 * @returns Deduplicated keywords with frequency, subject, and year metadata
 */
export function extractKeywords(lessons: readonly Lesson[]): readonly ExtractedKeyword[] {
  const keywordMap = new Map<string, KeywordAccumulator>();

  const ordered = [...lessons].sort(
    (a, b) => a.lessonSlug.localeCompare(b.lessonSlug) || a.unitSlug.localeCompare(b.unitSlug),
  );
  for (const lesson of ordered) {
    const lessonYear = getFirstYearForKeyStage(lesson.keyStageSlug);
    processLessonKeywords(lesson, lessonYear, keywordMap);
  }

  return buildSortedResults(keywordMap);
}

/**
 * Processes all keywords from a single lesson.
 */
function processLessonKeywords(
  lesson: Lesson,
  lessonYear: number,
  keywordMap: Map<string, KeywordAccumulator>,
): void {
  for (const kw of lesson.lessonKeywords) {
    const normalised = normaliseKeyword(kw.keyword);
    const existing = keywordMap.get(normalised);
    const acc =
      existing ?? createAccumulator(lesson, kw.keyword.trim(), kw.description, lessonYear);

    if (existing) {
      updateAccumulator(existing, lesson, lessonYear);
    } else {
      keywordMap.set(normalised, acc);
    }
    recordDefinition(acc, lesson, kw.keyword, kw.description);
  }
}

/**
 * Converts accumulator map to sorted array of ExtractedKeyword.
 */
function buildSortedResults(keywordMap: Map<string, KeywordAccumulator>): ExtractedKeyword[] {
  const results: ExtractedKeyword[] = [];

  for (const [term, acc] of keywordMap) {
    results.push(accumulatorToKeyword(term, acc));
  }

  // Sort by frequency descending for easier analysis
  results.sort((a, b) => b.frequency - a.frequency);

  return results;
}
