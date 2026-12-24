const Exam = require('../models/Exam');
const ExamSlot = require('../models/ExamSlot');
const ExamPaper = require('../models/ExamPaper');
const ExamSeries = require('../models/ExamSeries');
const Subject = require('../models/Subject');
const Department = require('../models/Department');
const Student = require('../models/Student');
const SeatingPlan = require('../models/SeatingPlan');
const Invigilation = require('../models/Invigilation');
const { doIntervalsOverlap, formatDateStr } = require('../utils/conflictChecker');

/**
 * Dynamically count applicable students from Student collection based on department and year
 */
const getApplicableStudentCount = async (exam) => {
  const targetYear = exam.semester ? Math.ceil(exam.semester / 2) : null;
  const deptCodes = new Set();
  const deptIds = new Set();

  if (exam.department && exam.department !== 'ALL' && exam.department !== 'COMMON') {
    deptCodes.add(exam.department.toUpperCase());
  }

  if (exam.departments && exam.departments.length > 0) {
    for (const d of exam.departments) {
      if (d && d._id) {
        deptIds.add(d._id.toString());
        if (d.code) deptCodes.add(d.code.toUpperCase());
      } else if (d) {
        deptIds.add(d.toString());
      }
    }
  }

  if (deptIds.size > 0 && deptCodes.size === 0) {
    const found = await Department.find({ _id: { $in: Array.from(deptIds) } });
    found.forEach((f) => deptCodes.add(f.code.toUpperCase()));
  }

  let query = {};
  if (deptCodes.size > 0 || deptIds.size > 0) {
    const orCond = [];
    if (deptCodes.size > 0) orCond.push({ department: { $in: Array.from(deptCodes) } });
    if (deptIds.size > 0) orCond.push({ departmentId: { $in: Array.from(deptIds) } });
    query.$or = orCond;
  }

  if (targetYear) {
    const countWithYear = await Student.countDocuments({ ...query, year: targetYear });
    if (countWithYear > 0) return countWithYear;
  }

  const countWithoutYear = await Student.countDocuments(query);
  if (countWithoutYear > 0) return countWithoutYear;

  return exam.registeredStudentsCount || 0;
};

/**
 * Ensure a default ExamSeries exists for scheduled slots
 */
const ensureDefaultSeries = async () => {
  let series = await ExamSeries.findOne({ isActive: true }).sort({ createdAt: -1 });
  if (!series) {
    const year = new Date().getFullYear();
    series = await ExamSeries.create({
      name: 'Examination Schedule',
      code: 'EXAM',
      academicYear: `${year}-${year + 1}`,
      term: 'Odd',
      semesterScope: [1, 2, 3, 4, 5, 6, 7, 8],
    });
  }
  return series;
};

/**
 * Build ExamPaper programmes array from department code/ids
 */
const resolvePaperProgrammes = async (deptUpper, linkedDepartmentIds, semester) => {
  const semNum = Number(semester) || 5;
  let deptDocs = [];

  if (linkedDepartmentIds && linkedDepartmentIds.length > 0) {
    deptDocs = await Department.find({ _id: { $in: linkedDepartmentIds } });
  } else if (deptUpper === 'ALL' || deptUpper === 'COMMON') {
    deptDocs = await Department.find({ isActive: true });
  } else if (deptUpper) {
    deptDocs = await Department.find({ code: deptUpper });
  }

  return {
    deptDocs,
    programmes: deptDocs.map((d) => ({
      programme: d._id,
      semester: semNum,
      departmentCode: d.code,
    })),
  };
};

/**
 * Clean up an ExamSlot if no ExamPaper and no Exam still reference it
 */
const cleanupEmptySlot = async (slotId) => {
  if (!slotId) return false;
  const slot = await ExamSlot.findById(slotId);
  if (!slot) return false;

  const [paperCount, examCount] = await Promise.all([
    ExamPaper.countDocuments({ slot: slot._id }),
    Exam.countDocuments({
      $or: [
        { slotId: slot._id },
        { examDate: slot.date, startTime: slot.startTime, endTime: slot.endTime },
      ],
    }),
  ]);

  if (paperCount === 0 && examCount === 0) {
    await Promise.all([
      SeatingPlan.deleteMany({ $or: [{ slot: slot._id }, { examId: slot._id }] }),
      Invigilation.deleteMany({ $or: [{ slot: slot._id }, { examId: slot._id }] }),
      ExamSlot.findByIdAndDelete(slot._id),
    ]);
    return true;
  }

  // Update slot notes if remaining exams exist
  const remainingExams = await Exam.find({
    $or: [
      { slotId: slot._id },
      { examDate: slot.date, startTime: slot.startTime, endTime: slot.endTime },
    ],
  }).select('examCode examName');

  if (remainingExams.length > 0) {
    slot.notes = remainingExams.length === 1
      ? `${remainingExams[0].examCode} - ${remainingExams[0].examName}`
      : `${remainingExams.length} examinations scheduled`;
    await slot.save();
  }

  return false;
};

