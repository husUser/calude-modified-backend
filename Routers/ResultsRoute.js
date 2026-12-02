const express = require('express');
const {AllBookingFinderFromResultForOperator,AllBookingFinderFromResultForStudent,statusUpdateByOperator,StatusUpdateByStudent,UpdateVisibility,cancelBookingByOperator} = require('../Controllers/ResultsController');
const { authenticateToken } = require('../Auth/Auth');
const ResultRouter = express.Router();

ResultRouter.get('/findAllBookingForOperator/:userId', authenticateToken, AllBookingFinderFromResultForOperator);  
ResultRouter.get('/findAllBookingForStudent/:userId', AllBookingFinderFromResultForStudent);  
ResultRouter.post('/statusUpdateByOperator', statusUpdateByOperator);  
ResultRouter.get('/statusUpdateByStudent/:userId/:resultId', StatusUpdateByStudent);  
ResultRouter.post('/updateResultVisibility', UpdateVisibility);  
ResultRouter.delete('/cancelBookingByOperator/:resultId', authenticateToken, cancelBookingByOperator);



module.exports = {ResultRouter};


