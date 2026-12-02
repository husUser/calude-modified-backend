module.exports = (sequelize, DataTypes) => {
    const Blocking = sequelize.define('Blocking', {
        blockingId: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
        primaryKey: true,
      },
      blockingMonth: {
        type: DataTypes.ENUM(
            'Jan',
            'Feb',
            'Mar',
            'Apr',
            'May',
            'Jun',
            'Jul',
            'Aug',
            'Sep',
            'Oct',
            'Nov',
            'Dec'
          )
          ,
        allowNull: false,
      },
      blockingNumber: {
        type: DataTypes.ENUM(
          '1', '2', '3', '4', '5', '6', '7', '8', '9', '10',
          '11', '12', '13', '14', '15', '16', '17', '18', '19', '20',
          '21', '22', '23', '24', '25', '26', '27', '28', '29', '30','31'
        ),
        allowNull: false,
      }
      ,
      // Which equipment the block applies to. NULL (every block created before
      // this column existed) means ALL equipment.
      equipmentId: {
        type: DataTypes.UUID,
        allowNull: true,
        defaultValue: null,
      },
      // Optional slot range (inclusive) for a single-cell / slot block, for
      // example 10AM-11AM to 12PM-1PM. NULL means the whole day is blocked.
      slotStart: {
        type: DataTypes.STRING,
        allowNull: true,
        defaultValue: null,
      },
      slotEnd: {
        type: DataTypes.STRING,
        allowNull: true,
        defaultValue: null,
      },
      blockingMessage: {
        type: DataTypes.ENUM(
          'Public Holiday',
          'Equipment Not Working',
          'Professor Booking',
          'External User'

        ),
        allowNull: false,
      },
      createdAt: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
      updatedAt: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
    }, {
      timestamps: true,
    });  
    return Blocking;
  };
  

