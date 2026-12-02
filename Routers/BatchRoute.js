const express = require('express');
const {
  sampleBooking, getBatchStatus, previewNotify, notifyBatch,
} = require('../Controllers/BatchBookingController');
const { authenticateToken } = require('../Auth/Auth');
const BatchRouter = express.Router();

BatchRouter.post('/sampleBooking', authenticateToken, sampleBooking);
BatchRouter.get('/status/:equipmentId', authenticateToken, getBatchStatus);
BatchRouter.get('/preview/:equipmentId', authenticateToken, previewNotify);
BatchRouter.post('/notify', authenticateToken, notifyBatch);

module.exports = { BatchRouter };
