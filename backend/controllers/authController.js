const User = require('../models/User');
const Student = require('../models/Student');
const Faculty = require('../models/Faculty');
const Department = require('../models/Department');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');

const generateToken = (id) => {
  return jwt.sign(
    { id },
    process.env.JWT_SECRET || 'supersecretjwtkey_exam_seating_system_2026',
    { expiresIn: '30d' }
  );
};

const getGoogleClientId = () => (process.env.GOOGLE_CLIENT_ID || '').trim();

const loadLinkedProfile = async (user) => {
  if (user.role === 'student') {
    const orConds = [{ userId: user._id }, { email: user.email }];
    if (user.referenceId) orConds.push({ registerNumber: user.referenceId });
    return Student.findOne({ $or: orConds });
  }
  if (user.role === 'faculty') {
    const orConds = [{ userId: user._id }, { email: user.email }];
    if (user.referenceId) orConds.push({ facultyId: user.referenceId });
    return Faculty.findOne({ $or: orConds });
  }
  return null;
};

const buildUserResponse = async (user, extra = {}) => {
  const profile = await loadLinkedProfile(user);
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    authProvider: user.authProvider || 'local',
    avatar: user.avatar || '',
    referenceId: user.referenceId || '',
    profile,
    token: generateToken(user._id),
    ...extra,
  };
};

const createRoleProfile = async (user, role, data = {}) => {
  const prog = (data.programme || data.department || 'GEN').toUpperCase().trim();
  const deptDoc = prog !== 'GEN' ? await Department.findOne({ code: prog }) : null;

  if (role === 'student') {
    const generatedRegNo = `STU${Date.now().toString().slice(-8)}`;
    const finalRegNo = (data.registerNumber || generatedRegNo).toUpperCase().trim();
    const existingStu = await Student.findOne({ registerNumber: finalRegNo });
    if (existingStu) {
      throw new Error(`Register number '${finalRegNo}' is already registered.`);
    }

    const studentYear = Math.min(4, Math.max(1, Number(data.year) || 1));
    const studentSemester = Number(data.semester) || studentYear * 2 - 1;

    user.referenceId = finalRegNo;
    await user.save();

    return Student.create({
      userId: user._id,
      registerNumber: finalRegNo,
      name: user.name,
      email: user.email,
      programme: prog,
      department: prog,
      programmeId: deptDoc?._id,
      departmentId: deptDoc?._id,
      year: studentYear,
      semester: studentSemester,
      section: (data.section || 'A').toUpperCase().trim(),
    });
  }

  if (role === 'faculty') {
    const generatedFacId = `FAC${Date.now().toString().slice(-6)}`;
    const finalFacId = (data.facultyId || generatedFacId).toUpperCase().trim();
    const existingFac = await Faculty.findOne({ facultyId: finalFacId });
    if (existingFac) {
      throw new Error(`Faculty ID '${finalFacId}' is already registered.`);
    }

    user.referenceId = finalFacId;
    await user.save();

    return Faculty.create({
      userId: user._id,
      facultyId: finalFacId,
      name: user.name,
      email: user.email,
      department: prog,
      phone: (data.phone || 'Not provided').trim(),
      isActive: true,
    });
  }

  return null;
};

