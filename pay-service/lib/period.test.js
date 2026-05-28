'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { getPeriod } = require('./period');

test('formats a 31-day month', () => {
  const p = getPeriod(new Date(2026, 4, 15)); // May 2026 (month index 4)
  assert.equal(p.start, 'May 1, 2026');
  assert.equal(p.end, 'May 31, 2026');
  assert.equal(p.days, 31);
  assert.equal(p.monthLabel, 'MAY 2026');
});

test('handles February in a leap year', () => {
  const p = getPeriod(new Date(2024, 1, 10)); // Feb 2024 (leap)
  assert.equal(p.days, 29);
  assert.equal(p.end, 'February 29, 2024');
  assert.equal(p.monthLabel, 'FEBRUARY 2024');
});

test('handles February in a non-leap year', () => {
  const p = getPeriod(new Date(2026, 1, 10)); // Feb 2026
  assert.equal(p.days, 28);
  assert.equal(p.end, 'February 28, 2026');
});

test('is independent of the day-of-month passed in', () => {
  assert.deepEqual(getPeriod(new Date(2026, 4, 1)), getPeriod(new Date(2026, 4, 31)));
});
