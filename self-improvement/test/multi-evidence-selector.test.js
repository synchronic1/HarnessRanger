import { describe, it } from 'node:test';
import assert from 'node:assert';
import { decomposeEvidenceNeeds, selectMultiEvidence } from '../src/multi-evidence-selector.js';

describe('multi-evidence selector', () => {
  it('unions different evidence records for separately supplied needs', () => {
    const selection = selectMultiEvidence('What is the shift and the deadline?', [
      { id: 'schedule', text: 'Admon has the Sunday shift.' },
      { id: 'deadline', text: 'The delivery deadline is 2026-08-04.' },
      { id: 'noise', text: 'The team met on Friday.' }
    ], {
      evidenceNeeds: ['Admon Sunday shift', 'delivery deadline'],
      limit: 2
    });
    assert.deepStrictEqual(selection.selected.map((item) => item.id), ['deadline', 'schedule']);
    assert.deepStrictEqual(selection.uncoveredNeedIds, []);
    assert.strictEqual(selection.coverage.length, 2);
  });

  it('decomposes visibly separate question clauses without splitting ambiguous prose', () => {
    assert.strictEqual(decomposeEvidenceNeeds('What changed and when did it change?').length, 2);
    assert.strictEqual(decomposeEvidenceNeeds('Explain before and after behavior.').length, 1);
  });

  it('reports an uncovered need rather than selecting unrelated evidence', () => {
    const selection = selectMultiEvidence('Where is the file?', [{ id: 'one', text: 'The meeting is Tuesday.' }]);
    assert.deepStrictEqual(selection.selected, []);
    assert.deepStrictEqual(selection.uncoveredNeedIds, ['need-1']);
  });

  it('rejects empty evidence', () => {
    assert.throws(() => selectMultiEvidence('What changed?', []), /non-empty array/);
  });

  it('rejects an explicit need list with no usable need', () => {
    assert.throws(() => selectMultiEvidence('What changed?', [{ id: 'one', text: 'A change happened.' }], {
      evidenceNeeds: ['']
    }), /At least one evidence need/);
  });
});
