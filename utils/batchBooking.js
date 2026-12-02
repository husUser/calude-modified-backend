// utils/batchBooking.js
//
// Pure helpers for sample-batch equipment (CHNS). No database access here so
// every rule is easy to test.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// Today's date in IST as YYYY-MM-DD (same rule the rest of the app uses).
function todayIST(nowMs = Date.now()) {
  return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

// "2026-12" for the IST calendar month that contains nowMs.
function monthPrefix(nowMs = Date.now()) {
  return todayIST(nowMs).slice(0, 7);
}

// Whole positive number from a string/number, or null.
function toPositiveInt(value) {
  const s = String(value ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// First-come-first-served selection. `rows` are waiting bookings (any order,
// each with sampleCount and createdAt). Walk them oldest first and stop as soon
// as the running total reaches `threshold`; the last booking taken may push the
// total slightly over, so nobody is skipped in favour of a later booking.
// Returns { selected, samples, reached }.
function selectForThreshold(rows, threshold) {
  const ordered = [...rows].sort(
    (a, b) => new Date(a.createdAt) - new Date(b.createdAt),
  );
  const selected = [];
  let samples = 0;
  for (const row of ordered) {
    if (samples >= threshold) break;
    selected.push(row);
    samples += Number(row.sampleCount) || 0;
  }
  return { selected, samples, reached: samples >= threshold };
}

// Tiny keyed mutex: runs async functions that share a key one after another,
// so two students booking at the same moment cannot both pass the quota check.
const tails = new Map();
function withLock(key, fn) {
  const prev = tails.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

module.exports = {
  todayIST,
  monthPrefix,
  toPositiveInt,
  selectForThreshold,
  withLock,
  escapeHtml,
};
