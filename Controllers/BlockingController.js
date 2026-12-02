const { Blocking, Equipment } = require('../models');
const { ALL_SLOTS } = require('../utils/bookingSlots');

// Who may manage blocks. The caller's identity comes from the verified token.
//  - Admin / super-admin (3, 4): any block, including "all equipment".
//  - Operator (1): only blocks for equipment assigned to them.
const isAdminRole = (req) => [3, 4].includes(Number(req.user && req.user.userRole));
const isOperatorRole = (req) => Number(req.user && req.user.userRole) === 1;
const operatesEquipment = async (req, equipmentId) => {
  if (!equipmentId) return false;
  const eq = await Equipment.findByPk(equipmentId);
  return !!eq && !!req.user.userId && eq.operatorUserID === req.user.userId;
};
// day type should be  = Feb 8  three first letter with

const BlockingInputs = async (req, res) => {
  const { blockingMonth, blockingNumber, blockingMessage } = req.body;
  // optional: block one equipment only; empty = all equipment (admins only)
  const equipmentId = req.body.equipmentId ? String(req.body.equipmentId) : null;
  // optional: block only a range of time slots on that day (slotStart..slotEnd)
  const slotStart = req.body.slotStart ? String(req.body.slotStart) : null;
  const slotEnd = req.body.slotEnd ? String(req.body.slotEnd) : null;
  const isSlotBlock = !!(slotStart || slotEnd);
  const errors = [];

  // Helper function for input validation
  const validateInputs = () => {
    // Check for missing fields
    if (!blockingMessage || !blockingNumber || !blockingMonth) {
      errors.push("All fields are required.");
    }
    if (isSlotBlock) {
      const a = ALL_SLOTS.indexOf(slotStart);
      const z = ALL_SLOTS.indexOf(slotEnd);
      if (!slotStart || !slotEnd || a < 0 || z < 0) {
        errors.push("Choose a valid start and end time slot.");
      } else if (a > z) {
        errors.push("The end slot cannot be earlier than the start slot.");
      }
      if (!equipmentId) {
        errors.push("Select the equipment whose slots you want to block.");
      }
      if (typeof blockingMessage === "string" && blockingMessage.trim().length > 60) {
        errors.push("The reason can be at most 60 characters.");
      }
    }
  };

  // Run validation
  validateInputs();

  // Check if there are any errors
  if (errors.length > 0) {
    return res.status(400).json({ errors: errors });
  }

  try {
    if (equipmentId && !(await Equipment.findByPk(equipmentId))) {
      return res.status(404).json({ errors: ["Equipment not found."] });
    }
    if (!isAdminRole(req)) {
      if (!isOperatorRole(req)) {
        return res.status(403).json({ errors: ["You are not Authorized"] });
      }
      if (!equipmentId) {
        return res.status(403).json({ errors: ["Select the equipment you want to block."] });
      }
      if (!(await operatesEquipment(req, equipmentId))) {
        return res.status(403).json({ errors: ["You can only block equipment assigned to you."] });
      }
    }

    // The same date (or the same slots) cannot be blocked twice for the same equipment
    const sameDay = await Blocking.findAll({
      where: { blockingMonth, blockingNumber: String(blockingNumber), equipmentId },
    });
    const newA = isSlotBlock ? ALL_SLOTS.indexOf(slotStart) : 0;
    const newZ = isSlotBlock ? ALL_SLOTS.indexOf(slotEnd) : ALL_SLOTS.length - 1;
    const clash = sameDay.some((b) => {
      if (!b.slotStart) return true; // a whole-day block already covers it
      if (!isSlotBlock) return false; // whole-day block over slot blocks is allowed
      return newA <= ALL_SLOTS.indexOf(b.slotEnd) && newZ >= ALL_SLOTS.indexOf(b.slotStart);
    });
    if (clash) {
      return res.status(400).json({ errors: ["This date or slot is already blocked for the selected equipment."] });
    }

    // Create the blocking record
    const BlockingInputsSaving = await Blocking.create({
      blockingMessage: isSlotBlock ? String(blockingMessage).trim() : blockingMessage,
      blockingNumber,
      blockingMonth,
      equipmentId,
      slotStart,
      slotEnd,
    });

    return res.status(200).json({
      message: "Blocking created successfully.",
      data: {
        blockingMessage: BlockingInputsSaving.blockingMessage,
        blockingMonth: BlockingInputsSaving.blockingMonth,
        blockingNumber: BlockingInputsSaving.blockingNumber,
        equipmentId: BlockingInputsSaving.equipmentId,
        slotStart: BlockingInputsSaving.slotStart,
        slotEnd: BlockingInputsSaving.slotEnd,
      },
    });
  } catch (err) {
    if (err.name === "ValidationErrorItem") {
      const validationErrors = err.errors.map((e) => e.message);
      return res.status(400).json({ errors: [validationErrors] });
    }

    return res.status(500).json({ errors: [err.message] });
  }
};


const DeleteBlocking = async (req, res) => {
    const { blockingId} = req.params;
  
    // Validation checks
    if (!blockingId) {
      return res.status(400).json({ errors: ["Blocking ID  required"] });
    }
  
    try {
      // Find the blocking entry by ID
      const BlockingInfo = await Blocking.findByPk(blockingId);
  
      // Check if the blocking entry exists
      if (!BlockingInfo) {
        return res.status(404).json({ errors: ["Blocking Date not found."] });
      }
  
  
      if (!isAdminRole(req)) {
        const mine = isOperatorRole(req) && (await operatesEquipment(req, BlockingInfo.equipmentId));
        if (!mine) {
          return res.status(403).json({ errors: ["You are not Authorized"] });
        }
      }

      // Perform the deletion of the specific blocking entry
      await Blocking.destroy({
        where: {
           blockingId 
        }
      });
  
      // Respond with a success message
      return res
        .status(200)
        .json({ message: ["Blocking deleted successfully."] });
    } catch (err) {
      if (err.name === "ValidationErrorItem") {
        const validationErrors = err.errors.map((e) => e.message);
        return res.status(400).json({ errors: [validationErrors.message] });
      }
      return res.status(500).json({ errors: [err.message] });
    }
  };
  

const GetAllBlocking = async (req, res) => {
    try {
      // Retrieve all blocking records from the database
      const allBlockingRecords = await Blocking.findAll();
      // Check if no records were found
      if (allBlockingRecords.length === 0) {
        return res.status(404).json({ errors: ["No blocking records found."] });
      }
  
      // Return the retrieved records
      return res.status(200).json({
        message: "Blocking records retrieved successfully.",
        data: allBlockingRecords,
      });
    } catch (err) {
      // Handle any errors
      return res.status(500).json({ errors: [err.message] });
    }
  };
  

  
  module.exports = {BlockingInputs,DeleteBlocking,GetAllBlocking};