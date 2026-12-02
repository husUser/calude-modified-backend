// utils/assistant.js
//
// Rule-based help assistant for the booking portal. No external service: it
// matches the question against a fixed set of topics (written from how the
// portal really works) and fills in live data (equipment, operators, the
// current booking period) that the controller passes in.
//
// Pure functions only (no DB, no network) so they are easy to test.

const { ALL_SLOTS } = require('./bookingSlots');

const ROLE_OPERATOR = 1;
const ROLE_TA = 2;
const ROLE_ADMIN = 3;
const ROLE_SUPER_ADMIN = 4;
const ROLE_PROFESSOR = 5;

const isOperator = (r) => r === ROLE_OPERATOR;
const isAdmin = (r) => r === ROLE_ADMIN || r === ROLE_SUPER_ADMIN;
const isStudent = (r) => !r; // role 0 / missing

// ---------- text helpers ----------
const normalize = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const compact = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const escapeRe = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

// keyword -> regexp. "book*" matches book, booked, booking...; all keywords
// match whole words only, so "hi" never matches inside "which".
const kwRegex = (kw) =>
  new RegExp(`(^| )${escapeRe(normalize(kw)).replace(/\*/g, '[a-z0-9]*')}( |$)`);

const hits = (text, keywords) =>
  keywords.reduce(
    (score, kw) => (kwRegex(kw).test(text) ? score + normalize(kw).split(' ').length : score),
    0,
  );

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const fmtDate = (iso) => {
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : String(iso);
};

// "Wednesday, 2 Dec 2026, 8:30 AM IST" for a Date (UTC instant)
const fmtIST = (date) => {
  const ist = new Date(date.getTime() + 5.5 * 3600 * 1000);
  const h = ist.getUTCHours();
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  const h12 = ((h + 11) % 12) + 1;
  return `${DAYS[ist.getUTCDay()]}, ${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}, ${h12}:${mm} ${h >= 12 ? 'PM' : 'AM'} IST`;
};

const bullets = (items) => items.map((i) => `• ${i}`).join('\n');
const steps = (items) => items.map((i, n) => `${n + 1}. ${i}`).join('\n');

// ---------- equipment helpers ----------
const slotText = (e) =>
  Array.isArray(e.bookingSlots) && e.bookingSlots.length > 0
    ? e.bookingSlots.join(', ')
    : `all slots (${ALL_SLOTS.join(', ')})`;

const statusText = (e) =>
  e.workingStatus === false
    ? `Not available right now (${e.workingStatusMessage || 'not functioning'})`
    : 'Working and open for booking';

const operatorText = (e) => {
  const parts = [];
  if (e.operatorName) parts.push(e.operatorName);
  if (e.operatorEmail) parts.push(`Email: ${e.operatorEmail}`);
  if (e.operatorPhoneNumber) parts.push(`Phone: ${e.operatorPhoneNumber}`);
  return parts.length ? parts.join('\n   ') : 'No operator details are on record yet.';
};

const GENERIC_NAME_WORDS = new Set(['the', 'and', 'for', 'spectrometer', 'spectrophotometer', 'spectroscopy', 'analyzer', 'analyser', 'system', 'machine', 'instrument', 'equipment', 'unit', 'model', 'series', 'microscope', 'chromatograph', 'chromatography', 'reactor', 'meter']);

// Find the equipment the user is talking about. Matches on the full name
// (ignoring spaces/punctuation, so "gcms" finds "GC-MS"); the longest match wins.
function findEquipment(message, equipments) {
  const msgCompact = compact(message);
  const msgNorm = ` ${normalize(message)} `;
  let best = null;
  let bestLen = 0;
  for (const e of equipments) {
    const name = compact(e.equipmentName);
    if (name.length < 2) continue;
    // short names (<=3 chars) must match as a whole word to avoid false hits
    const found =
      name.length <= 3
        ? msgNorm.includes(` ${normalize(e.equipmentName)} `)
        : msgCompact.includes(name);
    if (found && name.length > bestLen) {
      best = e;
      bestLen = name.length;
    }
  }
  if (best) return best;

  // No full-name match: accept a single distinctive word of a name (ftir for
  // FTIR Spectrometer), but only if exactly one equipment has that word.
  const words = new Set(normalize(message).split(' '));
  const candidates = equipments.filter((e) =>
    normalize(e.equipmentName)
      .split(' ')
      .some((t) => t.length >= 3 && !GENERIC_NAME_WORDS.has(t) && words.has(t)),
  );
  return candidates.length === 1 ? candidates[0] : null;
}

