module.exports = (sequelize, DataTypes) => {
  const Equipment = sequelize.define('Equipment', {
    equipmentId: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    equipmentName: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    equipmentModel: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    guidelines: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    maxSamples: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    maxBookingsPerTwoWeeks: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    operatorName: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    operatorUserID: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    operatorEmail: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isEmail: true,
      },
    },
    operatorPhoneNumber: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isNumeric: true,
      },
    },
    workingStatus: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    // Which time slots are open for booking. NULL (the default, and what every
    // existing row has) means "full display": all slots are bookable. Otherwise
    // it holds 1-6 slots, stored comma-separated and exposed as an array.
    bookingSlots: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
      get() {
        const v = this.getDataValue('bookingSlots');
        return v ? v.split(',') : null;
      },
      set(val) {
        this.setDataValue(
          'bookingSlots',
          Array.isArray(val) && val.length > 0 ? val.join(',') : null,
        );
      },
    },
    // 'normal' = the usual slot table (every existing row). 'batch' = sample
    // batch equipment such as CHNS: students enter a sample count instead of
    // picking slots. maxSamples is then the per-person limit and
    // maxBookingsPerTwoWeeks the professor's sample quota per calendar month.
    bookingType: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: 'normal',
    },
    workingStatusMessage: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: "Equipment not functioning",
    },
  }, {
    timestamps: true,
    freezeTableName: true,
  });

  Equipment.associate = models => {
    Equipment.hasMany(models.Booking, { foreignKey: 'equipmentId', onDelete: 'CASCADE' });
  };

  return Equipment;
};
