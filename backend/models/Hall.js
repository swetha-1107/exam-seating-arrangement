const mongoose = require('mongoose');

const hallSchema = new mongoose.Schema(
  {
    hallCode: {
      type: String,
      required: [true, 'Hall Code is required (e.g. LH1002)'],
      unique: true,
      uppercase: true,
      trim: true,
    },
    // Backwards compatibility alias
    hallNumber: {
      type: String,
      uppercase: true,
      trim: true,
    },
    block: {
      type: String,
      required: [true, 'Block is required'],
      default: 'MAIN',
      trim: true,
      uppercase: true,
    },
    // Backwards compatibility alias
    building: {
      type: String,
      trim: true,
    },
    floor: {
      type: mongoose.Schema.Types.Mixed,
      required: [true, 'Floor is required'],
      default: 'GROUND',
    },
    benchRows: {
      type: Number,
      required: [true, 'Number of Bench Rows is required'],
      min: [1, 'Must have at least 1 bench row'],
      default: 3,
    },
    // Backwards compatibility alias
    rows: {
      type: Number,
    },
    benchColumns: {
      type: Number,
      required: [true, 'Number of Bench Columns is required'],
      min: [1, 'Must have at least 1 bench column'],
      default: 5,
    },
    // Backwards compatibility alias
    columns: {
      type: Number,
    },
    seatsPerBench: {
      type: Number,
      default: 2, // College seats TWO students per bench (L, R)
      min: [1, 'Must have at least 1 seat per bench'],
    },
    capacity: {
      type: Number,
      required: [true, 'Capacity is required'],
      min: [1, 'Capacity must be at least 1'],
    },
    usableCapacity: {
      type: Number,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    priority: {
      type: Number,
      default: 1,
    },
    // Backwards compatibility alias
    isAvailable: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

// Auto-calculate capacity and keep aliases in sync BEFORE validation
hallSchema.pre('validate', function (next) {
  if (this.hallCode && !this.hallNumber) this.hallNumber = this.hallCode;
  if (this.hallNumber && !this.hallCode) this.hallCode = this.hallNumber;
  if (this.block && !this.building) this.building = this.block;
  if (this.building && !this.block) this.block = this.building;

  if (this.benchRows && !this.rows) this.rows = this.benchRows;
  if (this.rows && !this.benchRows) this.benchRows = this.rows;
  if (this.benchColumns && !this.columns) this.columns = this.benchColumns;
  if (this.columns && !this.benchColumns) this.benchColumns = this.columns;

  const spb = this.seatsPerBench || 2;
  if (this.benchRows && this.benchColumns) {
    const computed = this.benchRows * this.benchColumns * spb;
    if (!this.capacity) {
      this.capacity = this.usableCapacity ? this.usableCapacity : computed;
    } else if (this.usableCapacity) {
      this.capacity = this.usableCapacity;
    }
  }

  if (this.isModified('isAvailable') && !this.isModified('isActive')) {
    this.isActive = this.isAvailable;
  } else if (this.isModified('isActive') && !this.isModified('isAvailable')) {
    this.isAvailable = this.isActive;
  } else if (this.isNew) {
    if (this.isActive === undefined && this.isAvailable !== undefined) {
      this.isActive = this.isAvailable;
    } else if (this.isAvailable === undefined && this.isActive !== undefined) {
      this.isAvailable = this.isActive;
    }
  }

  next();
});

module.exports = mongoose.model('Hall', hallSchema);
