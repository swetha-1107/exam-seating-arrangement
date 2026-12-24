const express = require('express');
const router = express.Router();
const { getAuthConfig, login, register, googleAuth, getMe } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

router.get('/config', getAuthConfig);
router.post('/login', login);
router.post('/register', register);
router.post('/google', googleAuth);
router.get('/me', protect, getMe);

module.exports = router;
