'use strict';

const fs = require('fs');
const path = require('path');
const Sequelize = require('sequelize');
const process = require('process');
const basename = path.basename(__filename);
const env = process.env.NODE_ENV || 'development';
const config = require(__dirname + '/../config/config.js')[env];
const db = {};

let sequelize;
if (config.use_env_variable) {
  sequelize = new Sequelize(process.env[config.use_env_variable], config);
} else {
  sequelize = new Sequelize(config.database, config.username, config.password, config);
}

fs
  .readdirSync(__dirname)
  .filter(file => {
    return (
      file.indexOf('.') !== 0 &&
      file !== basename &&
      file.slice(-3) === '.js' &&
      file.indexOf('.test.js') === -1
    );
  })
  .forEach(file => {
    const model = require(path.join(__dirname, file))(sequelize, Sequelize.DataTypes);
    db[model.name] = model;
  });

Object.keys(db).forEach(modelName => {
  if (db[modelName].associate) {
    db[modelName].associate(db);
  }
});

db.sequelize = sequelize;
db.Sequelize = Sequelize;

// Sequential sync function
db.syncTablesInOrder = async () => {
  try {
    await db.User.sync({ alter: true });
    await db.Equipment.sync({ alter: true });
    await db.Professor.sync({ alter: true });
    await db.Booking.sync({ alter: true });
    await db.Result.sync({ alter: true });
    await db.BatchNotification.sync({ alter: true });
    await db.Blocking.sync({ alter: true });
    await db.Clearance.sync({ alter: true });
    await db.Notifications.sync({ alter: true });
    await db.Report.sync({ alter: true });
    console.log('Tables created in order successfully');
  } catch (error) {
    console.error('Error syncing tables:', error);
  }
};
module.exports = db;