/**
 * Sync Exam -> ExamSlot & ExamPaper (for create & update)
 */
const syncExamToSlotAndPaper = async ({
  subject,
  deptUpper,
  linkedDepartments,
  semester,
  examDate,
  startTime,
  endTime,
  session,
  examCode,
  examName,
  status,
  existingSlotId,
  existingPaperId,
}) => {
  const series = await ensureDefaultSeries();

  // Find or create matching ExamSlot
  let slot = await ExamSlot.findOne({ date: examDate, startTime, endTime });
  if (!slot) {
    slot = await ExamSlot.create({
      series: series._id,
      date: examDate,
      startTime,
      endTime,
      notes: `${examCode} - ${examName}`,
      seatingStatus: 'NOT_GENERATED',
      status: status || 'Scheduled',
    });
  } else if (status) {
    slot.status = status;
    await slot.save();
  }

  // Resolve programmes for ExamPaper
  const { deptDocs, programmes } = await resolvePaperProgrammes(
    deptUpper,
    linkedDepartments,
    semester
  );

  // If no Subject exists yet, create or find one so ExamPaper can reference it
  let resolvedSubject = subject;
  if (!resolvedSubject) {
    resolvedSubject = await Subject.findOne({
      $or: [{ courseCode: examCode }, { subjectCode: examCode }],
    });
    if (!resolvedSubject) {
      resolvedSubject = await Subject.create({
        courseCode: examCode,
        subjectCode: examCode,
        courseName: examName,
        subjectName: examName,
        semester: Number(semester) || 5,
        departments: deptDocs.map((d) => d._id),
        type: deptUpper === 'ALL' || deptDocs.length > 1 ? 'common' : 'core',
        isCommonPaper: deptUpper === 'ALL' || deptDocs.length > 1,
        isActive: true,
      });
    }
  }

  // If editing and slot changed, remove old ExamPaper before creating/updating in new slot
  if (existingPaperId && existingSlotId && existingSlotId.toString() !== slot._id.toString()) {
    await ExamPaper.findByIdAndDelete(existingPaperId);
  }

  const paperType =
    resolvedSubject.type ||
    (deptUpper === 'ALL' || deptDocs.length > 1 ? 'common' : 'core');

  const paper = await ExamPaper.findOneAndUpdate(
    { slot: slot._id, course: resolvedSubject._id },
    {
      slot: slot._id,
      course: resolvedSubject._id,
      courseCode: examCode,
      courseName: examName,
      programmes,
      type: paperType,
    },
    { upsert: true, new: true }
  );

  return {
    slot,
    paper,
    subject: resolvedSubject,
    deptIds: deptDocs.map((d) => d._id),
  };
};

