const express = require('express');
const {BlockingInputs,DeleteBlocking,GetAllBlocking} = require('../Controllers/BlockingController');
const { authenticateToken } = require('../Auth/Auth');
const BlockingRouter = express.Router();

BlockingRouter.post('/createBlocking', authenticateToken, BlockingInputs);
BlockingRouter.delete('/deleteBlocking/:blockingId', authenticateToken, DeleteBlocking );
BlockingRouter.get('/getAllBlocking',GetAllBlocking );


module.exports = {BlockingRouter};


