const dotenv = require('dotenv');
const mongoose = require('mongoose');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/User');
const Department = require('../models/Department');
const Subject = require('../models/Subject');
const ProgrammeCourse = require('../models/ProgrammeCourse');
const ExamSeries = require('../models/ExamSeries');
const ExamSlot = require('../models/ExamSlot');
const ExamPaper = require('../models/ExamPaper');
const Exam = require('../models/Exam');
const Student = require('../models/Student');
const Hall = require('../models/Hall');
const Faculty = require('../models/Faculty');
const FacultyAvailability = require('../models/FacultyAvailability');
const SeatingPlan = require('../models/SeatingPlan');
const Invigilation = require('../models/Invigilation');

const clearDemoData = async () => {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is missing in backend/.env');
  }

  await mongoose.connect(process.env.MONGO_URI);
  console.log(`Connected to MongoDB: ${mongoose.connection.host}/${mongoose.connection.name}`);

  const models = [
    ['SeatingPlan', SeatingPlan],
    ['Invigilation', Invigilation],
    ['FacultyAvailability', FacultyAvailability],
    ['ExamPaper', ExamPaper],
    ['Exam', Exam],
    ['ExamSlot', ExamSlot],
    ['ExamSeries', ExamSeries],
    ['ProgrammeCourse', ProgrammeCourse],
    ['Subject', Subject],
    ['Student', Student],
    ['Faculty', Faculty],
    ['Hall', Hall],
    ['Department', Department],
    ['User', User],
  ];

  const summary = {};
  for (const [label, Model] of models) {
    const res = await Model.deleteMany({});
    summary[label] = res.deletedCount;
    console.log(`Cleared ${label}: removed ${res.deletedCount} document(s)`);
  }

  console.log('\nAll demo data removed successfully. The database is now completely clean.');
  await mongoose.disconnect();
  return summary;
};

if (require.main === module) {
  clearDemoData()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Failed to clear demo data:', err.message);
      process.exit(1);
    });
}

module.exports = { clearDemoData };
