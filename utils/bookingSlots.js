// Fixed list of bookable time slots, in display order. This is the single
// source of truth on the backend; the frontend has the same list.
const ALL_SLOTS = [
  '9AM-10AM',
  '10AM-11AM',
  '11AM-12PM',
  '12PM-1PM',
  '2PM-3PM',
  '3PM-4PM',
  '4PM-5PM',
];

const MAX_CUSTOM_SLOTS = ALL_SLOTS.length - 1; // 1..6; "full display" is stored as null

/**
 * Validates the slot selection sent by the client.
 *  - missing / null / '' / 'full' / []  -> { slots: null }   (full display)
 *  - array of 1..6 distinct valid slots -> { slots: [...] }  (sorted into display order)
 *  - anything else                      -> { error: '...' }
 */
function normalizeBookingSlots(input) {
  if (input === undefined || input === null || input === '' || input === 'full') {
    return { slots: null };
  }
  if (!Array.isArray(input)) {
    return { error: 'bookingSlots must be an array of time slots or empty for full display.' };
  }
  if (input.length === 0) return { slots: null };

  const unique = [...new Set(input)];
  if (unique.length !== input.length) {
    return { error: 'The same time slot cannot be selected more than once.' };
  }
  const invalid = unique.find((s) => !ALL_SLOTS.includes(s));
  if (invalid !== undefined) {
    return { error: `Invalid time slot: ${invalid}` };
  }
  if (unique.length > MAX_CUSTOM_SLOTS) {
    return { error: `Select between 1 and ${MAX_CUSTOM_SLOTS} slots, or use full display.` };
  }
  return { slots: ALL_SLOTS.filter((s) => unique.includes(s)) };
}

module.exports = { ALL_SLOTS, normalizeBookingSlots };
