const test = require('node:test');
const assert = require('node:assert/strict');
const { applyAction, colomboDate, emptyDay, finalize, validDate } = require('../lib/prayers-core');

test('Colombo date follows midnight at UTC+05:30', () => {
  assert.equal(colomboDate(new Date('2026-12-11T18:29:00.000Z')), '2026-12-11');
  assert.equal(colomboDate(new Date('2026-12-11T18:30:00.000Z')), '2026-12-12');
});

test('date validation rejects impossible and malformed dates', () => {
  assert.equal(validDate('2026-02-28'), true);
  assert.equal(validDate('2026-02-30'), false);
  assert.equal(validDate('2026/02/28'), false);
});

test('finalization awards five per main and caps custom prayers at five', () => {
  let day = emptyDay();
  ['fajr', 'jumma', 'asr', 'isha'].forEach((id) => { day = applyAction(day, { type: 'main', id, done: true }); });
  for (let i = 0; i < 7; i++) {
    day = applyAction(day, { type: 'add-custom', id: 'c' + i, title: 'Custom ' + i });
    day = applyAction(day, { type: 'custom', id: 'c' + i, done: true });
  }
  const result = finalize(day, '2026-12-12', '2026-12-12T12:00:00.000Z');
  assert.equal(result.day.award.amount, 25);
  assert.equal(result.day.feedback, 'අද එක් සලාතයක් මඟහැරී ඇත. හෙට සියල්ල වේලාවට ඉටු කිරීමට සූදානම් වන්න.');
  assert.equal(finalize(result.day, '2026-12-12').created, false);
});

test('finalized days reject further changes', () => {
  const ended = finalize(emptyDay(), '2026-12-12').day;
  assert.throws(() => applyAction(ended, { type: 'main', id: 'fajr', done: true }), { status: 409 });
});

test('custom prayer duplicates are rejected without mutating the existing record', () => {
  const day = applyAction(emptyDay(), { type: 'add-custom', id: 'custom1', title: 'Read Quran' });
  assert.throws(() => applyAction(day, { type: 'add-custom', id: 'custom2', title: '  read   quran ' }), { status: 409 });
  assert.equal(day.custom.length, 1);
});