const equipmentNamesList = (equipments, limit = 12) => {
  const names = equipments.map((e) => e.equipmentName).filter(Boolean);
  const shown = names.slice(0, limit).join(', ');
  return names.length > limit ? `${shown} and ${names.length - limit} more` : shown;
};

// ---------- reply builders ----------
const reply = (answer, suggestions = [], links = []) => ({ answer, suggestions, links });

const DEFAULT_SUGGESTIONS = {
  student: ['How do I book a slot?', 'Which equipment is available?', 'Who is the operator of an equipment?', 'How long is a booking period?'],
  operator: ['How do I delete a booking?', 'How do I change slot timings?', 'How do I generate a report?', 'How do I block a booking day?'],
  admin: ['How do I add equipment?', 'How do I generate a report?', 'How do I post a notification?', 'What do the user roles mean?'],
  other: ['How do I use this portal?', 'Which equipment is available?', 'Who can I contact for help?'],
};

const suggestionsFor = (role) =>
  isStudent(role) ? DEFAULT_SUGGESTIONS.student
    : isOperator(role) ? DEFAULT_SUGGESTIONS.operator
      : isAdmin(role) ? DEFAULT_SUGGESTIONS.admin
        : DEFAULT_SUGGESTIONS.other;

const greeting = (role) => {
  const who = isOperator(role) ? 'operator' : isAdmin(role) ? 'admin' : isStudent(role) ? 'student' : 'user';
  return reply(
    `Hello! I'm the portal assistant. I can help with booking slots, the booking period and quota, equipment details, operator contacts and how to use the portal as a ${who}. What would you like to know?`,
    suggestionsFor(role),
  );
};

const OUT_OF_SCOPE_TEXT =
  'I can only help with this portal: booking slots, the booking period and quota, equipment and operator information, and how to use the pages. Could you rephrase your question, or pick one of these?';

