const express = require('express');
const { amountBooking, markCollected } = require('../Controllers/AmountBookingController');
const { authenticateToken } = require('../Auth/Auth');
const AmountRouter = express.Router();

AmountRouter.post('/booking', authenticateToken, amountBooking);
AmountRouter.post('/collected', authenticateToken, markCollected);

module.exports = { AmountRouter };
