const { Equipment } = require('../models');
const { answerQuestion, knowledgeText, OUT_OF_SCOPE_TEXT, privacyReply, suggestionsFor } = require('../utils/assistant');
const { askModel, isEnabled: aiEnabled } = require('../utils/llm');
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

// ---- daily AI quota (resets at midnight IST; kept in memory) ----
// ASSISTANT_DAILY_LIMIT       questions per day for everyone   (default 1000)
// ASSISTANT_USER_DAILY_LIMIT  questions per day per user      (default 40)
const QUOTA_MESSAGE =
  'The assistant\'s daily question limit has been reached. Please try again after some time.';
const UNAVAILABLE_MESSAGE =
  'The assistant could not answer right now. Please try again in a moment.';
const dayKey = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const usage = { day: '', total: 0, perUser: new Map() };
const takeQuota = (userId) => {
  const today = dayKey();
  if (usage.day !== today) {
    usage.day = today;
    usage.total = 0;
    usage.perUser = new Map();
  }
  const totalCap = Number(process.env.ASSISTANT_DAILY_LIMIT) || 1000;
  const userCap = Number(process.env.ASSISTANT_USER_DAILY_LIMIT) || 40;
  const mine = usage.perUser.get(userId) || 0;
  if (usage.total >= totalCap || mine >= userCap) return false;
  usage.total += 1;
  usage.perUser.set(userId, mine + 1);
  return true;
};
const resetDailyUsage = () => { usage.day = ''; };

// ASSISTANT_MODE=ai (default): every question goes to the AI helper.
// ASSISTANT_MODE=hybrid: built-in rules first, AI only for unmatched questions.
const mode = () => (process.env.ASSISTANT_MODE === 'hybrid' ? 'hybrid' : 'ai');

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
    const role = Number(req.user && req.user.userRole) || 0;

    // Questions about other people's bookings or personal data are refused here,
    // before anything can reach the AI helper.
    const blocked = privacyReply(message, role);
    if (blocked) return res.status(200).json(blocked);

    if (mode() === 'ai') {
      if (!aiEnabled()) {
        return res.status(200).json({ answer: UNAVAILABLE_MESSAGE, suggestions: suggestionsFor(role), links: [] });
      }
      if (!takeQuota(userId)) {
        return res.status(200).json({ answer: QUOTA_MESSAGE, suggestions: [], links: [] });
      }
    }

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

    const period = getActivePeriod();

    if (mode() === 'ai') {
      const ai = await askModel({
        message: message.trim(),
        role,
        equipments,
        period,
        knowledge: knowledgeText({ role, equipments, period }),
      });
      const suggestions = suggestionsFor(role);
      if (ai && ai.text) return res.status(200).json({ answer: ai.text, suggestions, links: [] });
      if (ai && ai.quota) return res.status(200).json({ answer: QUOTA_MESSAGE, suggestions: [], links: [] });
      if (ai && ai.outOfScope) return res.status(200).json({ answer: OUT_OF_SCOPE_TEXT, suggestions, links: [] });
      return res.status(200).json({ answer: UNAVAILABLE_MESSAGE, suggestions, links: [] });
    }

    // hybrid mode
    const result = answerQuestion({ message, role, equipments, period });
    let { answer, suggestions, links } = result;

    // Hybrid: the rule-based answer is used whenever a rule matched. Only when
    // nothing matched (and an AI key is configured) is the AI helper asked. It
    // never sees personal data, and any failure keeps the normal reply.
    if (result.fallback && aiEnabled()) {
      const ai = await askModel({
        message: message.trim(),
        role,
        equipments,
        period,
        knowledge: knowledgeText({ role, equipments, period }),
      });
      if (ai && ai.text) {
        answer = ai.text;
        links = [];
      } else if (ai && ai.quota) {
        answer = QUOTA_MESSAGE;
      } else if (ai && ai.outOfScope) {
        answer = OUT_OF_SCOPE_TEXT;
      }
    }
    return res.status(200).json({ answer, suggestions, links });
  } catch (error) {
    console.error('Assistant error:', error);
    return res
      .status(500)
      .json({ message: 'The assistant could not answer right now. Please try again.' });
  }
};

module.exports = { ask, isRateLimited, RATE_LIMIT, resetDailyUsage };