// ---------- topics ----------
// Each topic: keywords (scored by words matched) and an answer(ctx) function.
const TOPICS = [
  {
    id: 'thanks',
    keywords: ['thanks', 'thank you', 'thankyou', 'thx', 'cheers'],
    answer: (c) => reply('You\'re welcome! Ask me anything else about booking or the equipment.', suggestionsFor(c.role)),
  },
  {
    id: 'help',
    keywords: ['help', 'what can you do', 'what can i ask', 'how can you help', 'topics', 'options', 'assist*'],
    answer: (c) => greeting(c.role),
  },
  {
    id: 'about',
    keywords: ['what is this', 'about this portal', 'about the portal', 'about this website', 'about the website', 'what is this portal', 'what is this website', 'portal', 'website', 'use this', 'how to use', 'how do i use'],
    answer: (c) =>
      reply(
        'This is the IA/FIST Lab Equipment Booking Portal. You pick an instrument on the Home page, see its open slots in a two-week table, select the slots you need and confirm. Operators manage the equipment and bookings, and admins manage equipment, faculty and users.\n\nTry asking: "How do I book a slot?" or "Which equipment is available?".',
        suggestionsFor(c.role),
        [{ label: 'Go to Home', to: '/dashboard' }],
      ),
  },
  {
    id: 'how_to_book',
    keywords: ['how to book', 'how do i book', 'how can i book', 'how book', 'book a slot', 'book slot', 'make a booking', 'booking process', 'steps to book', 'how to reserve', 'reserve', 'new booking', 'book equipment', 'book an instrument', 'how booking works', 'start booking', 'where to book'],
    answer: (c) =>
      reply(
        `Booking a slot:\n${steps([
          'On the Home page, open the dropdown and choose an instrument (only working instruments are listed).',
          'Click "View available slots" to open its booking table.',
          'Click the cells marked "Book" for the days and times you want; they turn to "Selected" (click again to unselect). You can select several.',
          'Press "Continue" to confirm. You\'ll see a message that the booking was successful.',
        ])}\n\nYou can only book dates in the current two-week period, weekdays only, and within your faculty's quota.`,
        ['What does Holiday / Not available mean?', 'What is the booking quota?', 'How long is a booking period?'],
        [{ label: 'Go to Home', to: '/dashboard' }],
      ),
  },
  {
    id: 'booking_period',
    keywords: ['booking period', 'two week*', '2 week*', 'fortnight', 'when does booking open', 'when can i book', 'new slots', 'when do slots open', 'slots open', 'wednesday', 'reset', 'booking window', 'which dates', 'what dates', 'current period', 'dates available', 'how long is', 'next period', 'period start*', 'period end*'],
    answer: (c) => {
      const p = c.period;
      if (!p) {
        return reply('Booking works in two-week periods. A new period opens every other Wednesday at 8:30 AM IST. Saturdays and Sundays are holidays.', suggestionsFor(c.role));
      }
      return reply(
        `Bookings run in two-week periods. The current period is ${fmtDate(p.startDate)} to ${fmtDate(p.endDate)}. The next period opens on ${fmtIST(p.nextTransitionAt)}.\n\nYou can only book dates inside the current period, and Saturdays and Sundays are holidays. Your faculty's quota is counted per period, so it starts fresh with each new period.`,
        ['What is the booking quota?', 'How do I book a slot?'],
      );
    },
  },
  {
    id: 'quota',
    keywords: ['quota', 'limit', 'limits', 'how many bookings', 'how many slots', 'maximum bookings', 'max bookings', 'faculty quota', 'quota exhausted', 'exhausted', 'cannot book more', 'cant book more', 'unable to book more', 'allowed bookings', 'booking limit', 'too many'],
    answer: (c) =>
      reply(
        'Each equipment has a maximum number of bookings per two-week period, and it is shared by everyone under the same faculty guide. If you see "Faculty quota exhausted", your group has used up its bookings on that equipment for the current period. The quota starts fresh when the next period opens. Ask me for the details of an equipment to see its limit, for example "details of HPLC".',
        ['How long is a booking period?', 'Which equipment is available?'],
      ),
  },
  {
    id: 'time_slots',
    keywords: ['time slot*', 'timings', 'timing', 'what time', 'slot time*', 'working hours', 'hours', 'lunch', 'which time', 'available times', 'rows', 'slot duration', 'how long is a slot', 'when is the lab open'],
    answer: (c) =>
      reply(
        `Each slot is one hour, between 9 AM and 5 PM, with a break between 1 PM and 2 PM:\n${bullets(ALL_SLOTS)}\n\nSome equipment opens only some of these rows (for example only 9AM-10AM). Ask for the details of an equipment to see its open slots.`,
        ['Which equipment is available?', 'How do I book a slot?'],
      ),
  },
  {
    id: 'cell_meanings',
    keywords: ['holiday', 'weekend*', 'saturday', 'sunday', 'blocked', 'block*', 'closed without booking', 'not available', 'unavailable', 'colour*', 'color*', 'cell*', 'legend', 'greyed', 'grey', 'gray', 'selected', 'why cant i book', 'why can t i book', 'cannot select', 'cant select'],
    answer: (c) =>
      reply(
        `What the booking table cells mean:\n${bullets([
          '"Book": free, click to select it.',
          '"Selected": chosen by you but not confirmed yet; click again to unselect, or press Continue to confirm.',
          '"Booked": already taken; hover over it to see the booking details.',
          '"Holiday": Saturdays and Sundays cannot be booked.',
          'A reason such as "Public Holiday", "Equipment Not Working", "Professor Booking" or "External User": that day was blocked by an operator or admin.',
          '"Closed without booking": the time has already passed.',
          '"Not available": this equipment does not offer that time row.',
        ])}`,
        ['How do I book a slot?', 'Who is the operator of an equipment?'],
      ),
  },
  {
    id: 'multi_select',
    keywords: ['multiple slot*', 'more than one slot', 'several slots', 'two slots', 'many slots', 'consecutive', 'back to back', 'unselect', 'deselect'],
    answer: () =>
      reply('Yes, you can select several cells in the booking table before pressing "Continue"; they are all booked together and all count towards your faculty quota. Click a "Selected" cell again to unselect it.', ['What is the booking quota?', 'How do I book a slot?']),
  },
  {
    id: 'cancel_booking',
    keywords: ['cancel*', 'cancel* my booking*', 'cancel* a booking*', 'cancel* the booking*', 'cancel* booking*', 'delete my booking*', 'delete a booking*', 'delete booking', 'delete my booking', 'remove booking', 'undo booking', 'withdraw', 'change booking', 'modify booking', 'edit booking', 'reschedule', 'wrong booking', 'booked by mistake', 'booked wrongly', 'wrong slot', 'wrong date'],
    answer: (c) => {
      if (isOperator(c.role)) {
        return reply(
          `To delete a booking (only for equipment assigned to you):\n${steps([
            'Open "Operator Dashboard".',
            'Find the booking row and click "Delete Booking".',
            'Confirm in the "Are you sure?" window.',
          ])}\n\nThe slot becomes free again for others and the student's quota is released.`,
          ['How do I change slot timings?', 'Who can delete a booking?'],
          [{ label: 'Open Operator Dashboard', to: '/operatorList' }],
        );
      }
      if (isAdmin(c.role)) {
        return reply('Bookings are deleted by the operator assigned to that equipment, from the Operator Dashboard. If the equipment has no suitable operator, you can reassign it with Equipment Transfer on the Add Equipment page.', ['How do I transfer equipment to another operator?']);
      }
      return reply(
        'Once a slot is booked, it cannot be cancelled from the student side. Only the operator assigned to that equipment can delete a booking, so please contact the operator. Ask me "Who is the operator of <equipment>?" to get their contact details.',
        ['Who is the operator of an equipment?', 'What is the booking quota?'],
      );
    },
  },
  {
    id: 'who_can_delete',
    keywords: ['who can delete', 'who can cancel', 'who deletes', 'who cancels', 'who can remove'],
    answer: () => reply('Only the operator assigned to the equipment can delete a booking. Students cannot cancel their own bookings after booking, so contact the operator if something needs to change.', ['Who is the operator of an equipment?']),
  },
  {
    id: 'my_bookings',
    keywords: ['my booking*', 'booking history', 'my history', 'past booking*', 'view my bookings', 'where are my bookings', 'check my booking*', 'see my booking*', 'booking status', 'my slots', 'my reservations'],
    answer: (c) =>
      reply(
        'Your bookings are on the "My Booking" page (Student Booking History). It lists each booking with the equipment, date, time slot, booking ID and your confirmation status. Use "Hide completed bookings" to hide finished ones and "Show All Hidden bookings" to see everything again.',
        ['What does Complete Booking do?', 'Can I cancel a booking?'],
        isOperator(c.role) || isAdmin(c.role) || isStudent(c.role) ? [{ label: 'Open My Booking', to: '/myBookings' }] : [],
      ),
  },
  {
    id: 'complete_booking',
    keywords: ['complete booking', 'results collected', 'results not collected', 'result*', 'collect*', 'completed', 'complete', 'confirm results', 'confirmation status'],
    answer: () =>
      reply(
        'After you have collected your results from the operator, open "My Booking" and click "Complete Booking" on that row. It then shows "Completed" and the confirmation reads "Results collected". Rows that still show "Results not collected" are not completed yet.',
        ['How do I hide completed bookings?', 'Where are my bookings?'],
        [{ label: 'Open My Booking', to: '/myBookings' }],
      ),
  },
  {
    id: 'hide_completed',
    keywords: ['hide completed', 'hide completed bookings', 'show all hidden', 'hidden bookings', 'hide', 'hidden', 'show all'],
    answer: () =>
      reply('On "My Booking", click "Hide completed bookings" to hide rows marked "Results collected". Click "Show All Hidden bookings" to bring them back. Rows that are not completed always stay visible.', ['What does Complete Booking do?']),
  },
  {
    id: 'signup',
    keywords: ['sign up', 'signup', 'register*', 'create account', 'new account', 'new user', 'join', 'create user'],
    answer: () =>
      reply(
        `To create an account:\n${steps([
          'On the login page, choose Sign Up.',
          'Fill in your name, institute ID, institute email, contact number and password, and choose your guide (faculty).',
          'Your guide receives a confirmation email. You can log in once they confirm.',
        ])}`,
        ['I cannot log in', 'I forgot my password'],
      ),
  },
  {
    id: 'verify_user',
    roles: [4],
    keywords: ['verify student', 'verify a student', 'verify user', 'verify a user', 'verify by email', 'manually verify', 'manual verification', 'guide not responding', 'guide cannot verify', 'not verified', 'verif*'],
    answer: () =>
      reply(
        `As a super admin you can verify an account when the guide cannot confirm it:\n${steps([
          'Open "Verify Student" in the top menu.',
          'Type the user\'s email address and click Verify.',
          'Check the email shown in the confirmation window and click Verify to confirm.',
        ])}\nDo this only with a valid reason, since it skips the guide\'s confirmation.`,
        ['How do I add equipment?'],
        [{ label: 'Open Verify Student', to: '/verifyStudent' }],
      ),
  },
  {
    id: 'login_problem',
    keywords: ['cannot login', 'cant login', 'unable to login', 'login problem', 'login issue', 'log in', 'login', 'not verified', 'verif*', 'guide email', 'confirmation email', 'sign in', 'access denied'],
    answer: () =>
      reply(
        'Log in with your institute email and password. If you see "You\'re not verified yet", your guide has not yet responded to the confirmation email sent at sign-up. Ask your guide to confirm it, then try again. If the password is the problem, use "Forgot password?" on the login page.',
        ['I forgot my password', 'Who can I contact for help?'],
      ),
  },
  {
    id: 'forgot_password',
    keywords: ['forgot password', 'forgot my password', 'reset password', 'change password', 'password reset', 'lost password', 'new password', 'password'],
    answer: () =>
      reply('On the login page click "Forgot password?", enter your email, and a password reset link is sent to it. Open the link to set a new password.', ['I cannot log in']),
  },
  {
    id: 'contact',
    keywords: ['contact', 'who can i contact', 'who to contact', 'whom to contact', 'contact us', 'support', 'help desk', 'report a problem', 'problem', 'issue', 'complaint', 'feedback', 'query', 'reach', 'phone', 'email', 'call'],
    answer: (c) =>
      reply(
        'For help with a particular instrument, contact its operator (ask me "Who is the operator of <equipment>?"). For anything else about the portal, use the ContactUs page of the website.',
        ['Who is the operator of an equipment?'],
        [{ label: 'Open ContactUs', to: '/contactForCode' }],
      ),
  },
  {
    id: 'report',
    keywords: ['report*', 'download pdf', 'pdf', 'statistics', 'booking summary', 'export'],
    answer: (c) => {
      if (isOperator(c.role) || isAdmin(c.role)) {
        return reply(
          `To generate a booking report:\n${steps([
            'Open "Report" in the menu.',
            'Choose the equipment (or the total for all your equipment), then a From and To date.',
            'Click Generate Report to download the PDF.',
          ])}\n\nOperators can report on their own equipment; admins can report on all equipment.`,
          ['How do I delete a booking?'],
          [{ label: 'Open Report', to: '/generateReport' }],
        );
      }
      return reply('Booking reports are available to operators and admins only. If you need one, please contact the operator of your equipment.', ['Who is the operator of an equipment?']);
    },
  },
  {
    id: 'operator_dashboard',
    keywords: ['operator dashboard', 'update booking status', 'operator status', 'dont show', 'don t show', 'student details', 'booking table for operator'],
    roles: [ROLE_OPERATOR, ROLE_TA, ROLE_ADMIN, ROLE_SUPER_ADMIN],
    answer: (c) =>
      reply(
        'The Operator Dashboard lists the bookings for the equipment assigned to you, with the student\'s name, institute ID, email and contact number, so you can reach them when needed. From there you can update a booking\'s status, hide a row with "Don\'t Show", or delete a booking with "Delete Booking" (with a confirmation).',
        ['How do I delete a booking?'],
        [{ label: 'Open Operator Dashboard', to: '/operatorList' }],
      ),
  },
  {
    id: 'block_booking',
    keywords: ['block booking', 'block slot*', 'block equipment', 'block date*', 'block day*', 'block a day', 'block a booking day', 'blocking'],
    roles: [ROLE_OPERATOR, ROLE_ADMIN, ROLE_SUPER_ADMIN],
    answer: () =>
      reply('Open "Block Booking", choose the reason (for example Public Holiday or Equipment Not Working), the month and the date, then click "Set Blocking". Students then see that reason in place of "Book" on that day. You can delete a blocking from the list below the form.', ['How do I mark equipment as not working?'], [{ label: 'Open Block Booking', to: '/blockBooking' }]),
  },
  {
    id: 'equipment_status',
    keywords: ['alter equipment status', 'equipment status', 'mark equipment', 'maintenance', 'out of order', 'stopped working', 'not working', 'not functioning', 'offline', 'broken', 'working status'],
    answer: (c) => {
      if (isOperator(c.role) || isAdmin(c.role)) {
        return reply('Use "Alter Equipment Status" in the menu to mark an equipment as working or not working, with a message explaining why. Equipment marked as not working disappears from the Home dropdown and is listed under "Not available for booking right now".', ['How do I block a booking day?'], [{ label: 'Open Alter Equipment Status', to: '/EquipStatusUpdate' }]);
      }
      return reply('Equipment that is not working is hidden from the Home dropdown and listed under "Not available for booking right now" with the reason. An operator updates this status. Ask me "Which equipment is not working?" for the current list.', ['Which equipment is not working?']);
    },
  },
  {
    id: 'add_equipment',
    keywords: ['add equipment', 'new equipment', 'add instrument', 'register equipment', 'create equipment', 'add an equipment', 'add machine'],
    roles: [ROLE_OPERATOR, ROLE_ADMIN, ROLE_SUPER_ADMIN],
    answer: () =>
      reply(`On the "Add Equipment" page, fill in the equipment name, model, maximum samples, maximum bookings per two weeks, the operator, the working status and the booking rows (full display, or 1-6 rows with chosen times), then submit. The same page lists existing equipment and has the Equipment Transfer and Slot Timings sections.`, ['How do I change slot timings?', 'How do I transfer equipment to another operator?'], [{ label: 'Open Add Equipment', to: '/addEquipments' }]),
  },
  {
    id: 'slot_timings',
    keywords: ['slot timing*', 'change timing*', 'change slots', 'booking rows', 'rows per day', 'one sample per day', 'full display', 'change time', 'edit slots', 'open rows', 'which rows', 'one row', 'single row', 'fewer rows', 'few rows', 'missing row*', 'row* missing', 'row* visible'],
    answer: (c) => {
      if (isOperator(c.role) || isAdmin(c.role)) {
        return reply(
          `To change which time rows an equipment offers:\n${steps([
            'Open "Add Equipment" and scroll to "Equipment Slot Timings".',
            'Click "Change Timing" on the equipment (operators see only their own).',
            'Choose full display or 1-6 rows and pick the times, then click Update.',
            'Confirm in the "Are you sure?" window.',
          ])}\n\nExisting bookings are not affected; they stay booked even if their row is no longer offered.`,
          ['How do I add equipment?'],
          [{ label: 'Open Add Equipment', to: '/addEquipments' }],
        );
      }
      return reply('Each equipment can offer all time slots or only some (for example just 9AM-10AM). The booking table shows only the rows that equipment offers. Ask for the details of an equipment, such as "details of HPLC", to see its open slots.', ['Which equipment is available?']);
    },
  },
  {
    id: 'transfer',
    keywords: ['transfer', 'reassign', 'change operator', 'new operator', 'hand over', 'handover', 'assign operator'],
    answer: (c) =>
      isOperator(c.role) || isAdmin(c.role)
        ? reply('Use the "Equipment Transfer" section on the Add Equipment page: choose the equipment and the new operator, then confirm. The new operator then manages the equipment\'s bookings and timings.', ['How do I change slot timings?'], [{ label: 'Open Add Equipment', to: '/addEquipments' }])
        : reply('The operator of an equipment can be changed by an operator or admin using Equipment Transfer. If you need to reach the current operator, ask me "Who is the operator of <equipment>?".', ['Who is the operator of an equipment?']),
  },
  {
    id: 'notifications',
    keywords: ['notification*', 'notice*', 'announcement*', 'ticker', 'alert*', 'news'],
    answer: (c) =>
      isAdmin(c.role)
        ? reply('Open "Notification" in the menu to add or remove notices. Notices scroll at the top of the Home page for everyone.', [], [{ label: 'Open Notification', to: '/notification' }])
        : reply('Notices from the admins scroll in the bar at the top of the Home page, for example about maintenance or schedule changes.', ['Which equipment is not working?']),
  },
  {
    id: 'faculty',
    keywords: ['professor*', 'faculty', 'guide', 'supervisor', 'advisor', 'mentor'],
    answer: () =>
      reply('You choose your guide (faculty) when you sign up, and they confirm your account by email. Your bookings count towards your guide\'s quota for each equipment. Faculty can see their students\' bookings from the Faculty Dashboard.', ['What is the booking quota?', 'I cannot log in']),
  },
  {
    id: 'roles',
    keywords: ['role*', 'privilege*', 'who can use', 'who can access', 'permission*', 'access', 'admin', 'operator', 'ta', 'student'],
    answer: () =>
      reply(
        `Roles in the portal:\n${bullets([
          'Students book slots, track their bookings and mark results as collected.',
          'Operators manage the equipment assigned to them: bookings, blocking, status, slot timings, transfers and reports.',
          'TAs can view the Operator Dashboard.',
          'Admins and super-admins manage equipment, faculty, users, roles and notifications, and can generate reports.',
          'Faculty see their students\' bookings.',
        ])}`,
        suggestionsFor(null),
      ),
  },
  {
    id: 'sample_batch',
    keywords: ['chns', 'sample batch', 'batch equipment', 'batch booking', 'bring your samples', 'bring my samples', 'sample count booking'],
    answer: () =>
      reply('Sample-batch equipment such as CHNS has no slot table. Choose it on the dashboard, enter how many samples you will bring (up to the per-person limit shown) and submit. Your professor\'s sample quota for the two-week booking period is shared by your lab, and you can keep booking until it is used up. When enough samples have gathered, the operator notifies bookings in the order they were made. You will get an email (check your spam folder too) and a "Bring your samples" message on My Bookings with the bring-by date. Only the operator can cancel a booking, so tell the operator if something changes.', ['How do I book a slot?', 'How do I see my bookings?'], [{ label: 'My Bookings', to: '/myBookings' }]),
  },
  {
    id: 'samples',
    keywords: ['sample*', 'how many samples', 'max sample*'],
    answer: () => reply('Each equipment lists a maximum number of samples per slot. Ask for the details of an equipment, such as "details of HPLC", to see it.', ['Which equipment is available?']),
  },
];

