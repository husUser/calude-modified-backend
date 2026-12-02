const express = require("express");
const {
  getBookingReport,
  getEquipmentOptions,
} = require("../Controllers/ReportController");
const { authenticateToken } = require("../Auth/Auth");
const { checkRole } = require("../middleware/CheckRole");
const ReportRouter = express.Router();

ReportRouter.get(
  "/getBookingReport",
  authenticateToken,
  // Roles: 1 = operator, 3 = admin, 4 = super-admin. The JWT carries userRole
  // as a number; string forms are listed too because checkRole uses strict
  // equality via Array.includes.
  checkRole([1, 3, 4, '1', '3', '4']),
  getBookingReport,
);

ReportRouter.get(
  "/getEquipmentOptions",
  authenticateToken,
  checkRole([1, 3, 4, "1", "3", "4"]),
  getEquipmentOptions,
);

module.exports = { ReportRouter };
