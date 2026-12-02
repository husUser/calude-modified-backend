
const {Result,Equipment,User,Booking,sequelize} = require("../models");
const { Op } = require('sequelize');


// const AllBookingFinderFromResultForOperator = async (req, res) => {
//     const { userId } = req.params;

//     try {

//         // Fetch all results and include the related equipment details
//         const equipmentId = await Equipment.findAll({
//           where:{operatorUserID:userId}
//         })

//         const results = await Result.findAll({
//           where: { equipmentId ,userId,visibility:true},
//           include: [
//               {
//                   model: Equipment,
//                   as: 'Equipment',
//               },
//               {
//                   model: User,
//                   as: 'User',
//                   attributes: ['firstName', 'instituteId'], 
//               },
//           ],
//       });
      

//         // Check if there are no results
//         if (results.length === 0) {
//             return res.status(200).json({ message: ["No Booking/result history found."] });
//         }

//         // Now the results will include the equipmentName, you can directly send it
//         return res.status(200).json({ results });
//     } catch (err) {
//         // Handle validation or other errors
//         if (err.name === "ValidationErrorItem") {
//             const validationErrors = err.errors.map((e) => e.message);
//             return res.status(400).json({ errors: [validationErrors.message] });
//         }
//         return res.status(500).json({ errors: [err.message] });
//     }
// };

const AllBookingFinderFromResultForOperator = async (req, res) => {
  const { userId } = req.params;

  // The list now carries students' email and phone numbers, so it is only
  // served to the operator it belongs to (identity from the verified token,
  // not the URL) or to an admin / super-admin.
  const role = Number(req.user && req.user.userRole);
  const isAdmin = role === 3 || role === 4;
  if (!isAdmin && !(req.user && req.user.userId === userId)) {
    return res.status(403).json({ errors: ["You are not Authorized"] });
  }

  try {
      // Fetch all equipment assigned to the operator
      const equipment = await Equipment.findAll({
          where: { operatorUserID: userId }
      });

      // Extract equipmentIds from the fetched equipment
      const equipmentIds = equipment.map(e => e.equipmentId);
      // Fetch results for the operator's equipment
      const results = await Result.findAll({
          where: { 
              equipmentId: { [Op.in]: equipmentIds }, // Filter by equipmentId
              visibility: true
          },
          include: [
              {
                  model: Equipment,
                  as: 'Equipment', // Including related Equipment model
              },
              {
                  model: User,
                  as: 'User', // Including related User model
                  attributes: ['firstName', 'instituteId', 'email', 'mobileNumber'], // Only select specific fields
              },
          ],
      });
      // Check if there are no results
      if (results.length === 0) {
          return res.status(200).json({ message: ["No Booking/result history found."] });
      }

      // Return the results with all related details
      return res.status(200).json({ results });
  } catch (err) {
      // Handle errors
      if (err.name === "ValidationErrorItem") {
          const validationErrors = err.errors.map((e) => e.message);
          return res.status(400).json({ errors: [validationErrors.message] });
      }
      return res.status(500).json({ errors: [err.message] });
  }
};


const AllBookingFinderFromResultForStudent = async (req, res) => {
    const { userId } = req.params;

    try {
        // Fetch all results and include the related equipment details
        const results = await Result.findAll({
          where: { userId},
          include: [
              {
                  model: Equipment,
                  as: 'Equipment',
              },
              {
                  model: User,
                  as: 'User',
                  attributes: ['firstName', 'instituteId'], 
              },
          ],
      });
      

        // Check if there are no results
        if (results.length === 0) {
            return res.status(200).json({ message: ["No Booking/result history found."] });
        }

        // Now the results will include the equipmentName, you can directly send it
        return res.status(200).json({ results });
    } catch (err) {
        // Handle validation or other errors
        if (err.name === "ValidationErrorItem") {
            const validationErrors = err.errors.map((e) => e.message);
            return res.status(400).json({ errors: [validationErrors.message] });
        }
        return res.status(500).json({ errors: [err.message] });
    }
};


