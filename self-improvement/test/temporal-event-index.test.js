import { describe, it } from 'node:test';
import assert from 'node:assert';
import { extractIsoDates, parseTemporalQuery, searchTemporalEvidence, TemporalEventIndex } from '../src/temporal-event-index.js';

const EVENTS = [
  { id: 'initial', text: '[date: 2026-07-01] The deployment used version one.' },
  { id: 'revision', text: '[date: 2026-07-15] The deployment moved to version two.' },
  { id: 'future', text: '[date: 2026-08-01] The review is scheduled.' }
];

describe('temporal event index', () => {
  it('finds date-tagged events inside a temporal range', () => {
    const result = searchTemporalEvidence('What changed between 2026-07-01 and 2026-07-31?', EVENTS);
    assert.strictEqual(result.routed, true);
    assert.deepStrictEqual(result.events.map((event) => event.id).sort(), ['initial', 'revision']);
  });

  it('does not route ordinary non-temporal queries through the event index', () => {
    const index = new TemporalEventIndex();
    index.addAll(EVENTS);
    const result = index.search('Which deployment version is active?');
    assert.deepStrictEqual(result, {
      routed: false,
      reason: 'not_temporal',
      intent: { temporal: false, dates: [], startDate: null, endDate: null },
      events: []
    });
  });

  it('extracts only valid ISO dates and handles one-sided date constraints', () => {
    assert.deepStrictEqual(extractIsoDates('2026-02-30 and 2026-02-28'), ['2026-02-28']);
    assert.deepStrictEqual(parseTemporalQuery('after 2026-07-15'), {
      temporal: true,
      dates: ['2026-07-15'],
      startDate: '2026-07-15',
      endDate: null
    });
  });

  it('rejects events without date-bearing text when an explicit id is supplied', () => {
    const index = new TemporalEventIndex();
    assert.deepStrictEqual(index.add('plain', { text: 'No date is present.' }), { id: 'plain', dates: [] });
    assert.throws(() => index.add('', { text: 'Missing id.' }), /require an id and text/);
  });
});