// ---------- privacy guard ----------
// The assistant never looks up other people's bookings or personal data.
const PRIVACY_KEYWORDS = [
  'who booked', 'who has booked', 'who is using', 'who is booked', 'booked by', 'who reserved',
  'student phone', 'student email', 'student contact', 'student number', 'user list', 'list of users',
  'other user*', 'other student*', 'someone s', 'lab mate*', 'labmate*', 'classmate*', 'password of',
  'their phone', 'his phone', 'her phone', 'their email', 'his email', 'her email',
];

// Privacy guard, usable on its own: returns a refusal reply for questions about
// other people's bookings or personal details, otherwise null. The controller runs
// this BEFORE anything is sent to the AI helper.
function privacyReply(message, role) {
  const r = Number(role) || 0;
  if (hits(normalize(message), PRIVACY_KEYWORDS) === 0) return null;
  if (isOperator(r) || isAdmin(r)) {
    return reply('I can\'t look up individual students or their bookings. For the equipment assigned to you, the Operator Dashboard shows each booking with the student\'s name, email and contact number.', ['How do I delete a booking?'], [{ label: 'Open Operator Dashboard', to: '/operatorList' }]);
  }
  return reply('Sorry, I can\'t share other people\'s booking or personal details. I can help with your own bookings, the booking rules, equipment information and operator contacts.', suggestionsFor(r));
}