// @desc    Get all exams with search & filter
// @route   GET /api/exams
// @access  Private
const getExams = async (req, res) => {
  try {
    const { search, department, date, session } = req.query;
    const andConditions = [];

    if (search) {
      const searchRegex = new RegExp(search, 'i');
      andConditions.push({
        $or: [
          { examName: searchRegex },
          { examCode: searchRegex },
          { department: searchRegex },
        ],
      });
    }

    if (department && department !== 'ALL') {
      andConditions.push({
        $or: [
          { department: department.toUpperCase() },
          { department: 'ALL' },
        ],
      });
    }

    if (date) {
      andConditions.push({ examDate: formatDateStr(date) });
    }

    if (session) {
      andConditions.push({ session: session.toUpperCase() });
    }

    const query = andConditions.length > 0 ? { $and: andConditions } : {};

    const exams = await Exam.find(query)
      .populate('subjectId')
      .populate('departments', 'code name')
      .sort({ examDate: 1, startTime: 1 });

    // Enrich with dynamic counts
    const enrichedExams = await Promise.all(
      exams.map(async (exam) => {
        const seatMatch = exam.slotId
          ? { $or: [{ slot: exam.slotId }, { examId: exam.slotId }, { examId: exam._id }] }
          : { $or: [{ examId: exam._id }] };

        const [seatedCount, invigilatorCount, applicableCount] = await Promise.all([
          SeatingPlan.countDocuments(seatMatch),
          Invigilation.countDocuments(seatMatch),
          getApplicableStudentCount(exam),
        ]);

        return {
          ...exam.toObject(),
          seatedCount,
          studentCount: applicableCount > 0 ? applicableCount : (seatedCount > 0 ? seatedCount : exam.registeredStudentsCount),
          invigilatorCount,
          hasSeating: seatedCount > 0,
        };
      })
    );

    res.json(enrichedExams);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get single exam by ID
// @route   GET /api/exams/:id
// @access  Private
const getExamById = async (req, res) => {
  try {
    const exam = await Exam.findById(req.params.id)
      .populate('subjectId')
      .populate('departments', 'code name');

    if (!exam) {
      return res.status(404).json({ message: 'Exam not found' });
    }

    const seatMatch = exam.slotId
      ? { $or: [{ slot: exam.slotId }, { examId: exam.slotId }, { examId: exam._id }] }
      : { examId: exam._id };

    const [seatedCount, invigilatorCount, applicableCount] = await Promise.all([
      SeatingPlan.countDocuments(seatMatch),
      Invigilation.countDocuments(seatMatch),
      getApplicableStudentCount(exam),
    ]);

    res.json({
      ...exam.toObject(),
      seatedCount,
      studentCount: applicableCount > 0 ? applicableCount : seatedCount,
      invigilatorCount,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Create exam (and sync ExamSlot + ExamPaper)
// @route   POST /api/exams
// @access  Private (Admin)
const createExam = async (req, res) => {
  try {
    const {
      examName,
      examCode,
      subjectId,
      examDate,
      session,
      startTime,
      endTime,
      department,
      departments,
      semester,
      status = 'Scheduled',
    } = req.body;

    if (!examDate || !startTime || !endTime || !semester) {
      return res.status(400).json({
        message: 'Please provide exam date, start time, end time, and semester.',
      });
    }

    let finalName = (examName || '').trim();
    let finalCode = (examCode || '').trim().toUpperCase();
    let linkedDepartments = Array.isArray(departments) ? departments.filter(Boolean) : [];
    let subjectDoc = null;

    if (subjectId && typeof subjectId === 'string' && subjectId.trim() !== '') {
      subjectDoc = await Subject.findById(subjectId.trim()).populate('departments');
      if (subjectDoc) {
        if (!finalName) finalName = subjectDoc.courseName || subjectDoc.subjectName || '';
        if (!finalCode) finalCode = subjectDoc.courseCode || subjectDoc.subjectCode || '';
        if (linkedDepartments.length === 0 && subjectDoc.departments) {
          linkedDepartments = subjectDoc.departments.map((d) => d._id || d);
        }
      }
    }

    if (!finalName) {
      return res.status(400).json({ message: 'Examination subject title is required.' });
    }

    if (!finalCode) {
      finalCode = `EX${Date.now().toString().slice(-5)}`;
    }

    const formattedDate = formatDateStr(examDate);
    const cleanStart = startTime.trim();
    const cleanEnd = endTime.trim();

    // Validate that endTime > startTime
    const [startH, startM] = cleanStart.split(':').map(Number);
    const [endH, endM] = cleanEnd.split(':').map(Number);
    if (isNaN(startH) || isNaN(endH) || endH * 60 + (endM || 0) <= startH * 60 + (startM || 0)) {
      return res.status(400).json({ message: 'End time must be after start time.' });
    }

    const deptUpper = (department || 'ALL').trim().toUpperCase();
    const semNum = Number(semester);
    const resolvedSession = (session || (startH < 12 ? 'FN' : 'AN')).toUpperCase();

    // Timetable Conflict Check:
    // Prevent same department (or ALL) + same semester from having two overlapping exams on the same date
    const conflictDeptQuery =
      deptUpper === 'ALL'
        ? {}
        : { $or: [{ department: deptUpper }, { department: 'ALL' }] };

    const existingDeptExams = await Exam.find({
      examDate: formattedDate,
      semester: semNum,
      ...conflictDeptQuery,
    });

    for (const ex of existingDeptExams) {
      if (doIntervalsOverlap(cleanStart, cleanEnd, ex.startTime, ex.endTime)) {
        return res.status(400).json({
          message: `Timetable conflict: ${deptUpper} (Semester ${semNum}) already has '${ex.examName}' (${ex.examCode || ''}) scheduled from ${ex.startTime} to ${ex.endTime} on ${formattedDate}.`,
        });
      }
    }

    // Sync ExamSlot + ExamPaper + Subject
    const { slot, paper, subject: syncedSubject, deptIds } = await syncExamToSlotAndPaper({
      subject: subjectDoc,
      deptUpper,
      linkedDepartments,
      semester: semNum,
      examDate: formattedDate,
      startTime: cleanStart,
      endTime: cleanEnd,
      session: resolvedSession,
      examCode: finalCode,
      examName: finalName,
      status,
    });

    const exam = await Exam.create({
      examName: finalName,
      examCode: finalCode,
      subjectId: syncedSubject?._id || null,
      slotId: slot._id,
      paperId: paper._id,
      examDate: formattedDate,
      session: resolvedSession,
      startTime: cleanStart,
      endTime: cleanEnd,
      department: deptUpper,
      departments: linkedDepartments.length > 0 ? linkedDepartments : deptIds,
      semester: semNum,
      status,
    });

    const applicableCount = await getApplicableStudentCount(exam);
    exam.registeredStudentsCount = applicableCount;
    await exam.save();

    res.status(201).json(exam);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update exam (and sync ExamSlot + ExamPaper)
// @route   PUT /api/exams/:id
// @access  Private (Admin)
const updateExam = async (req, res) => {
  try {
    const {
      examName,
      examCode,
      subjectId,
      examDate,
      session,
      startTime,
      endTime,
      department,
      departments,
      semester,
      status,
      registeredStudentsCount,
    } = req.body;

    const exam = await Exam.findById(req.params.id);
    if (!exam) {
      return res.status(404).json({ message: 'Exam not found' });
    }

    const oldSlotId = exam.slotId;
    const oldPaperId = exam.paperId;

    const nextName = examName ? examName.trim() : exam.examName;
    const nextCode = examCode ? examCode.trim().toUpperCase() : exam.examCode;
    const nextDate = examDate ? formatDateStr(examDate) : exam.examDate;
    const nextStart = startTime ? startTime.trim() : exam.startTime;
    const nextEnd = endTime ? endTime.trim() : exam.endTime;
    const nextDept = department ? department.trim().toUpperCase() : exam.department;
    const nextSem = semester ? Number(semester) : exam.semester;
    const nextSession = session ? session.toUpperCase() : exam.session;
    const nextStatus = status || exam.status;
    const nextDepartments = Array.isArray(departments) ? departments.filter(Boolean) : exam.departments;

    // Validate endTime > startTime
    const [startH, startM] = nextStart.split(':').map(Number);
    const [endH, endM] = nextEnd.split(':').map(Number);
    if (isNaN(startH) || isNaN(endH) || endH * 60 + (endM || 0) <= startH * 60 + (startM || 0)) {
      return res.status(400).json({ message: 'End time must be after start time.' });
    }

    // Timetable conflict check excluding self
    const conflictDeptQuery =
      nextDept === 'ALL'
        ? {}
        : { $or: [{ department: nextDept }, { department: 'ALL' }] };

    const existingDeptExams = await Exam.find({
      _id: { $ne: exam._id },
      examDate: nextDate,
      semester: nextSem,
      ...conflictDeptQuery,
    });

    for (const ex of existingDeptExams) {
      if (doIntervalsOverlap(nextStart, nextEnd, ex.startTime, ex.endTime)) {
        return res.status(400).json({
          message: `Timetable conflict: ${nextDept} (Semester ${nextSem}) already has '${ex.examName}' (${ex.examCode || ''}) scheduled from ${ex.startTime} to ${ex.endTime} on ${nextDate}.`,
        });
      }
    }

    let subjectDoc = null;
    if (subjectId && typeof subjectId === 'string' && subjectId.trim() !== '') {
      subjectDoc = await Subject.findById(subjectId.trim());
    } else if (exam.subjectId) {
      subjectDoc = await Subject.findById(exam.subjectId);
    }

    // Sync slot & paper
    const { slot, paper, subject: syncedSubject, deptIds } = await syncExamToSlotAndPaper({
      subject: subjectDoc,
      deptUpper: nextDept,
      linkedDepartments: nextDepartments,
      semester: nextSem,
      examDate: nextDate,
      startTime: nextStart,
      endTime: nextEnd,
      session: nextSession,
      examCode: nextCode,
      examName: nextName,
      status: nextStatus,
      existingSlotId: oldSlotId,
      existingPaperId: oldPaperId,
    });

    exam.examName = nextName;
    exam.examCode = nextCode;
    exam.subjectId = syncedSubject?._id || null;
    exam.slotId = slot._id;
    exam.paperId = paper._id;
    exam.examDate = nextDate;
    exam.session = nextSession;
    exam.startTime = nextStart;
    exam.endTime = nextEnd;
    exam.department = nextDept;
    exam.departments = nextDepartments.length > 0 ? nextDepartments : deptIds;
    exam.semester = nextSem;
    exam.status = nextStatus;

    if (registeredStudentsCount !== undefined) {
      exam.registeredStudentsCount = Number(registeredStudentsCount);
    } else {
      exam.registeredStudentsCount = await getApplicableStudentCount(exam);
    }

    await exam.save();

    // Clean up old slot if exam moved to a different slot and old slot is now empty
    if (oldSlotId && oldSlotId.toString() !== slot._id.toString()) {
      await cleanupEmptySlot(oldSlotId);
    }

    res.json(exam);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete exam (and clean up linked ExamPaper, empty ExamSlot, SeatingPlan, Invigilation)
// @route   DELETE /api/exams/:id
// @access  Private (Admin)
const deleteExam = async (req, res) => {
  try {
    const exam = await Exam.findById(req.params.id);
    if (!exam) {
      return res.status(404).json({ message: 'Exam not found' });
    }

    const oldSlotId = exam.slotId;
    const oldPaperId = exam.paperId;
    const oldSubjectId = exam.subjectId;
    const oldDate = exam.examDate;
    const oldStart = exam.startTime;
    const oldEnd = exam.endTime;
    const oldCode = exam.examCode;

    // 1. Delete the Exam document itself
    await Exam.findByIdAndDelete(req.params.id);

    // 2. Delete legacy seat/duty rows tied directly to this exam._id
    await Promise.all([
      SeatingPlan.deleteMany({ examId: exam._id }),
      Invigilation.deleteMany({ examId: exam._id }),
    ]);

    // 3. Find all candidate slots tied to this exam
    const candidateSlots = await ExamSlot.find({
      $or: [
        ...(oldSlotId ? [{ _id: oldSlotId }] : []),
        { date: oldDate, startTime: oldStart, endTime: oldEnd },
      ],
    });
    const slotIds = candidateSlots.map((s) => s._id);

    // 4. Delete matching ExamPaper(s)
    const paperDeleteOr = [];
    if (oldPaperId) paperDeleteOr.push({ _id: oldPaperId });
    if (slotIds.length > 0 && oldSubjectId) {
      paperDeleteOr.push({ slot: { $in: slotIds }, course: oldSubjectId });
    }
    if (slotIds.length > 0 && oldCode) {
      paperDeleteOr.push({ slot: { $in: slotIds }, courseCode: oldCode });
    }
    if (paperDeleteOr.length > 0) {
      const papersToDelete = await ExamPaper.find({ $or: paperDeleteOr }).select('_id');
      const paperIds = papersToDelete.map((p) => p._id);
      if (paperIds.length > 0) {
        await Promise.all([
          SeatingPlan.deleteMany({ paper: { $in: paperIds } }),
          ExamPaper.deleteMany({ _id: { $in: paperIds } }),
        ]);
      }
    }

    // 5. Remove any now-empty ExamSlot(s) (along with stale seating/invigilation)
    let deletedSlotsCount = 0;
    for (const sId of slotIds) {
      const removed = await cleanupEmptySlot(sId);
      if (removed) deletedSlotsCount++;
    }

    res.json({
      message: `Exam '${exam.examName}' deleted successfully.${deletedSlotsCount > 0 ? ' Empty slot removed.' : ''}`,
      deletedSlotsCount,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete an entire ExamSlot along with its exams, papers, seating plans, and duties
// @route   DELETE /api/exams/slots/:slotId
// @access  Private (Admin)
const deleteSlot = async (req, res) => {
  try {
    const slot = await ExamSlot.findById(req.params.slotId);
    if (!slot) {
      return res.status(404).json({ message: 'Examination slot not found' });
    }

    const matchingExams = await Exam.find({
      $or: [
        { slotId: slot._id },
        { examDate: slot.date, startTime: slot.startTime, endTime: slot.endTime },
      ],
    }).select('_id');
    const examIds = matchingExams.map((e) => e._id);

    await Promise.all([
      SeatingPlan.deleteMany({ $or: [{ slot: slot._id }, { examId: slot._id }, ...(examIds.length ? [{ examId: { $in: examIds } }] : [])] }),
      Invigilation.deleteMany({ $or: [{ slot: slot._id }, { examId: slot._id }, ...(examIds.length ? [{ examId: { $in: examIds } }] : [])] }),
      ExamPaper.deleteMany({ slot: slot._id }),
      Exam.deleteMany({ _id: { $in: examIds } }),
      ExamSlot.findByIdAndDelete(slot._id),
    ]);

    res.json({
      message: `Examination slot ${slot.date} (${slot.startTime} - ${slot.endTime}) and ${examIds.length} exam(s) deleted.`,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get examinations for authenticated student based on their department & semester
// @route   GET /api/exams/my-exams
// @access  Private (Student)
const getMyExams = async (req, res) => {
  try {
    const student = await Student.findOne({
      $or: [
        { userId: req.user._id },
        { registerNumber: req.user.referenceId },
        { email: req.user.email },
      ],
    });

    if (!student) {
      return res.status(404).json({ message: 'Student profile not linked to user account' });
    }

    const depts = await Department.find({ code: student.department });
    const deptIds = depts.map((d) => d._id);

    const exams = await Exam.find({
      $or: [
        { department: student.department },
        { departments: { $in: deptIds } },
        { department: 'ALL' },
      ],
    })
      .populate('subjectId')
      .populate('departments', 'code name')
      .sort({ examDate: 1, startTime: 1 });

    const minSem = (student.year - 1) * 2 + 1;
    const maxSem = student.year * 2;
    const studentExams = exams.filter((e) => !e.semester || (e.semester >= minSem && e.semester <= maxSem));
    const finalExamsList = studentExams.length > 0 ? studentExams : exams;

    const plans = await SeatingPlan.find({
      $or: [{ studentId: student._id }, { student: student._id }],
    }).populate('hallId').populate('hall');

    const enriched = finalExamsList.map((exam) => {
      const plan = plans.find((p) => {
        const planSlot = p.slot?.toString() || p.examId?.toString();
        return (
          (exam.slotId && planSlot === exam.slotId.toString()) ||
          planSlot === exam._id.toString()
        );
      });
      return {
        _id: exam._id,
        examId: exam,
        subjectId: exam.subjectId,
        isSeated: !!plan,
        seatNumber: plan?.seatLabel || plan?.seatNumber || null,
        hall: plan?.hall || plan?.hallId || null,
        isEligible: true,
      };
    });

    res.json({
      student,
      exams: enriched,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

const parseCSV = (text) => {
  if (!text || typeof text !== 'string') return [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const parseLine = (line) => {
    const values = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (c === ',' && !inQuotes) {
        values.push(current.trim());
        current = '';
      } else {
        current += c;
      }
    }
    values.push(current.trim());
    return values;
  };

  const headers = parseLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseLine(lines[i]);
    if (vals.length === 0 || vals.every((v) => v === '')) continue;
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] !== undefined ? vals[idx] : '';
    });
    rows.push(obj);
  }
  return rows;
};

// @desc    Import Timetable via raw CSV text or JSON array
// @route   POST /api/exams/import-timetable or POST /api/exams/import-timetable-csv
// @access  Private (Admin)
const importTimetable = async (req, res) => {
  try {
    let rawList = req.body.exams;

    if (req.body.csvText) {
      const parsed = parseCSV(req.body.csvText);
      rawList = parsed.map((row) => ({
        date: row.date || row.examdate,
        startTime: row.starttime || row.start_time || row.time,
        endTime: row.endtime || row.end_time,
        courseCode: row.coursecode || row.subjectcode || row.code,
        courseName: row.coursename || row.subjectname || row.name,
        programmes: row.programmes || row.departments || row.dept || row.programme,
        paperType: row.papertype || row.type || 'core',
        semester: row.semester || row.sem || 5,
        seriesCode: row.series || row.seriescode || 'EXAM',
      }));
    }

    if (!Array.isArray(rawList) || rawList.length === 0) {
      return res.status(400).json({ message: 'Please provide valid timetable rows or CSV text' });
    }

    let addedCount = 0;
    let skippedCount = 0;
    const errors = [];

    const series = await ensureDefaultSeries();

    for (const item of rawList) {
      const date = formatDateStr((item.date || '').toString().trim());
      const startTime = (item.startTime || '').toString().trim();
      const endTime = (item.endTime || '').toString().trim();
      const courseCode = (item.courseCode || '').toString().trim().toUpperCase();
      const courseName = (item.courseName || courseCode).toString().trim();

      if (!date || !startTime || !endTime || !courseCode) {
        skippedCount++;
        continue;
      }

      try {
        // Resolve programmes
        let progCodes = [];
        if (Array.isArray(item.programmes)) {
          progCodes = item.programmes.map((p) => p.trim().toUpperCase()).filter(Boolean);
        } else if (typeof item.programmes === 'string') {
          progCodes = item.programmes.split(/[,;/]/).map((p) => p.trim().toUpperCase()).filter(Boolean);
        }
        const deptDocs = await Department.find({ code: { $in: progCodes } });

        // 1. Find or create Subject
        let subject = await Subject.findOne({
          $or: [{ courseCode }, { subjectCode: courseCode }],
        });
        const paperType = (item.paperType || 'core').toString().trim().toLowerCase();
        if (!subject) {
          subject = await Subject.create({
            courseCode,
            subjectCode: courseCode,
            courseName,
            subjectName: courseName,
            type: paperType,
            semester: Number(item.semester) || 5,
            departments: deptDocs.map((d) => d._id),
          });
        }

        // 2. Find or create ExamSlot
        let slot = await ExamSlot.findOne({ date, startTime, endTime });
        if (!slot) {
          slot = await ExamSlot.create({
            series: series._id,
            date,
            startTime,
            endTime,
            notes: `${courseCode} - ${courseName}`,
            seatingStatus: 'NOT_GENERATED',
          });
        }

        const programmes = deptDocs.map((d) => ({
          programme: d._id,
          semester: Number(item.semester) || 5,
          departmentCode: d.code,
        }));

        // 3. Find or create ExamPaper
        let paper = await ExamPaper.findOne({
          slot: slot._id,
          $or: [{ course: subject._id }, { courseCode }],
        });
        if (!paper) {
          paper = await ExamPaper.create({
            slot: slot._id,
            course: subject._id,
            courseCode: subject.courseCode,
            courseName: subject.courseName,
            programmes,
            type: paperType,
          });
        } else {
          paper.programmes = programmes;
          paper.type = paperType;
          await paper.save();
        }

        // 4. Sync Exam document
        let exam = await Exam.findOne({
          examDate: date,
          startTime,
          $or: [{ subjectId: subject._id }, { examCode: courseCode }],
        });
        const [sH] = startTime.split(':').map(Number);
        const sess = !isNaN(sH) && sH >= 12 ? 'AN' : 'FN';
        if (!exam) {
          await Exam.create({
            examName: courseName,
            examCode: courseCode,
            subjectId: subject._id,
            department: progCodes.length === 1 ? progCodes[0] : 'ALL',
            departments: deptDocs.map((d) => d._id),
            semester: Number(item.semester) || 5,
            examDate: date,
            session: sess,
            startTime,
            endTime,
            slotId: slot._id,
            paperId: paper._id,
          });
        } else {
          exam.slotId = slot._id;
          exam.paperId = paper._id;
          exam.endTime = endTime;
          exam.session = sess;
          await exam.save();
        }

        addedCount++;
      } catch (err) {
        errors.push(`${courseCode}: ${err.message}`);
        skippedCount++;
      }
    }

    res.json({
      message: `Timetable import completed: ${addedCount} scheduled/updated, ${skippedCount} skipped.`,
      addedCount,
      skippedCount,
      errors: errors.slice(0, 5),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

module.exports = {
  getExams,
  getExamById,
  createExam,
  updateExam,
  deleteExam,
  deleteSlot,
  getMyExams,
  importTimetable,
};
