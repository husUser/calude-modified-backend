// utils/amountBooking.js
//
// Pure helpers for amount-based equipment (MilliQ water): booked in litres
// for a chosen date and time slot. No database access here.

const { ALL_SLOTS } = require('./bookingSlots');

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// "9AM-10AM" -> minutes after midnight at which the slot ENDS (10AM -> 600).
function slotEndMinutes(slot) {
  const end = String(slot || '').split('-')[1] || '';
  const m = /^(\d{1,2})(AM|PM)$/i.exec(end.trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[2].toUpperCase() === 'PM') h += 12;
  return h * 60;
}

// True when the date is before today (IST), or it is today and the slot has
// already ended. nowMs is injectable so the rule is easy to test.
function isSlotPast(slotDate, slot, nowMs = Date.now()) {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const today = ist.toISOString().slice(0, 10);
  if (slotDate < today) return true;
  if (slotDate > today) return false;
  const end = slotEndMinutes(slot);
  if (end === null) return true;
  return ist.getUTCHours() * 60 + ist.getUTCMinutes() >= end;
}

const isValidSlot = (slot) => ALL_SLOTS.includes(slot);

module.exports = { slotEndMinutes, isSlotPast, isValidSlot };
