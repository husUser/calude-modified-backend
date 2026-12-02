// Audit trail for "send notification" runs on sample-batch equipment (CHNS).
// One row per run; retries of failed emails update the same row.
module.exports = (sequelize, DataTypes) => {
  const BatchNotification = sequelize.define('BatchNotification', {
    batchNotificationId: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    equipmentId: { type: DataTypes.UUID, allowNull: false },
    equipmentName: { type: DataTypes.STRING, allowNull: false },
    // Who pressed the button (from the verified login token)
    triggeredByUserId: { type: DataTypes.UUID, allowNull: false },
    triggeredByName: { type: DataTypes.STRING, allowNull: true },
    threshold: { type: DataTypes.INTEGER, allowNull: false },
    bringByDate: { type: DataTypes.STRING, allowNull: false },
    selectedBookings: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    selectedSamples: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    sentCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    failedCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // running | completed | partial (some emails failed) | interrupted
    status: { type: DataTypes.STRING, allowNull: false, defaultValue: 'running' },
    startedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    finishedAt: { type: DataTypes.DATE, allowNull: true },
  }, {
    timestamps: true,
    freezeTableName: true,
  });
  return BatchNotification;
};
