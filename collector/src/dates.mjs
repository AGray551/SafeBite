// @ts-check
/** Small date helpers. Service dates are plain YYYY-MM-DD strings, never timestamps. */

/**
 * Today's date in a time zone, as YYYY-MM-DD.
 *
 * @param {string} timeZone e.g. "America/New_York"
 * @param {Date} [now]
 */
export function todayIn(timeZone, now = new Date()) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * @param {string} date YYYY-MM-DD
 * @param {number} days
 */
export function addDays(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * `count` consecutive dates starting at `start`.
 *
 * @param {string} start YYYY-MM-DD
 * @param {number} count
 */
export function dateRange(start, count) {
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}

/**
 * The accessible name the UC Dining date picker gives a day, e.g.
 * "2026-12-02" → "Wednesday, December 02". The selected day is labelled
 * "Selected date: Tuesday, December 01", so match on the end of the label.
 *
 * @param {string} date YYYY-MM-DD
 */
export function datePickerLabel(date) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: '2-digit',
  });
}