const StatusUpdateByStudent = async (req, res) => {
    const { userId, resultId } = req.params;
  
    try {
      // Find the result by both userId and resultId
      const ResultToUpdate = await Result.findOne({
        where: {
          userId: userId,
          resultId: resultId
        }
      });
  
      // Check if the result exists
      if (!ResultToUpdate) {
        return res.status(404).json({ errors: ["No status found to update."] });
      }
  
      // Update the studentConfirmation field to "Results collected"
      ResultToUpdate.studentConfirmation = "Results collected";
  
      // Save the update without changing other fields
      await ResultToUpdate.save();
  
      // Respond with a success message
      return res.status(200).json({ message: ["Status updated successfully."] });
  
    } catch (err) {
      // Handle validation errors if they occur
      if (err.name === "ValidationError") {
        const validationErrors = err.errors.map((e) => e.message);
        return res.status(400).json({ errors: validationErrors });
      }
  
      // General error handling
      return res.status(500).json({ errors: [err.message] });
    }
  };
  

const statusUpdateByOperator = async (req, res) => {
    const { resultId, operatorStatusConfirmation } = req.body;
  
    try {
      // Check if the resultId and operatorStatusConfirmation were provided in the request body
      if (!resultId || !operatorStatusConfirmation) {
        return res.status(400).json({ message: 'resultId and operatorStatusConfirmation are required.' });
      }
  
      // Update the Result table
      const updatedResult = await Result.update(
        { operatorStatusConfirmation },  // Values to update
        { where: { resultId }, returning: true, plain: true }  // Conditions to match
      );
  
      // If no rows were updated, it means resultId didn't match any entry in the table
      if (updatedResult[0] === 0) {
        return res.status(404).json({ message: 'Result not found.' });
      }
  
      // Successfully updated the record, return the updated data
      return res.status(200).json({ message: 'Result updated successfully.', updatedResult: updatedResult[1] });
    } catch (error) {
      console.error(error);
      return res.status(500).json({ message: 'An error occurred while updating the result.', error: error.message });
    }
  };

const UpdateVisibility = async(req,res)  =>{
  const { resultId } = req.body;
  try {
    // Check if the resultId and operatorStatusConfirmation were provided in the request body
    if (!resultId) {
      return res.status(400).json({ message: 'resultId is required.' });
    }

    // Update the Result table
    const updatedResult = await Result.update(
      { visibility : false },  // Values to update
      { where: { resultId }, returning: true, plain: true }  // Conditions to match
    );

    // If no rows were updated, it means resultId didn't match any entry in the table
    if (updatedResult[0] === 0) {
      return res.status(404).json({ message: 'Result not found.' });
    }

    // Successfully updated the record, return the updated data
    return res.status(200).json({ message: 'Result Visibility updated successfully.', updatedResult: updatedResult[1] });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while updating the result visibility.', error: error.message });
  }
}
  




// Delete one specific booking. Only the operator assigned to the booking's
// equipment may do this (students can no longer cancel their own bookings).
//
// The operator's identity comes from the verified login token (req.user,
// set by authenticateToken), never from the URL or body, so it cannot be
// spoofed by sending a different id.
//
// myBookings / the operator dashboard read the Result table, while
// bookingTable and the quota count read the Booking table. Result.bookingId
// is not a real FK (see models/ResultTable.js), so both rows are deleted
// explicitly, in one transaction so they either both go or neither does.
// The Report snapshot table has no link to either and is left untouched.
const cancelBookingByOperator = async (req, res) => {
  const { resultId } = req.params;
  const operatorUserId = req.user && req.user.userId;

  if (!operatorUserId) {
    return res.status(403).json({ errors: ["You are not Authorized"] });
  }

  const t = await sequelize.transaction();
  try {
    const resultToCancel = await Result.findOne({
      where: { resultId },
      transaction: t,
    });

    if (!resultToCancel) {
      await t.rollback();
      return res.status(404).json({ errors: ["Booking not found."] });
    }

    // The caller must be the operator currently assigned to this equipment.
    const assignedEquipment = await Equipment.findOne({
      where: {
        equipmentId: resultToCancel.equipmentId,
        operatorUserID: operatorUserId,
      },
      transaction: t,
    });

    if (!assignedEquipment) {
      await t.rollback();
      return res.status(403).json({
        errors: ["Only the operator assigned to this equipment can delete this booking."],
      });
    }

    const { bookingId } = resultToCancel;

    if (bookingId) {
      await Booking.destroy({
        where: { bookingId },
        transaction: t,
      });
    }

    await resultToCancel.destroy({ transaction: t });

    await t.commit();
    return res.status(200).json({ message: ["Booking deleted successfully."] });
  } catch (err) {
    await t.rollback();
    return res.status(500).json({ errors: [err.message] });
  }
};


  module.exports={StatusUpdateByStudent,statusUpdateByOperator,UpdateVisibility,AllBookingFinderFromResultForOperator,AllBookingFinderFromResultForStudent,cancelBookingByOperator}


 