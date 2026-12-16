/**
 * Graph-corpus keyword node builder (G4b): lean keyword nodes minted as
 * `keyword:<normalised-term>` with the first-occurrence display casing, the
 * unique-lesson frequency, and the lesson→keyword edge endpoints. Split from
 * the unit/thread/lesson builders in `graph-corpus-nodes.ts` along the same
 * seam as the misconception builder.
 */
import type { ExtractedKeyword } from '../extractors/index.js';

import {
  keywordNodeId,
  lessonNodeId,
  type GraphCorpusEdge,
  type GraphCorpusKeywordDefinition,
  type GraphCorpusKeywordNode,
  type GraphCorpusKeywordNodeId,
  type GraphCorpusLessonNodeId,
} from './graph-corpus-types.js';

/** The keyword node set plus the lesson→keyword edge endpoints. */
export interface KeywordBuild {
  readonly nodes: readonly GraphCorpusKeywordNode[];
  readonly edgePairs: readonly (readonly [GraphCorpusLessonNodeId, GraphCorpusKeywordNodeId])[];
}

/**
 * Builds keyword nodes and their lesson→keyword edge endpoints.
 *
 * The extractor has already deduplicated by normalised term, so each input
 * keyword mints exactly one node. The node's `frequency` is the
 * unique-lesson count (`lessonSlugs.length`) per the ratified G4b spec — the
 * extractor's own `frequency` counts occurrences and is not carried. Output
 * is id-sorted; edge pairs follow node order then lesson-slug order (the
 * extractor's `lessonSlugs` is sorted), so emission is deterministic.
 */
export function buildKeywordNodes(keywords: readonly ExtractedKeyword[]): KeywordBuild {
  const nodes = keywords
    .map((keyword): GraphCorpusKeywordNode => ({
      kind: 'keyword',
      id: keywordNodeId(keyword.term),
      term: keyword.displayTerm,
      frequency: keyword.lessonSlugs.length,
      firstYear: keyword.firstYear,
      subjects: keyword.subjects,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const lessonSlugsById = new Map<GraphCorpusKeywordNodeId, readonly string[]>(
    keywords.map((keyword) => [keywordNodeId(keyword.term), keyword.lessonSlugs]),
  );
  const edgePairs = nodes.flatMap((node) =>
    (lessonSlugsById.get(node.id) ?? []).map(
      (lessonSlug) => [lessonNodeId(lessonSlug), node.id] as const,
    ),
  );

  return { nodes, edgePairs };
}

/**
 * Builds the keyword definitions section: every definition lessons wrote,
 * each with the lessons that wrote it.
 *
 * Membership comes from the `containsKeyword` edges, as `unitLessonRuns`
 * takes its membership from `containsLesson`: a lesson is kept on a
 * definition only when its edge to the keyword survived assembly, so every
 * reference resolves. A definition left with no lessons is dropped. Output is
 * sorted by keyword id, then term, then definition; each `lessonIds` list is
 * id-sorted.
 */
export function buildKeywordDefinitions(
  edges: readonly GraphCorpusEdge[],
  keywords: readonly ExtractedKeyword[],
): readonly GraphCorpusKeywordDefinition[] {
  const edgeKeys = new Set(
    edges
      .filter((edge) => edge.type === 'containsKeyword')
      .map((edge) => `${edge.source}\u0000${edge.target}`),
  );
  return keywords
    .flatMap((keyword) => {
      const keywordId = keywordNodeId(keyword.term);
      return keyword.definitions.flatMap((entry): GraphCorpusKeywordDefinition[] => {
        const lessonIds = entry.lessonSlugs
          .map(lessonNodeId)
          .filter((lessonId) => edgeKeys.has(`${lessonId}\u0000${keywordId}`))
          .sort((a, b) => a.localeCompare(b));
        return lessonIds.length === 0
          ? []
          : [{ keywordId, term: entry.term, definition: entry.definition, lessonIds }];
      });
    })
    .sort(
      (a, b) =>
        a.keywordId.localeCompare(b.keywordId) ||
        a.term.localeCompare(b.term) ||
        a.definition.localeCompare(b.definition),
    );
}
