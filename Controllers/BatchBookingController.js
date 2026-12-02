// Sample-batch equipment (CHNS).
//
// Students do not pick a slot: they enter how many samples they will bring.
// When enough samples have gathered, the operator notifies the first-come
// first-served bookings by email and they bring the samples by a set date.
//
// Normal slot-table equipment never touches this file.
const { Op } = require('sequelize');
const {
  Equipment, Booking, Result, Report, User, Professor, BatchNotification,
} = require('../models');
const mailer = require('../utils/mailer');
const { getActivePeriod } = require('../utils/bookingPeriod');
const { buildReportRows, isRealISODate } = require('../utils/reportSnapshot');
const {
  todayIST, monthPrefix, toPositiveInt, selectForThreshold, withLock, escapeHtml,
} = require('../utils/batchBooking');

const MESSAGES = {
  exceeds: 'The amount inserted exceeds the individual quota.',
  quota: 'Faculty quota exhausted',
  paused:
    'New bookings for this equipment are paused for a few minutes while the operator notifies the current batch. Please try again shortly.',
};

// ---- in-memory run registry (one run at a time per equipment) -------------
// Lives in memory on purpose: if the server restarts, the run stops and the
// pause lifts by itself. Rows are marked notified one by one, so a retry
// picks up exactly the ones that were missed.
const jobs = new Map(); // equipmentId -> run state
const isLocked = (equipmentId) => {
  const j = jobs.get(equipmentId);
  return !!j && j.state === 'running';
};