// @desc    Public auth configuration (Google OAuth Client ID & initial setup state)
// @route   GET /api/auth/config
// @access  Public
const getAuthConfig = async (req, res) => {
  try {
    const googleClientId = getGoogleClientId();
    const [adminCount, totalUsers] = await Promise.all([
      User.countDocuments({ role: 'admin' }),
      User.countDocuments(),
    ]);

    res.json({
      googleClientId,
      googleAuthEnabled: Boolean(googleClientId),
      hasAdmin: adminCount > 0,
      isFirstUser: totalUsers === 0,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Auth user & get token
// @route   POST /api/auth/login
// @access  Public
const login = async (req, res) => {
  try {
    const { email, registerNumber, identifier, password, role, enforceRole } = req.body;
    const loginInput = (identifier || registerNumber || email || '').trim();

    if (!loginInput || !password) {
      return res.status(400).json({ message: 'Please provide Email / ID and Password.' });
    }

    // Match by email or referenceId (Register No / Faculty ID)
    const user = await User.findOne({
      $or: [
        { email: loginInput.toLowerCase() },
        { referenceId: loginInput.toUpperCase() },
      ],
    });

    if (!user) {
      return res.status(401).json({ message: 'No account found with that Email or ID.' });
    }

    if (user.authProvider === 'google' && !user.password) {
      return res.status(400).json({
        message: "This account uses Google Sign-In. Please click 'Continue with Google'.",
      });
    }

    if (enforceRole && role && user.role !== role.toLowerCase()) {
      return res.status(401).json({
        message: `Account found, but it is registered as '${user.role.toUpperCase()}', not '${role.toUpperCase()}'.`,
      });
    }

    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({ message: 'Incorrect password. Please try again.' });
    }

    res.json(await buildUserResponse(user));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Register user with Email & Password
// @route   POST /api/auth/register
// @access  Public
const register = async (req, res) => {
  let createdUserId = null;
  try {
    const {
      name,
      email,
      password,
      role = 'student',
      registerNumber,
      facultyId,
      programme,
      department,
      year,
      section,
      phone,
    } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Please provide name, email, and password.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ message: 'Please enter a valid email address.' });
    }

    if (String(password).length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    const userExists = await User.findOne({ email: cleanEmail });
    if (userExists) {
      return res.status(400).json({ message: 'An account with this email already exists. Please sign in instead.' });
    }

    const requestedRole = String(role || 'student').toLowerCase();
    const hasAdmin = (await User.countDocuments({ role: 'admin' })) > 0;

    let assignedRole = 'student';
    if (requestedRole === 'admin') {
      if (hasAdmin) {
        return res.status(403).json({
          message: 'An administrator account already exists. Public sign-up is only available for Student and Faculty accounts.',
        });
      }
      assignedRole = 'admin';
    } else if (requestedRole === 'faculty') {
      assignedRole = 'faculty';
    } else {
      assignedRole = 'student';
    }

    // Create User record
    const user = await User.create({
      name: name.trim(),
      email: cleanEmail,
      password,
      authProvider: 'local',
      role: assignedRole,
      referenceId: assignedRole === 'admin' ? 'ADMIN' : '',
    });
    createdUserId = user._id;

    // Create linked Student or Faculty profile (clean up user if profile fails validation)
    if (assignedRole === 'student' || assignedRole === 'faculty') {
      await createRoleProfile(user, assignedRole, {
        registerNumber,
        facultyId,
        programme,
        department,
        year,
        section,
        phone,
      });
    }

    res.status(201).json(await buildUserResponse(user));
  } catch (error) {
    if (createdUserId) {
      await User.findByIdAndDelete(createdUserId).catch(() => {});
    }
    const status = error.message?.includes('already registered') ? 400 : 500;
    res.status(status).json({ message: error.message });
  }
};

// @desc    Verify Google ID token and sign in / create account
// @route   POST /api/auth/google
// @access  Public
const googleAuth = async (req, res) => {
  let createdUserId = null;
  try {
    const {
      credential,
      role,
      registerNumber,
      facultyId,
      programme,
      department,
      year,
      section,
      phone,
    } = req.body;

    const googleClientId = getGoogleClientId();
    if (!googleClientId) {
      return res.status(503).json({
        message: 'Google Sign-In is not configured on the server yet. Add GOOGLE_CLIENT_ID to environment variables.',
      });
    }

    if (!credential) {
      return res.status(400).json({ message: 'Missing Google sign-in token.' });
    }

    const client = new OAuth2Client(googleClientId);
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: googleClientId,
    });

    const payload = ticket.getPayload();
    if (!payload || !payload.email) {
      return res.status(401).json({ message: 'Invalid Google account token.' });
    }

    if (!payload.email_verified) {
      return res.status(401).json({ message: 'Your Google email address is not verified.' });
    }

    const googleId = payload.sub;
    const cleanEmail = payload.email.trim().toLowerCase();
    const displayName = (payload.name || cleanEmail.split('@')[0]).trim();
    const avatar = payload.picture || '';

    // Check existing user by googleId or email
    let user = await User.findOne({ $or: [{ googleId }, { email: cleanEmail }] });

    if (user) {
      let changed = false;
      if (!user.googleId) {
        user.googleId = googleId;
        changed = true;
      }
      if (!user.avatar && avatar) {
        user.avatar = avatar;
        changed = true;
      }
      if (changed) {
        await user.save();
      }
      return res.json(await buildUserResponse(user, { isNewUser: false }));
    }

    // New user registration via Google
    const hasAdmin = (await User.countDocuments({ role: 'admin' })) > 0;
    const requestedRole = String(role || '').toLowerCase();

    let assignedRole = 'student';
    if (!hasAdmin && (requestedRole === 'admin' || !requestedRole)) {
      assignedRole = 'admin';
    } else if (requestedRole === 'faculty') {
      assignedRole = 'faculty';
    } else if (requestedRole === 'admin' && hasAdmin) {
      return res.status(403).json({
        message: 'An administrator account already exists. Please sign up as Student or Faculty.',
      });
    }

    user = await User.create({
      name: displayName,
      email: cleanEmail,
      authProvider: 'google',
      googleId,
      avatar,
      role: assignedRole,
      referenceId: assignedRole === 'admin' ? 'ADMIN' : '',
    });
    createdUserId = user._id;

    if (assignedRole === 'student' || assignedRole === 'faculty') {
      await createRoleProfile(user, assignedRole, {
        registerNumber,
        facultyId,
        programme,
        department,
        year,
        section,
        phone,
      });
    }

    res.status(201).json(await buildUserResponse(user, { isNewUser: true }));
  } catch (error) {
    if (createdUserId) {
      await User.findByIdAndDelete(createdUserId).catch(() => {});
    }
    const status = error.message?.includes('already registered') ? 400 : 401;
    res.status(status).json({ message: error.message || 'Google authentication failed.' });
  }
};

// @desc    Get current user profile
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('-password');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    const profile = await loadLinkedProfile(user);

    res.json({
      ...user.toObject(),
      profile,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

module.exports = { getAuthConfig, login, register, googleAuth, getMe };
