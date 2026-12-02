const { Equipment } = require('../models');
const { answerQuestion } = require('../utils/assistant');
const { getActivePeriod } = require('../utils/bookingPeriod');

const MAX_MESSAGE_LENGTH = 300;
const RATE_LIMIT = 30; // questions
const RATE_WINDOW_MS = 60 * 1000; // per minute, per user

// Small in-memory limiter. The assistant is cheap (no external calls), so this
// only guards against a script hammering the endpoint.
const recent = new Map(); // userId -> [timestamps]
const isRateLimited = (userId, now = Date.now()) => {
  const stamps = (recent.get(userId) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (stamps.length >= RATE_LIMIT) {
    recent.set(userId, stamps);
    return true;
  }
  stamps.push(now);
  recent.set(userId, stamps);
  return false;
};
setInterval(() => {
  const now = Date.now();
  for (const [id, stamps] of recent) {
    if (!stamps.some((t) => now - t < RATE_WINDOW_MS)) recent.delete(id);
  }
}, RATE_WINDOW_MS).unref();

// POST /api/assistant/ask   { message }      (login required)
// Answers questions about the portal, bookings, equipment and operators.
// Only equipment fields the equipment pages already show are read; no user or
// booking records are ever loaded, so there is nothing private to leak.
const ask = async (req, res) => {
  const { message } = req.body || {};
  if (typeof message !== 'string' || message.trim() === '') {
    return res.status(400).json({ message: 'Please type a question.' });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return res
      .status(400)
      .json({ message: `Please keep your question under ${MAX_MESSAGE_LENGTH} characters.` });
  }

  const userId = req.user && req.user.userId;
  if (isRateLimited(userId)) {
    return res
      .status(429)
      .json({ message: 'You are asking too fast. Please wait a moment and try again.' });
  }

  try {
    const rows = await Equipment.findAll({
      attributes: [
        'equipmentName',
        'equipmentModel',
        'maxSamples',
        'maxBookingsPerTwoWeeks',
        'bookingSlots',
        'workingStatus',
        'workingStatusMessage',
        'operatorName',
        'operatorEmail',
        'operatorPhoneNumber',
      ],
      order: [['equipmentName', 'ASC']],
    });
    const equipments = rows.map((r) => r.toJSON());

    const { answer, suggestions, links } = answerQuestion({
      message,
      role: Number(req.user && req.user.userRole) || 0,
      equipments,
      period: getActivePeriod(),
    });
    return res.status(200).json({ answer, suggestions, links });
  } catch (error) {
    console.error('Assistant error:', error);
    return res
      .status(500)
      .json({ message: 'The assistant could not answer right now. Please try again.' });
  }
};

module.exports = { ask, isRateLimited, RATE_LIMIT };