// ---------- main entry ----------
/**
 * @param {object} args
 * @param {string} args.message
 * @param {number} args.role               from the verified token
 * @param {object[]} args.equipments       plain objects (public fields only)
 * @param {object} [args.period]           getActivePeriod() result
 */
function answerQuestion({ message, role, equipments = [], period = null }) {
  const r = Number(role) || 0;
  const text = normalize(message);
  const ctx = { role: r, equipments, period };

  if (!text) return greeting(r);

  // 1. privacy
  if (hits(text, PRIVACY_KEYWORDS) > 0) {
    if (isOperator(r) || isAdmin(r)) {
      return reply('I can\'t look up individual students or their bookings. For the equipment assigned to you, the Operator Dashboard shows each booking with the student\'s name, email and contact number.', ['How do I delete a booking?'], [{ label: 'Open Operator Dashboard', to: '/operatorList' }]);
    }
    return reply('Sorry, I can\'t share other people\'s booking or personal details. I can help with your own bookings, the booking rules, equipment information and operator contacts.', suggestionsFor(r));
  }

  const equipment = findEquipment(message, equipments);
  const wantsOperator = hits(text, ['operator*', 'technician', 'in charge', 'incharge', 'responsible', 'contact', 'phone', 'email', 'mobile', 'number', 'call', 'reach', 'who handles', 'who manages']) > 0;
  const wantsSlots = hits(text, ['slot*', 'time*', 'timing*', 'row*', 'hours', 'when', 'open', 'schedule']) > 0;

  // 2. a specific equipment was named
  if (equipment) {
    if (wantsOperator) {
      return reply(
        `Operator of ${equipment.equipmentName}:\n   ${operatorText(equipment)}`,
        [`Details of ${equipment.equipmentName}`, 'How do I book a slot?'],
        equipment.workingStatus === false ? [] : [],
      );
    }
    if (wantsSlots && !hits(text, ['detail*', 'info*', 'about', 'tell me'])) {
      return reply(
        `${equipment.equipmentName} is open for booking in: ${slotText(equipment)}.`,
        [`Details of ${equipment.equipmentName}`, `Who is the operator of ${equipment.equipmentName}?`],
      );
    }
    const lines = [
      `${equipment.equipmentName}`,
      equipment.equipmentModel ? `• Model: ${equipment.equipmentModel}` : null,
      `• Status: ${statusText(equipment)}`,
      equipment.maxSamples ? `• Max samples per slot: ${equipment.maxSamples}` : null,
      equipment.maxBookingsPerTwoWeeks ? `• Max bookings per two weeks (per faculty): ${equipment.maxBookingsPerTwoWeeks}` : null,
      `• Open slots: ${slotText(equipment)}`,
      `• Operator: ${operatorText(equipment)}`,
    ].filter(Boolean);
    return reply(lines.join('\n'), ['How do I book a slot?', `Who is the operator of ${equipment.equipmentName}?`]);
  }

  // 3. live lists
  const asksNotWorking = hits(text, ['not working', 'not functioning', 'offline', 'out of order', 'broken', 'under maintenance', 'unavailable', 'down']) > 0 &&
    hits(text, ['which', 'what', 'list', 'any', 'currently', 'right now', 'show', 'are there', 'is there']) > 0;
  if (asksNotWorking) {
    const down = equipments.filter((e) => e.workingStatus === false);
    return down.length
      ? reply(`Currently not available:\n${bullets(down.map((e) => `${e.equipmentName}: ${e.workingStatusMessage || 'not functioning'}`))}`, ['Which equipment is available?'])
      : reply('All equipment is currently working.', ['Which equipment is available?']);
  }

  const asksList = hits(text, ['which equipment', 'what equipment', 'list equipment', 'all equipment', 'equipment list', 'available equipment', 'what instrument*', 'which instrument*', 'list of equipment', 'list of instrument*', 'equipments', 'instruments', 'machines', 'what can i book', 'what is available']) > 0;
  if (asksList) {
    if (!equipments.length) return reply('No equipment has been added yet.', suggestionsFor(r));
    const working = equipments.filter((e) => e.workingStatus !== false);
    const down = equipments.filter((e) => e.workingStatus === false);
    let out = `Available for booking (${working.length}):\n${bullets(working.map((e) => e.equipmentName)) || '• none right now'}`;
    if (down.length) out += `\n\nNot working right now (${down.length}):\n${bullets(down.map((e) => e.equipmentName))}`;
    return reply(out, ['Who is the operator of an equipment?', 'How do I book a slot?'], [{ label: 'Go to Home', to: '/dashboard' }]);
  }

  // operator question without a named equipment
  if (hits(text, ['operator*', 'technician', 'who handles', 'who manages', 'in charge', 'incharge']) > 0 && !hits(text, ['dashboard', 'become', 'transfer', 'change operator', 'assign'])) {
    if (!equipments.length) return reply('No equipment has been added yet.', suggestionsFor(r));
    return reply(
      `Which equipment? Tell me the name, for example "Who is the operator of ${equipments[0].equipmentName}?". Available: ${equipmentNamesList(equipments)}.`,
      equipments.slice(0, 4).map((e) => `Who is the operator of ${e.equipmentName}?`),
    );
  }

  // 4. topics (best score wins; ties go to the earlier, more specific topic)
  let best = null;
  let bestScore = 0;
  for (const topic of TOPICS) {
    if (topic.roles && !topic.roles.includes(r)) continue;
    const score = hits(text, topic.keywords);
    // on a tie prefer a role-specific topic, for example the operator block booking help
    if (score > bestScore || (score > 0 && score === bestScore && topic.roles && !(best && best.roles))) {
      best = topic;
      bestScore = score;
    }
  }
  if (best) return { ...best.answer(ctx), topic: best.id };

  // 5. greeting only if nothing else matched
  if (hits(text, ['hi', 'hello', 'hey', 'namaste', 'good morning', 'good afternoon', 'good evening', 'hii', 'hiii']) > 0) return greeting(r);

  // 6. out of scope (fallback: true lets the controller try the optional AI helper)
  return { ...reply(OUT_OF_SCOPE_TEXT, suggestionsFor(r)), fallback: true };
}

// The portal guide as plain text for the optional AI helper: the same answers the
// rule-based assistant gives, so both always agree. Role-specific topics only
// appear for the roles they are meant for.
function knowledgeText({ role, equipments, period }) {
  const r = Number(role);
  const ctx = { role: r, equipments: equipments || [], period };
  return TOPICS
    .filter((t) => !['thanks', 'help', 'samples'].includes(t.id) && (!t.roles || t.roles.includes(r)))
    .map((t) => {
      try { return `[${t.id}] ${String(t.answer(ctx).answer).replace(/\s+/g, ' ').slice(0, 700)}`; } catch (e) { return ''; }
    })
    .filter(Boolean)
    .join('\n');
}

module.exports = { answerQuestion, normalize, findEquipment, TOPICS, knowledgeText, OUT_OF_SCOPE_TEXT, privacyReply, suggestionsFor };
