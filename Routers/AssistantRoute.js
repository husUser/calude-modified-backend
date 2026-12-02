const express = require('express');
const { ask } = require('../Controllers/AssistantController');
const { authenticateToken } = require('../Auth/Auth');

const AssistantRouter = express.Router();

// Logged-in users only; the role used for answers comes from the verified token.
AssistantRouter.post('/ask', authenticateToken, ask);

module.exports = { AssistantRouter };
