const MAX_NEEDS = 8;
const MAX_EVIDENCE = 500;
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'did', 'does', 'for', 'how', 'in', 'is', 'of',
  'on', 'or', 'the', 'to', 'was', 'what', 'when', 'where', 'which', 'who', 'why'
]);

function tokenize(value) {
  return (String(value ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((token) => !STOP_WORDS.has(token));
}

function normalizedNeed(value, index) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  return {
    id: `need-${index + 1}`,
    text,
    tokens: [...new Set(tokenize(text))]
  };
}

function evidenceText(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return String(value.text ?? value.content ?? value.evidence ?? '');
}

function normalizeEvidence(evidence) {
  if (!Array.isArray(evidence) || evidence.length === 0) {
    throw new TypeError('Evidence must be a non-empty array');
  }
  if (evidence.length > MAX_EVIDENCE) throw new TypeError(`Evidence cannot exceed ${MAX_EVIDENCE} records`);
  return evidence.map((item, index) => {
    const text = evidenceText(item).trim();
    if (!text) throw new TypeError(`Evidence record ${index} has no text`);
    return {
      id: String(item?.id ?? `evidence-${index + 1}`),
      text,
      tokens: new Set(tokenize(text))
    };
  });
}

function overlapScore(need, evidence) {
  if (need.tokens.length === 0) return 0;
  const matches = need.tokens.filter((token) => evidence.tokens.has(token)).length;
  return matches / need.tokens.length;
}

/**
 * Deterministically decompose visibly separate sub-questions. Callers may
 * supply evidenceNeeds for domain-specific decomposition; ambiguous prose is
 * deliberately kept whole rather than guessed apart.
 */
export function decomposeEvidenceNeeds(query, evidenceNeeds = []) {
  if (Array.isArray(evidenceNeeds) && evidenceNeeds.length > 0) {
    if (evidenceNeeds.length > MAX_NEEDS) throw new TypeError(`Evidence needs cannot exceed ${MAX_NEEDS}`);
    return evidenceNeeds.map(normalizedNeed).filter(Boolean);
  }
  const text = String(query ?? '').trim();
  if (!text) throw new TypeError('Query must be a non-empty string');
  const fragments = text
    .split(/\s*(?:;|\n+|\band\s+(?=(?:what|which|when|where|who|why|how|whether)\b)|\balso\s+(?=(?:what|which|when|where|who|why|how|whether)\b))\s*/i)
    .map((fragment) => fragment.trim())
    .filter(Boolean)
    .slice(0, MAX_NEEDS);
  return fragments.map(normalizedNeed).filter(Boolean);
}

/**
 * Select and union support for each evidence need. Scores are lexical routing
 * signals only; they do not determine correctness or success.
 */
export function selectMultiEvidence(query, evidence, options = {}) {
  const needs = decomposeEvidenceNeeds(query, options.evidenceNeeds);
  if (needs.length === 0) throw new TypeError('At least one evidence need is required');
  const candidates = normalizeEvidence(evidence);
  const perNeed = Number(options.perNeed ?? 1);
  const limit = Number(options.limit ?? 8);
  const minScore = Number(options.minScore ?? 0.01);
  if (!Number.isInteger(perNeed) || perNeed < 1 || perNeed > 5) {
    throw new TypeError('perNeed must be an integer between 1 and 5');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new TypeError('limit must be an integer between 1 and 50');
  }
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 1) {
    throw new TypeError('minScore must be between 0 and 1');
  }

  const selected = new Map();
  const coverage = [];
  for (const need of needs) {
    const ranked = candidates
      .map((candidate) => ({ candidate, score: overlapScore(need, candidate) }))
      .filter(({ score }) => score >= minScore)
      .sort((left, right) => right.score - left.score || left.candidate.id.localeCompare(right.candidate.id));
    const matches = ranked.slice(0, perNeed);
    coverage.push({
      needId: need.id,
      need: need.text,
      covered: matches.length > 0,
      bestScore: matches[0]?.score ?? 0,
      evidenceIds: matches.map(({ candidate }) => candidate.id)
    });
    for (const { candidate, score } of matches) {
      if (selected.size >= limit && !selected.has(candidate.id)) continue;
      const current = selected.get(candidate.id) ?? {
        id: candidate.id,
        text: candidate.text,
        score: 0,
        needIds: []
      };
      current.score = Math.max(current.score, score);
      current.needIds.push(need.id);
      selected.set(candidate.id, current);
    }
  }
  return {
    needs: needs.map(({ id, text }) => ({ id, text })),
    selected: [...selected.values()].sort((left, right) => right.score - left.score || left.id.localeCompare(right.id)),
    coverage,
    uncoveredNeedIds: coverage.filter((item) => !item.covered).map((item) => item.needId)
  };
}
