const ISO_DATE = /\b(\d{4}-\d{2}-\d{2})\b/g;
const TEMPORAL_TERMS = /\b(when|date|day|time|duration|before|after|between|schedule|scheduled|timeline|today|yesterday|tomorrow|week|month|year)\b/i;

function tokenize(value) {
  return String(value ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function textFromEvent(event) {
  if (typeof event === 'string') return event;
  if (!event || typeof event !== 'object') return '';
  return String(event.text ?? event.content ?? event.evidence ?? '');
}

function score(queryTokens, event) {
  if (queryTokens.length === 0) return 0;
  const eventTokens = new Set(tokenize(event.text));
  return queryTokens.filter((token) => eventTokens.has(token)).length / queryTokens.length;
}

/** Extract valid ISO dates; callers should resolve relative dates before indexing. */
export function extractIsoDates(value) {
  return [...new Set([...String(value ?? '').matchAll(ISO_DATE)]
    .map((match) => match[1])
    .filter(isIsoDate))];
}

export function parseTemporalQuery(query) {
  const text = String(query ?? '').trim();
  const dates = extractIsoDates(text).sort();
  const temporal = TEMPORAL_TERMS.test(text) || dates.length > 0;
  let startDate = dates.length >= 2 ? dates[0] : null;
  let endDate = dates.length >= 2 ? dates[dates.length - 1] : null;
  if (dates.length === 1) {
    if (/\bbefore\b/i.test(text)) endDate = dates[0];
    else if (/\bafter\b/i.test(text)) startDate = dates[0];
    else {
      startDate = dates[0];
      endDate = dates[0];
    }
  }
  return { temporal, dates, startDate, endDate };
}

function withinRange(date, startDate, endDate) {
  return (!startDate || date >= startDate) && (!endDate || date <= endDate);
}

/**
 * An in-memory graph-lite temporal index. It retains no state unless a caller
 * keeps the instance and returns a non-routing result for non-temporal queries.
 */
export class TemporalEventIndex {
  constructor(config = {}) {
    this.maxEvents = config.maxEvents ?? 10000;
    this.events = new Map();
  }

  add(id, event) {
    if (this.events.size >= this.maxEvents && !this.events.has(String(id))) {
      throw new Error(`Temporal event index cannot exceed ${this.maxEvents} events`);
    }
    const text = textFromEvent(event).trim();
    if (!String(id ?? '').trim() || !text) throw new TypeError('Temporal events require an id and text');
    const dates = extractIsoDates(text);
    this.events.set(String(id), { id: String(id), text, dates });
    return { id: String(id), dates };
  }

  addAll(events = []) {
    if (!Array.isArray(events)) throw new TypeError('Temporal events must be an array');
    return events.map((event, index) => this.add(event?.id ?? `event-${index + 1}`, event));
  }

  search(query, options = {}) {
    const intent = parseTemporalQuery(query);
    const startDate = options.startDate ?? intent.startDate;
    const endDate = options.endDate ?? intent.endDate;
    const limit = Number(options.limit ?? 20);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new TypeError('Temporal search limit must be an integer between 1 and 100');
    }
    if ((startDate && !isIsoDate(startDate)) || (endDate && !isIsoDate(endDate))) {
      throw new TypeError('Temporal search dates must use valid YYYY-MM-DD values');
    }
    if (!intent.temporal && !startDate && !endDate) {
      return { routed: false, reason: 'not_temporal', intent, events: [] };
    }
    const queryTokens = tokenize(query).filter((token) => !TEMPORAL_TERMS.test(token));
    const events = [...this.events.values()]
      .filter((event) => event.dates.some((date) => withinRange(date, startDate, endDate)))
      .map((event) => ({ ...event, score: score(queryTokens, event) }))
      .sort((left, right) => right.score - left.score || right.dates.at(-1).localeCompare(left.dates.at(-1)) || left.id.localeCompare(right.id))
      .slice(0, limit);
    return { routed: true, intent: { ...intent, startDate, endDate }, events };
  }
}

export function searchTemporalEvidence(query, evidence, options = {}) {
  const index = new TemporalEventIndex(options);
  index.addAll(evidence);
  return index.search(query, options);
}
