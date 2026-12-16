/**
 * Keyword projection (G4b c2) — per-view indexes over the one graph corpus
 * for bounded anchored keyword retrieval.
 *
 * @remarks
 * Indexes lessons, units, and keywords by id and materialises the two
 * adjacencies the keyword view traverses: lesson→keywords (from
 * `containsKeyword` edges) and unit→lessons (from `containsLesson` edges,
 * for unit-anchored narrowing). Also indexes each keyword's definitions, as
 * its lessons wrote them, from the corpus `keywordDefinitions` section.
 */
import type {
  GraphCorpusKeywordDefinition,
  GraphCorpusKeywordNode,
  GraphCorpusLessonNode,
  GraphCorpusNodeId,
  GraphCorpusUnitNode,
} from '@oaknational/sdk-codegen/graph-corpus';

import { buildEdgeAdjacency, type CurriculumGraphCorpus } from './projection-helpers.js';

/** The keyword view's per-kind node indexes, its two traversal adjacencies and each keyword's definitions. */
export interface CurriculumKeywordProjection {
  readonly lessonsById: ReadonlyMap<GraphCorpusNodeId, GraphCorpusLessonNode>;
  readonly unitsById: ReadonlyMap<GraphCorpusNodeId, GraphCorpusUnitNode>;
  readonly keywordsByLessonId: ReadonlyMap<GraphCorpusNodeId, readonly GraphCorpusKeywordNode[]>;
  readonly lessonsByUnitId: ReadonlyMap<GraphCorpusNodeId, readonly GraphCorpusLessonNode[]>;
  readonly definitionsByKeywordId: ReadonlyMap<
    GraphCorpusNodeId,
    readonly GraphCorpusKeywordDefinition[]
  >;
}

/** Groups the corpus definitions by keyword id, keeping the corpus order within each. */
function indexDefinitions(
  definitions: readonly GraphCorpusKeywordDefinition[],
): ReadonlyMap<GraphCorpusNodeId, readonly GraphCorpusKeywordDefinition[]> {
  const byKeyword = new Map<GraphCorpusNodeId, GraphCorpusKeywordDefinition[]>();
  for (const definition of definitions) {
    const existing = byKeyword.get(definition.keywordId);
    if (existing) {
      existing.push(definition);
    } else {
      byKeyword.set(definition.keywordId, [definition]);
    }
  }
  return byKeyword;
}

/**
 * Builds a source→targets adjacency for one edge type — the shared traversal
 * body lives in `projection-helpers`; this wrapper narrows the edge-type
 * parameter to the two types the keyword view traverses.
 */
function buildAdjacency<TTarget extends { readonly id: GraphCorpusNodeId }>(
  corpus: CurriculumGraphCorpus,
  edgeType: 'containsKeyword' | 'containsLesson',
  targetsById: ReadonlyMap<GraphCorpusNodeId, TTarget>,
): ReadonlyMap<GraphCorpusNodeId, readonly TTarget[]> {
  return buildEdgeAdjacency(corpus, edgeType, targetsById);
}

/**
 * Builds the keyword projection over a graph corpus: lesson, unit, and
 * keyword indexes plus the lesson→keyword and unit→lesson adjacencies.
 */
export function buildCurriculumKeywordProjection(
  corpus: CurriculumGraphCorpus,
): CurriculumKeywordProjection {
  const lessonsById = new Map<GraphCorpusNodeId, GraphCorpusLessonNode>();
  const unitsById = new Map<GraphCorpusNodeId, GraphCorpusUnitNode>();
  const keywordsById = new Map<GraphCorpusNodeId, GraphCorpusKeywordNode>();
  for (const node of corpus.nodes) {
    if (node.kind === 'lesson') {
      lessonsById.set(node.id, node);
    } else if (node.kind === 'unit') {
      unitsById.set(node.id, node);
    } else if (node.kind === 'keyword') {
      keywordsById.set(node.id, node);
    } else if (node.kind === 'thread' || node.kind === 'misconception') {
      // Deliberately outside the keyword view: threads and misconceptions
      // are reached through their own views.
    } else {
      // Exhaustiveness anchor: a new corpus node kind fails compilation here
      // instead of silently joining the wrong index.
      const unhandled: never = node;
      throw new Error(`graph corpus integrity breach: unhandled node ${JSON.stringify(unhandled)}`);
    }
  }
  return {
    lessonsById,
    unitsById,
    keywordsByLessonId: buildAdjacency(corpus, 'containsKeyword', keywordsById),
    lessonsByUnitId: buildAdjacency(corpus, 'containsLesson', lessonsById),
    definitionsByKeywordId: indexDefinitions(corpus.keywordDefinitions),
  };
}
