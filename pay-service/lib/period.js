'use strict';

/**
 * Build the period labels for a given month (defaults to the current month,
 * computed in the server's local time zone).
 *
 * The shape mirrors the client-side fallback in app.js so that an injected
 * page and a fetched page render identical wording.
 *
 * @param {Date} [now]
 * @returns {{ start: string, end: string, days: number, monthLabel: string }}
 */
function getPeriod(now = new Date()) {
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const fullDate = (d) =>
    d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  return {
    start: fullDate(first),
    end: fullDate(last),
    days: last.getDate(),
    monthLabel: first
      .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
      .toUpperCase(),
  };
}

module.exports = { getPeriod };