const delayMs = () => {
  const n = Number(process.env.BATCH_EMAIL_DELAY_MS);
  return Number.isFinite(n) && n >= 0 ? n : 300;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const isBatch = (equipment) => !!equipment && equipment.bookingType === 'batch';

// The operator assigned to the equipment, or an admin / super admin.
const canManage = (req, equipment) => {
  const role = Number(req.user && req.user.userRole);
  if (role === 3 || role === 4) return true;
  return role === 1 && !!equipment && equipment.operatorUserID === req.user.userId;
};

const prettyDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (!m) return String(iso);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(m[3])} ${names[Number(m[2]) - 1]} ${m[1]}`;
};

const samplesText = (n) => `${n} sample${Number(n) === 1 ? '' : 's'}`;

// ---------------------------------------------------------------------------
// POST /api/batch/sampleBooking   { equipmentId, sampleCount }
// ---------------------------------------------------------------------------
const sampleBooking = async (req, res) => {
  const userId = req.user && req.user.userId;
  if (!userId) return res.status(403).json({ message: 'You are not Authorized' });

  const { equipmentId } = req.body || {};
  if (!equipmentId) return res.status(400).json({ message: 'Equipment is required.' });

  const count = toPositiveInt(req.body.sampleCount);
  if (count === null) {
    return res.status(400).json({ message: 'Please enter a whole number of samples (1 or more).' });
  }

  try {
    const equipment = await Equipment.findByPk(equipmentId);
    if (!equipment) return res.status(404).json({ message: 'Equipment not found.' });
    if (!isBatch(equipment)) {
      return res.status(400).json({ message: 'This equipment is booked from its booking table.' });
    }
    if (!equipment.workingStatus) {
      return res.status(400).json({ message: equipment.workingStatusMessage || 'Equipment not functioning' });
    }
    if (isLocked(equipmentId)) return res.status(423).json({ message: MESSAGES.paused });

    const user = await User.findOne({ where: { userId } });
    if (!user) return res.status(404).json({ message: 'User not found.' });
    if (!user.guideId) {
      return res.status(400).json({ message: 'Your guide (professor) is not set on your profile.' });
    }

    const perPerson = toPositiveInt(equipment.maxSamples);
    const facultyQuota = toPositiveInt(equipment.maxBookingsPerTwoWeeks);
    if (!perPerson || !facultyQuota) {
      return res.status(400).json({ message: 'The sample limits for this equipment are not set. Please contact the operator.' });
    }
    if (count > perPerson) {
      return res.status(400).json({ message: `${MESSAGES.exceeds} (maximum ${perPerson} per person)` });
    }

    // Quota check and insert run one after another per equipment, so two
    // students from one lab booking at the same moment cannot both fit.
    const outcome = await withLock(`batch:${equipmentId}`, async () => {
      if (isLocked(equipmentId)) return { status: 423, body: { message: MESSAGES.paused } };

      const today = todayIST();

      // Same rule as the other equipment: the only cap is the professor's quota
      // for the current two-week booking period. Anyone in the lab can book,
      // as often as they like, until the quota is used up.
      const period = getActivePeriod();
      const inPeriod = { [Op.gte]: period.transitionAt, [Op.lt]: period.nextTransitionAt };

      const used = (await Result.sum('sampleCount', {
        where: {
          equipmentId,
          guideId: user.guideId,
          createdAt: inPeriod,
        },
      })) || 0;
      if (used + count > facultyQuota) {
        return {
          status: 400,
          body: { message: `${MESSAGES.quota} (${Math.max(facultyQuota - used, 0)} samples left in this booking period)` },
        };
      }

      const displayBookingId = String(Math.floor(100000 + Math.random() * 900000));
      const label = samplesText(count);
      const t = await Booking.sequelize.transaction();
      try {
        const booking = await Booking.create({
          userId, equipmentId, guideId: user.guideId, displayBookingId,
          bookedDate: today, slotTime: label, slotDate: today, bookingStatus: 'Booked',
        }, { transaction: t });

        await Result.create({
          bookingId: booking.bookingId, userId, equipmentId, guideId: user.guideId,
          displayBookingId, bookedDate: today, slotTime: label,
          slotDate: 'Waiting for batch', sampleCount: count,
        }, { transaction: t });

        const professor = await Professor.findByPk(user.guideId, { transaction: t });
        await Report.bulkCreate(
          buildReportRows({
            createdBookings: [{ bookingId: booking.bookingId, displayBookingId, bookedDate: today, sampleCount: count }],
            user, professor, equipment,
          }),
          { transaction: t },
        );
        await t.commit();
      } catch (err) {
        await t.rollback();
        throw err;
      }
      return { status: 201, body: { message: 'Booking successful.', displayBookingId, sampleCount: count } };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    console.error('Sample booking error:', error);
    return res.status(500).json({ message: 'An error occurred while processing the booking.' });
  }
};

// ---- helpers for the operator side ----------------------------------------
const waitingRows = (equipmentId) =>
  Result.findAll({ where: { equipmentId, notifiedAt: null, sampleCount: { [Op.ne]: null } } });

const sumSamples = (rows) => rows.reduce((n, r) => n + (Number(r.sampleCount) || 0), 0);

// A run recorded as "running" with no live run in memory means the server
// restarted part-way. Mark it so the operator can retry the missed emails.
const settleStaleRun = async (equipmentId) => {
  if (isLocked(equipmentId)) return;
  const stale = await BatchNotification.findAll({ where: { equipmentId, status: 'running' } });
  for (const run of stale) {
    await run.update({ status: 'interrupted', finishedAt: new Date() });
  }
};

const loadEquipment = async (req, res) => {
  const equipment = await Equipment.findByPk(req.params.equipmentId || (req.body && req.body.equipmentId));
  if (!equipment) {
    res.status(404).json({ message: 'Equipment not found.' });
    return null;
  }
  if (!isBatch(equipment)) {
    res.status(400).json({ message: 'This equipment does not use sample batches.' });
    return null;
  }
  if (!canManage(req, equipment)) {
    res.status(403).json({ message: 'Only the operator of this equipment can do this.' });
    return null;
  }
  return equipment;
};

// ---------------------------------------------------------------------------
// GET /api/batch/status/:equipmentId   (operator of the equipment / admin)
// ---------------------------------------------------------------------------
const getBatchStatus = async (req, res) => {
  try {
    const equipment = await loadEquipment(req, res);
    if (!equipment) return;
    const { equipmentId } = equipment;
    await settleStaleRun(equipmentId);

    const waiting = await waitingRows(equipmentId);
    const notifiedCount = await Result.count({
      where: { equipmentId, notifiedAt: { [Op.ne]: null }, sampleCount: { [Op.ne]: null } },
    });
    const runs = await BatchNotification.findAll({
      where: { equipmentId }, order: [['startedAt', 'DESC']], limit: 5,
    });

    let retryable = 0;
    const last = runs[0];
    if (last && (last.status === 'partial' || last.status === 'interrupted')) {
      retryable = await Result.count({ where: { notifyBatchId: last.batchNotificationId, notifiedAt: null } });
    }

    const job = jobs.get(equipmentId) || null;
    return res.status(200).json({
      equipmentId,
      waitingBookings: waiting.length,
      waitingSamples: sumSamples(waiting),
      notifiedBookings: notifiedCount,
      retryable,
      job: job && {
        state: job.state, total: job.total, sent: job.sent, failed: job.failed.length,
        skipped: job.skipped, startedAt: job.startedAt, finishedAt: job.finishedAt,
      },
      lastRuns: runs.map((r) => ({
        id: r.batchNotificationId, startedAt: r.startedAt, finishedAt: r.finishedAt,
        triggeredByName: r.triggeredByName, threshold: r.threshold, bringByDate: r.bringByDate,
        selectedBookings: r.selectedBookings, selectedSamples: r.selectedSamples,
        sentCount: r.sentCount, failedCount: r.failedCount, status: r.status,
      })),
    });
  } catch (error) {
    console.error('Batch status error:', error);
    return res.status(500).json({ message: 'Could not load the batch status.' });
  }
};

// ---------------------------------------------------------------------------
// GET /api/batch/preview/:equipmentId?threshold=50
// Who would be notified for this threshold. Changes nothing.
// ---------------------------------------------------------------------------
const previewNotify = async (req, res) => {
  try {
    const equipment = await loadEquipment(req, res);
    if (!equipment) return;
    const threshold = toPositiveInt(req.query.threshold);
    if (threshold === null) {
      return res.status(400).json({ message: 'Enter the number of samples as a whole number (1 or more).' });
    }
    const waiting = await waitingRows(equipment.equipmentId);
    const pick = selectForThreshold(waiting, threshold);
    return res.status(200).json({
      threshold,
      waitingSamples: sumSamples(waiting),
      reached: pick.reached,
      bookings: pick.reached ? pick.selected.length : 0,
      samples: pick.reached ? pick.samples : 0,
    });
  } catch (error) {
    console.error('Batch preview error:', error);
    return res.status(500).json({ message: 'Could not prepare the notification.' });
  }
};

// ---- the email --------------------------------------------------------------
const buildEmail = ({ user, equipment, row, bringByDate }) => {
  const when = prettyDate(bringByDate);
  const n = samplesText(row.sampleCount);
  const link = process.env.FRONTEND_URL ? escapeHtml(process.env.FRONTEND_URL) : '';
  return {
    to: user.email,
    subject: `Please bring your samples for ${equipment.equipmentName} by ${when}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222">
        <h2 style="color:#0A7075">Your ${escapeHtml(equipment.equipmentName)} batch is ready</h2>
        <p>Dear ${escapeHtml(user.firstName)} ${escapeHtml(user.lastName || '')},</p>
        <p>Enough samples have gathered for the next ${escapeHtml(equipment.equipmentName)} run.
        Please hand over your <b>${escapeHtml(n)}</b> to the operator on or before
        <b>${escapeHtml(when)}</b>.</p>
        <table style="border-collapse:collapse">
          <tr><td style="padding:4px 12px 4px 0">Booking ID</td><td><b>${escapeHtml(row.displayBookingId)}</b></td></tr>
          <tr><td style="padding:4px 12px 4px 0">Samples</td><td><b>${escapeHtml(row.sampleCount)}</b></td></tr>
          <tr><td style="padding:4px 12px 4px 0">Operator</td><td>${escapeHtml(equipment.operatorName || '')}</td></tr>
          <tr><td style="padding:4px 12px 4px 0">Operator email</td><td>${escapeHtml(equipment.operatorEmail || '')}</td></tr>
          <tr><td style="padding:4px 12px 4px 0">Operator phone</td><td>${escapeHtml(equipment.operatorPhoneNumber || '')}</td></tr>
        </table>
        <p>If you cannot bring the samples, tell the operator as soon as possible.
        Only the operator can cancel a booking.</p>
        ${link ? `<p>You can also see this on your dashboard: <a href="${link}">${link}</a></p>` : ''}
        <p style="color:#777;font-size:12px">This is an automated message from the IA Lab Booking portal.</p>
      </div>`,
  };
};

// Sends the emails one by one and marks each booking notified only after its
// email went out. Runs in the background; the operator's page polls status.
const processRun = async ({ equipment, run, rows, bringByDate, job }) => {
  const failedIds = [];
  try {
    for (const original of rows) {
      const row = await Result.findByPk(original.resultId);
      if (!row || row.notifiedAt) { // cancelled by the operator, or already done
        job.skipped += 1;
        continue;
      }
      try {
        const user = await User.findOne({ where: { userId: row.userId } });
        if (!user || !user.email) throw new Error('no email address');
        await mailer.sendMail(buildEmail({ user, equipment, row, bringByDate }));
        await row.update({ notifiedAt: new Date(), bringByDate, slotDate: bringByDate });
        if (row.bookingId) {
          await Booking.update({ slotDate: bringByDate }, { where: { bookingId: row.bookingId } });
        }
        job.sent += 1;
      } catch (err) {
        failedIds.push(row.displayBookingId);
        job.failed.push(row.displayBookingId);
        console.error(`[batch] email failed for booking ${row.displayBookingId}: ${err.code || err.message}`);
      }
      const wait = delayMs();
      if (wait) await sleep(wait);
    }
    await run.update({
      sentCount: (run.sentCount || 0) + job.sent,
      failedCount: failedIds.length,
      status: failedIds.length ? 'partial' : 'completed',
      finishedAt: new Date(),
    });
  } catch (err) {
    console.error('[batch] run stopped:', err.message);
    try {
      await run.update({
        sentCount: (run.sentCount || 0) + job.sent, status: 'interrupted', finishedAt: new Date(),
      });
    } catch (e) { /* nothing more to do */ }
  } finally {
    job.state = 'done';
    job.finishedAt = new Date();
    console.log(
      `[batch] ${equipment.equipmentName}: run ${run.batchNotificationId} finished, ` +
      `sent ${job.sent}, failed ${job.failed.length}, by ${run.triggeredByName || run.triggeredByUserId}`,
    );
  }
};

// ---------------------------------------------------------------------------
// POST /api/batch/notify   { equipmentId, threshold, bringByDate }
//                     or   { equipmentId, retry: true, bringByDate? }
// ---------------------------------------------------------------------------
const notifyBatch = async (req, res) => {
  try {
    const equipment = await loadEquipment(req, res);
    if (!equipment) return;
    const { equipmentId } = equipment;

    if (isLocked(equipmentId)) {
      return res.status(409).json({ message: 'A notification run is already in progress for this equipment.' });
    }
    await settleStaleRun(equipmentId);

    const retry = req.body.retry === true;
    let run = null;
    let rows;
    let bringByDate = req.body.bringByDate;

    if (retry) {
      run = await BatchNotification.findOne({
        where: { equipmentId, status: { [Op.in]: ['partial', 'interrupted'] } },
        order: [['startedAt', 'DESC']],
      });
      if (!run) return res.status(400).json({ message: 'There is nothing to retry.' });
      rows = await Result.findAll({ where: { notifyBatchId: run.batchNotificationId, notifiedAt: null } });
      if (rows.length === 0) return res.status(400).json({ message: 'There is nothing to retry.' });
      bringByDate = bringByDate || run.bringByDate;
    }

    if (!isRealISODate(bringByDate) || bringByDate < todayIST()) {
      return res.status(400).json({ message: 'Choose a bring-by date that is today or later.' });
    }

    if (!retry) {
      const threshold = toPositiveInt(req.body.threshold);
      if (threshold === null) {
        return res.status(400).json({ message: 'Enter the number of samples as a whole number (1 or more).' });
      }
      const waiting = await waitingRows(equipmentId);
      const pick = selectForThreshold(waiting, threshold);
      if (!pick.reached) {
        return res.status(400).json({
          message: `Only ${sumSamples(waiting)} samples are waiting, which is fewer than ${threshold}.`,
        });
      }
      rows = pick.selected;
      run = await BatchNotification.create({
        equipmentId, equipmentName: equipment.equipmentName,
        triggeredByUserId: req.user.userId, triggeredByName: req.user.userName || null,
        threshold, bringByDate, selectedBookings: rows.length, selectedSamples: pick.samples,
      });
      await Result.update(
        { notifyBatchId: run.batchNotificationId },
        { where: { resultId: { [Op.in]: rows.map((r) => r.resultId) } } },
      );
    } else {
      await run.update({ status: 'running', failedCount: 0, finishedAt: null, bringByDate });
    }

    // Pause new bookings right now, before answering.
    const job = {
      batchId: run.batchNotificationId, state: 'running', total: rows.length,
      sent: 0, skipped: 0, failed: [], startedAt: new Date(), finishedAt: null,
    };
    jobs.set(equipmentId, job);

    console.log(
      `[batch] ${equipment.equipmentName}: ${req.user.userName || req.user.userId} started ` +
      `${retry ? 'a retry for' : 'notifying'} ${rows.length} booking(s)`,
    );
    setImmediate(() => processRun({ equipment, run, rows, bringByDate, job }));

    return res.status(202).json({
      message: 'Notification started.', total: rows.length, samples: sumSamples(rows),
    });
  } catch (error) {
    console.error('Batch notify error:', error);
    return res.status(500).json({ message: 'Could not start the notification.' });
  }
};

module.exports = { sampleBooking, getBatchStatus, previewNotify, notifyBatch, isLocked };
