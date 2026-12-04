// Amount-based equipment (MilliQ water).
//
// Students enter how many litres they want, pick a date from the calendar and
// one of the time slots. The rules are the same as the other equipment: only
// the active two-week period, no Saturday/Sunday, blocked dates are respected,
// one booking per slot, and the professor's quota (here in litres) is shared
// by the lab for the period. The operator marks a booking "collected" when the
// water has been taken.
//
// Normal slot-table equipment and CHNS never touch this file.
const { Op } = require('sequelize');
const {
  Equipment, Booking, Result, Report, User, Professor, Blocking,
} = require('../models');
const { getActivePeriod, isDateInActivePeriod, isWeekendDate } = require('../utils/bookingPeriod');
const { ALL_SLOTS } = require('../utils/bookingSlots');
const { buildReportRows, isRealISODate } = require('../utils/reportSnapshot');
const { toPositiveInt, withLock, todayIST } = require('../utils/batchBooking');
const { isSlotPast } = require('../utils/amountBooking');

const MESSAGES = {
  exceeds: 'The amount inserted exceeds the individual quota.',
  quota: 'Faculty quota exhausted',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const isAmount = (equipment) => !!equipment && equipment.bookingType === 'amount';

// POST /api/amount/booking   { equipmentId, litres, slotDate, timeSlot }
const amountBooking = async (req, res) => {
  const userId = req.user && req.user.userId;
  if (!userId) return res.status(403).json({ message: 'You are not Authorized' });

  const { equipmentId, slotDate, timeSlot } = req.body || {};
  if (!equipmentId) return res.status(400).json({ message: 'Equipment is required.' });

  const litres = toPositiveInt(req.body.litres);
  if (litres === null) {
    return res.status(400).json({ message: 'Please enter the amount in litres as a whole number (1 or more).' });
  }
  if (!isRealISODate(slotDate)) {
    return res.status(400).json({ message: 'Please choose a date.' });
  }
  if (!ALL_SLOTS.includes(timeSlot)) {
    return res.status(400).json({ message: 'Please choose a time slot.' });
  }
  if (isWeekendDate(slotDate)) {
    return res.status(400).json({ message: `${slotDate} is a holiday (Saturday/Sunday) and cannot be booked.` });
  }
  const period = getActivePeriod();
  if (!isDateInActivePeriod(slotDate)) {
    return res.status(400).json({
      message: `${slotDate} is outside the currently active booking period (${period.startDate} to ${period.endDate}).`,
    });
  }
  if (isSlotPast(slotDate, timeSlot)) {
    return res.status(400).json({ message: 'This time slot has already passed. Please choose a later one.' });
  }

  try {
    const equipment = await Equipment.findByPk(equipmentId);
    if (!equipment) return res.status(404).json({ message: 'Equipment not found.' });
    if (!isAmount(equipment)) {
      return res.status(400).json({ message: 'This equipment is booked from its booking table.' });
    }
    if (!equipment.workingStatus) {
      return res.status(400).json({ message: equipment.workingStatusMessage || 'Equipment not functioning' });
    }

    // Dates blocked for this equipment (or for all equipment) cannot be booked.
    const blocks = (await Blocking.findAll()).filter(
      (bl) => !bl.equipmentId || bl.equipmentId === equipment.equipmentId,
    );
    const [, mm, dd] = slotDate.split('-');
    const slotIdx = ALL_SLOTS.indexOf(timeSlot);
    const hit = blocks.find(
      (bl) =>
        bl.blockingMonth === MONTHS[Number(mm) - 1] &&
        Number(bl.blockingNumber) === Number(dd) &&
        (!bl.slotStart ||
          (slotIdx >= ALL_SLOTS.indexOf(bl.slotStart) && slotIdx <= ALL_SLOTS.indexOf(bl.slotEnd))),
    );
    if (hit) {
      return res.status(400).json({ message: `${slotDate} is blocked for this equipment (${hit.blockingMessage}).` });
    }

    const openSlots = equipment.bookingSlots;
    if (openSlots && !openSlots.includes(timeSlot)) {
      return res.status(400).json({ message: `${timeSlot} is not open for booking on this equipment.` });
    }

    const user = await User.findOne({ where: { userId } });
    if (!user) return res.status(404).json({ message: 'User not found.' });
    if (!user.guideId) {
      return res.status(400).json({ message: 'Your guide (professor) is not set on your profile.' });
    }
    const guide = await Professor.findByPk(user.guideId);
    if (!guide) {
      return res.status(400).json({
        message: 'Your guide (professor) on your profile could not be found. Please ask the admin to correct your profile.',
      });
    }

    const perBooking = toPositiveInt(equipment.maxSamples);
    const facultyQuota = toPositiveInt(equipment.maxBookingsPerTwoWeeks);
    if (!perBooking || !facultyQuota) {
      return res.status(400).json({ message: 'The litre limits for this equipment are not set. Please contact the operator.' });
    }
    if (litres > perBooking) {
      return res.status(400).json({ message: `${MESSAGES.exceeds} (maximum ${perBooking} litres per booking)` });
    }

    // Slot check, quota check and insert run one after another per equipment,
    // so two people cannot take the same slot or overshoot the lab's quota.
    const outcome = await withLock(`amount:${equipmentId}`, async () => {
      const taken = await Booking.findOne({ where: { equipmentId, slotDate, slotTime: timeSlot } });
      if (taken) {
        return { status: 400, body: { message: `Slot already booked for ${slotDate} at ${timeSlot}.` } };
      }

      // Same rule as the other equipment: the professor's quota counts the
      // bookings whose date falls in the active two-week period.
      const used = (await Result.sum('litres', {
        where: {
          equipmentId,
          guideId: user.guideId,
          slotDate: { [Op.between]: [period.startDate, period.endDate] },
        },
      })) || 0;
      if (used + litres > facultyQuota) {
        return {
          status: 400,
          body: { message: `${MESSAGES.quota} (${Math.max(facultyQuota - used, 0)} litres left in this booking period)` },
        };
      }

      const today = todayIST();
      const displayBookingId = String(Math.floor(100000 + Math.random() * 900000));
      const t = await Booking.sequelize.transaction();
      try {
        const booking = await Booking.create({
          userId, equipmentId, guideId: user.guideId, displayBookingId,
          bookedDate: today, slotTime: timeSlot, slotDate, bookingStatus: 'Booked',
        }, { transaction: t });

        await Result.create({
          bookingId: booking.bookingId, userId, equipmentId, guideId: user.guideId,
          displayBookingId, bookedDate: today, slotTime: timeSlot, slotDate, litres,
        }, { transaction: t });

        await Report.bulkCreate(
          buildReportRows({
            createdBookings: [{ bookingId: booking.bookingId, displayBookingId, bookedDate: today, litres }],
            user, professor: guide, equipment,
          }),
          { transaction: t },
        );
        await t.commit();
      } catch (err) {
        await t.rollback();
        throw err;
      }
      return {
        status: 201,
        body: { message: 'Booking successful.', displayBookingId, litres, slotDate, slotTime: timeSlot },
      };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    console.error('[amount] booking error:', error);
    return res.status(500).json({ message: 'An error occurred while processing the booking.' });
  }
};

// POST /api/amount/collected   { resultId }
// The operator of the equipment (or an admin) marks the water as collected.
const markCollected = async (req, res) => {
  const { resultId } = req.body || {};
  if (!resultId) return res.status(400).json({ message: 'resultId is required.' });
  try {
    const result = await Result.findByPk(resultId);
    if (!result) return res.status(404).json({ message: 'Booking not found.' });
    const equipment = await Equipment.findByPk(result.equipmentId);

    const role = Number(req.user && req.user.userRole);
    const allowed =
      role === 3 || role === 4 ||
      (role === 1 && !!equipment && equipment.operatorUserID === req.user.userId);
    if (!allowed) return res.status(403).json({ message: 'Only the operator of this equipment can do this.' });
    if (!isAmount(equipment) || result.litres == null) {
      return res.status(400).json({ message: 'This booking is not an amount-based booking.' });
    }

    if (!result.collectedAt) {
      await result.update({ collectedAt: new Date(), operatorStatusConfirmation: 'completed' });
    }
    return res.status(200).json({ message: 'Marked as collected.', collectedAt: result.collectedAt });
  } catch (error) {
    console.error('[amount] collected error:', error);
    return res.status(500).json({ message: 'Could not mark the booking as collected.' });
  }
};

module.exports = { amountBooking, markCollected };
