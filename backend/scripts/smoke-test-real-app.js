const dotenv = require('dotenv');
const path = require('path');
const mongoose = require('mongoose');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const app = require('../server');
const http = require('http');
const { clearDemoData } = require('./clear-demo-data');

const request = (server, method, urlPath, body, token) => {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path: urlPath,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: raw ? JSON.parse(raw) : null });
          } catch {
            resolve({ status: res.statusCode, data: raw });
          }
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
};

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`PASS: ${msg}`);
};

const run = async () => {
  // Wait for MongoDB connection opened by server.js
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('DB connection timeout')), 15000);
    const check = () => {
      if (mongoose.connection.readyState === 1) {
        clearTimeout(timeout);
        resolve();
      } else {
        setTimeout(check, 200);
      }
    };
    check();
  });

  const server = app.listen(0);
  try {
    // 0. Ensure clean DB
    const cfg0 = await request(server, 'GET', '/api/auth/config');
    assert(cfg0.status === 200 && cfg0.data.hasAdmin === false, 'Clean DB has no admin yet');

    // 1. Register first admin
    const adminReg = await request(server, 'POST', '/api/auth/register', {
      name: 'Smoke Test Admin',
      email: 'smoketest-admin@example.com',
      password: 'Password123!',
      role: 'admin',
    });
    assert(adminReg.status === 201 && adminReg.data.role === 'admin', 'First admin registration succeeds');
    const adminToken = adminReg.data.token;

    // 2. Verify second admin signup is blocked
    const adminReg2 = await request(server, 'POST', '/api/auth/register', {
      name: 'Blocked Admin',
      email: 'blocked-admin@example.com',
      password: 'Password123!',
      role: 'admin',
    });
    assert(adminReg2.status === 403, 'Second public admin registration is blocked (403)');

    // 3. Student signup & login
    const stuReg = await request(server, 'POST', '/api/auth/register', {
      name: 'Smoke Test Student',
      email: 'smoketest-student@example.com',
      password: 'Password123!',
      role: 'student',
      department: 'IT',
      year: 3,
      section: 'A',
    });
    assert(stuReg.status === 201 && stuReg.data.role === 'student', 'Student signup succeeds');

    const badLogin = await request(server, 'POST', '/api/auth/login', {
      identifier: 'smoketest-admin@example.com',
      password: 'WrongPassword',
    });
    assert(badLogin.status === 401, 'Wrong password login rejected (401)');

    const goodLogin = await request(server, 'POST', '/api/auth/login', {
      identifier: 'smoketest-admin@example.com',
      password: 'Password123!',
    });
    assert(goodLogin.status === 200 && goodLogin.data.token, 'Valid email/password login succeeds');

    // 4. Create Department, Subject, Hall
    const dept = await request(server, 'POST', '/api/departments', { code: 'IT', name: 'Information Technology' }, adminToken);
    assert(dept.status === 201, 'Department creation succeeds');

    const subj = await request(server, 'POST', '/api/subjects', {
      subjectCode: 'CS101',
      subjectName: 'Computer Science Basics',
      semester: 5,
      departments: [dept.data._id],
    }, adminToken);
    assert(subj.status === 201, 'Subject creation succeeds (pre-validate alias fix verified)');

    const hall = await request(server, 'POST', '/api/halls', {
      hallNumber: 'H101',
      building: 'North Block',
      floor: 1,
      rows: 4,
      columns: 4,
    }, adminToken);
    assert(hall.status === 201, 'Hall creation succeeds (pre-validate alias fix verified)');

    // 5. Add Schedule 1
    const exam1 = await request(server, 'POST', '/api/exams', {
      subjectId: subj.data._id,
      examCode: 'CS101',
      examName: 'Computer Science Basics',
      department: 'IT',
      semester: 5,
      examDate: '2027-01-10',
      session: 'FN',
      startTime: '10:00',
      endTime: '13:00',
    }, adminToken);
    assert(exam1.status === 201 && exam1.data.slotId && exam1.data.paperId, 'Add Schedule 1 creates Exam + ExamSlot + ExamPaper');

    // Check Dashboard shows slot 1
    const dash1 = await request(server, 'GET', '/api/dashboard/stats', null, adminToken);
    assert(dash1.data.counts.totalExams === 1 && dash1.data.upcomingSlots.length === 1, 'Dashboard shows 1 exam and 1 slot');

    // 6. Add Schedule 2 (different date, manual subject without subjectId)
    const exam2 = await request(server, 'POST', '/api/exams', {
      examCode: 'MA201',
      examName: 'Discrete Mathematics',
      department: 'ALL',
      semester: 5,
      examDate: '2027-01-11',
      session: 'AN',
      startTime: '14:00',
      endTime: '17:00',
    }, adminToken);
    assert(exam2.status === 201 && exam2.data.slotId && exam2.data.paperId, 'Add Schedule 2 (manual subject) creates Exam + ExamSlot + ExamPaper');

    const dash2 = await request(server, 'GET', '/api/dashboard/stats', null, adminToken);
    assert(dash2.data.counts.totalExams === 2 && dash2.data.upcomingSlots.length === 2, 'Dashboard shows 2 exams and 2 slots');

    // 7. Update Schedule 2 date/time
    const upd2 = await request(server, 'PUT', `/api/exams/${exam2.data._id}`, {
      examDate: '2027-01-12',
      startTime: '10:00',
      endTime: '13:00',
      session: 'FN',
    }, adminToken);
    assert(upd2.status === 200 && upd2.data.examDate === '2027-01-12', 'Update Schedule 2 moves date/time cleanly');

    const dashUpd = await request(server, 'GET', '/api/dashboard/stats', null, adminToken);
    assert(dashUpd.data.upcomingSlots.length === 2 && dashUpd.data.upcomingSlots.some((s) => s.date === '2027-01-12'), 'Old slot cleaned up on update, new slot shown');

    // 8. Delete Schedule 1
    const del1 = await request(server, 'DELETE', `/api/exams/${exam1.data._id}`, null, adminToken);
    assert(del1.status === 200, 'Delete Schedule 1 succeeds');

    const dashAfterDel1 = await request(server, 'GET', '/api/dashboard/stats', null, adminToken);
    assert(dashAfterDel1.data.counts.totalExams === 1 && dashAfterDel1.data.upcomingSlots.length === 1, 'After deleting Schedule 1: Dashboard shows 1 exam and 1 slot');

    // 9. Delete Schedule 2 via slot delete endpoint
    const remainingSlotId = dashAfterDel1.data.upcomingSlots[0]._id;
    const delSlot = await request(server, 'DELETE', `/api/exams/slots/${remainingSlotId}`, null, adminToken);
    assert(delSlot.status === 200, 'Delete slot endpoint succeeds');

    const dashFinal = await request(server, 'GET', '/api/dashboard/stats', null, adminToken);
    assert(dashFinal.data.counts.totalExams === 0 && dashFinal.data.upcomingSlots.length === 0, 'After deleting all schedules: Dashboard shows 0 exams and 0 slots');

    // 10. Check /api/seed is removed
    const seedCheck = await request(server, 'POST', '/api/seed');
    assert(seedCheck.status === 404, 'Unprotected /api/seed endpoint is removed (404)');

    console.log('\nALL SMOKE TESTS PASSED 100%!');
  } finally {
    server.close();
    // Wipe all smoke test data so DB remains completely clean
    await clearDemoData();
  }
};

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
