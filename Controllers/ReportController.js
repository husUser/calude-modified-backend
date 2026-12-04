const { Op } = require('sequelize');
const { Report, Equipment } = require('../models');
const { isRealISODate } = require('../utils/reportSnapshot');

// Role 1 (operator) may only report on equipment assigned to them
// (Equipment.operatorUserID). Admins / super-admins (3, 4) see everything.
// The caller's identity comes from the verified token (req.user).
const isOperator = (req) => Number(req.user && req.user.userRole) === 1;

const operatorEquipmentNames = async (req) => {
  const rows = await Equipment.findAll({
    where: { operatorUserID: req.user.userId },
    attributes: ['equipmentName'],
  });
  return [...new Set(rows.map((r) => r.equipmentName).filter(Boolean))];
};

// GET /api/report/getEquipmentOptions
// Names for the report's equipment dropdown, read live from the Equipment
// table so newly added equipment always appears. Operators get only their own.
const getEquipmentOptions = async (req, res) => {
  try {
    let names;
    if (isOperator(req)) {
      names = await operatorEquipmentNames(req);
    } else {
      const rows = await Equipment.findAll({ attributes: ['equipmentName'] });
      names = [...new Set(rows.map((r) => r.equipmentName).filter(Boolean))];
    }
    names.sort((a, b) => a.localeCompare(b));
    return res.status(200).json({ equipmentNames: names });
  } catch (error) {
    console.error('Error fetching report equipment options:', error);
    return res
      .status(500)
      .json({ message: 'An error occurred while fetching the equipment list.' });
  }
};

// GET /api/report/getBookingReport?fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD[&equipmentName=NAME]
//
// equipmentName is optional. When it is missing or blank the report covers
// every equipment (the original "total" behaviour); otherwise only bookings
// of the equipment with exactly that name are returned.
//
// Returns every Report row whose bookedDate is within [fromDate, toDate]
// (both inclusive). Reads ONLY the Report table, never Booking, so records
// for bookings that were later deleted are still returned.
const getBookingReport = async (req, res) => {
  const { fromDate, toDate } = req.query;
  const equipmentName =
    typeof req.query.equipmentName === 'string' ? req.query.equipmentName.trim() : '';

  if (!fromDate || !toDate) {
    return res
      .status(400)
      .json({ message: 'Both fromDate and toDate are required (YYYY-MM-DD).' });
  }

  if (!isRealISODate(fromDate) || !isRealISODate(toDate)) {
    return res
      .status(400)
      .json({ message: 'fromDate and toDate must be valid dates in YYYY-MM-DD format.' });
  }

  // Same fixed-width ISO format, so plain string comparison is a correct date comparison.
  if (fromDate > toDate) {
    return res
      .status(400)
      .json({ message: 'From Date cannot be later than To Date.' });
  }

  try {
    const where = { bookedDate: { [Op.between]: [fromDate, toDate] } };

    if (isOperator(req)) {
      // Operators are limited to their own equipment. "Total" for an operator
      // means all of their equipment, never anyone else's.
      const allowed = await operatorEquipmentNames(req);
      if (equipmentName && !allowed.includes(equipmentName)) {
        return res.status(403).json({
          message: 'You can only generate reports for equipment assigned to you.',
        });
      }
      where.equipmentName = equipmentName ? equipmentName : { [Op.in]: allowed };
    } else if (equipmentName) {
      where.equipmentName = equipmentName;
    }

    const records = await Report.findAll({
      where,
      attributes: [
        'reportId',
        'bookingId',
        'displayBookingId',
        'bookedDate',
        'firstName',
        'lastName',
        'instituteId',
        'email',
        'mobileNumber',
        'professorFirstName',
        'professorLastName',
        'professorEmail',
        'equipmentName',
        'operatorName',
        'sampleCount',
        'litres',
      ],
      order: [
        ['bookedDate', 'ASC'],
        ['createdAt', 'ASC'],
      ],
    });

    if (records.length === 0) {
      return res.status(200).json({
        message: equipmentName
          ? 'No booking records found for the selected equipment and date range.'
          : 'No booking records found for the selected date range.',
        count: 0,
        records: [],
      });
    }

    return res.status(200).json({
      message: 'Report records fetched successfully.',
      count: records.length,
      records,
    });
  } catch (error) {
    console.error('Error fetching booking report:', error);
    return res
      .status(500)
      .json({ message: 'An error occurred while fetching the booking report.' });
  }
};

module.exports = { getBookingReport, getEquipmentOptions };
