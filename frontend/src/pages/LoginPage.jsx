import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { GoogleOAuthProvider, GoogleLogin } from '@react-oauth/google';
import {
  LogIn,
  UserPlus,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  GraduationCap,
  UserCheck,
  Eye,
  EyeOff,
  Lock,
  Mail,
  User,
  Hash,
  Phone,
  Info,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';

const LoginPage = () => {
  const [mode, setMode] = useState('login'); // 'login' or 'register'

  // Login inputs (clean — zero demo values)
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Registration inputs
  const [regRole, setRegRole] = useState('student');
  const [name, setName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [registerNumber, setRegisterNumber] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [department, setDepartment] = useState('');
  const [year, setYear] = useState('3');
  const [section, setSection] = useState('A');
  const [phone, setPhone] = useState('');

  // Dynamic departments from DB
  const [departments, setDepartments] = useState([]);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const { login, register, loginWithGoogle, authConfig } = useAuth();
  const navigate = useNavigate();

  // If no admin exists yet in the clean database, default registration tab role to 'admin'
  useEffect(() => {
    if (authConfig.loaded && !authConfig.hasAdmin) {
      setRegRole('admin');
    } else if (authConfig.loaded && authConfig.hasAdmin && regRole === 'admin') {
      setRegRole('student');
    }
  }, [authConfig.loaded, authConfig.hasAdmin]);

  useEffect(() => {
    const loadDepts = async () => {
      try {
        const res = await api.get('/departments/public');
        if (Array.isArray(res.data)) {
          setDepartments(res.data);
          if (res.data.length > 0) {
            setDepartment((prev) => prev || res.data[0].code);
          }
        }
      } catch {
        // Ignore gracefully if backend isn't reachable yet
      }
    };
    loadDepts();
  }, []);

  const redirectByRole = (user) => {
    if (user.role === 'admin') {
      navigate('/admin/dashboard');
    } else if (user.role === 'faculty') {
      navigate('/faculty/dashboard');
    } else {
      navigate('/student/dashboard');
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!identifier.trim() || !password) {
      setError('Please enter your Email (or ID) and Password.');
      return;
    }

    try {
      setLoading(true);
      const user = await login(identifier.trim(), password);
      redirectByRole(user);
    } catch (err) {
      setError(err.message || 'Sign in failed. Please check your email and password.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!name.trim() || !regEmail.trim() || !regPassword) {
      setError('Please fill in all required fields.');
      return;
    }

    if (regPassword.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }

    if (regPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    try {
      setLoading(true);
      const payload = {
        name: name.trim(),
        email: regEmail.trim(),
        password: regPassword,
        role: regRole,
        department: regRole !== 'admin' ? (department.trim().toUpperCase() || 'GEN') : undefined,
        programme: regRole !== 'admin' ? (department.trim().toUpperCase() || 'GEN') : undefined,
        registerNumber: regRole === 'student' && registerNumber.trim() ? registerNumber.trim() : undefined,
        facultyId: regRole === 'faculty' && facultyId.trim() ? facultyId.trim() : undefined,
        year: regRole === 'student' ? year : undefined,
        section: regRole === 'student' ? section : undefined,
        phone: regRole === 'faculty' && phone.trim() ? phone.trim() : undefined,
      };

      const user = await register(payload);
      setSuccess('Account created successfully! Redirecting...');
      setTimeout(() => redirectByRole(user), 600);
    } catch (err) {
      setError(err.message || 'Registration failed. Please check your details.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSuccess = async (credentialResponse) => {
    setError('');
    setSuccess('');
    try {
      setLoading(true);
      const payload = {
        credential: credentialResponse.credential,
        role: mode === 'register' ? regRole : (!authConfig.hasAdmin ? 'admin' : 'student'),
        department: department.trim().toUpperCase() || 'GEN',
        programme: department.trim().toUpperCase() || 'GEN',
        registerNumber: regRole === 'student' && registerNumber.trim() ? registerNumber.trim() : undefined,
        facultyId: regRole === 'faculty' && facultyId.trim() ? facultyId.trim() : undefined,
        year: regRole === 'student' ? year : undefined,
        section: regRole === 'student' ? section : undefined,
        phone: regRole === 'faculty' && phone.trim() ? phone.trim() : undefined,
      };

      const user = await loginWithGoogle(payload);
      setSuccess(user.isNewUser ? 'Google account created! Redirecting...' : 'Signed in with Google! Redirecting...');
      setTimeout(() => redirectByRole(user), 500);
    } catch (err) {
      setError(err.message || 'Google Sign-In failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleError = () => {
    setError('Google Sign-In was cancelled or failed. Please try again.');
  };

  const renderGoogleSection = (buttonText) => (
    <div className="google-auth-section">
      <div className="auth-divider">
        <span>or</span>
      </div>

      {authConfig.googleAuthEnabled && authConfig.googleClientId ? (
        <div className="google-btn-container">
          <GoogleOAuthProvider clientId={authConfig.googleClientId}>
            <GoogleLogin
              onSuccess={handleGoogleSuccess}
              onError={handleGoogleError}
              text={buttonText}
              shape="rectangular"
              size="large"
              width="340"
              theme="outline"
            />
          </GoogleOAuthProvider>
        </div>
      ) : (
        <div className="google-setup-notice">
          <Info size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            Google Sign-In is ready. Add your <code>GOOGLE_CLIENT_ID</code> in Render (or <code>VITE_GOOGLE_CLIENT_ID</code> in Vercel) to activate the live Google button.
          </span>
        </div>
      )}
    </div>
  );

  return (
    <div className="login-wrapper">
      <div className="login-card" style={{ maxWidth: mode === 'register' ? '540px' : '440px' }}>
        {/* Institutional Header */}
        <div className="login-brand">
          <img
            src="/college_logo.jpg"
            alt="Easwari Engineering College Logo"
            className="login-logo-img"
          />
          <h2>Easwari Engineering College</h2>
          <div className="login-subtext" style={{ color: '#7a1c1d', fontWeight: 700 }}>
            Automated Examination Seating &amp; Invigilation System
          </div>
          <div className="login-subtext" style={{ color: '#1b365d', fontWeight: 600, marginTop: '2px' }}>
            Office of the Controller of Examinations
          </div>
        </div>

        {/* First-time Clean DB Admin Setup Banner */}
        {authConfig.loaded && !authConfig.hasAdmin && (
          <div className="auth-setup-banner">
            <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Fresh Setup Detected:</strong> No administrator account exists yet. Click <strong>Create Account</strong> (or sign in with Google) to register the first Admin account.
            </div>
          </div>
        )}

        {/* Mode Toggle: Sign In vs Create Account */}
        <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', marginBottom: '1.25rem' }}>
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
              setSuccess('');
            }}
            style={{
              flex: 1,
              padding: '0.65rem 1rem',
              fontWeight: 700,
              fontSize: '0.88rem',
              border: 'none',
              borderBottom: mode === 'login' ? '3px solid #1b365d' : '3px solid transparent',
              background: 'transparent',
              color: mode === 'login' ? '#1b365d' : '#64748b',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError('');
              setSuccess('');
            }}
            style={{
              flex: 1,
              padding: '0.65rem 1rem',
              fontWeight: 700,
              fontSize: '0.88rem',
              border: 'none',
              borderBottom: mode === 'register' ? '3px solid #7a1c1d' : '3px solid transparent',
              background: 'transparent',
              color: mode === 'register' ? '#7a1c1d' : '#64748b',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Create Account
          </button>
        </div>

        {error && (
          <div className="alert alert-error">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="alert alert-success">
            <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
            <span>{success}</span>
          </div>
        )}

        {mode === 'login' ? (
          <>
            <form onSubmit={handleLoginSubmit}>
              <div className="form-group">
                <label>Email Address / Register No / Faculty ID</label>
                <div className="input-with-icon">
                  <Mail size={16} className="input-icon-left" />
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Enter your email or ID"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete="username"
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Password</label>
                <div className="input-with-icon">
                  <Lock size={16} className="input-icon-left" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="form-control"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    className="input-icon-btn-right"
                    onClick={() => setShowPassword(!showPassword)}
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: '100%', marginTop: '0.75rem', padding: '0.75rem', fontSize: '0.92rem' }}
                disabled={loading}
              >
                <LogIn size={16} />
                <span>{loading ? 'Signing In...' : 'Sign In'}</span>
              </button>
            </form>

            {renderGoogleSection('continue_with')}

            <p style={{ textAlign: 'center', fontSize: '0.8rem', color: '#64748b', marginTop: '1.15rem', marginBottom: 0 }}>
              New here?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                  setSuccess('');
                }}
                style={{ background: 'none', border: 'none', color: '#1b365d', fontWeight: 700, cursor: 'pointer', padding: 0 }}
              >
                Create an account
              </button>
            </p>
          </>
        ) : (
          <>
            <form onSubmit={handleRegisterSubmit}>
              <div className="form-group">
                <label>Account Role *</label>
                <div className="role-pills" style={{ marginBottom: 0 }}>
                  {!authConfig.hasAdmin && (
                    <button
                      type="button"
                      className={`role-pill-btn ${regRole === 'admin' ? 'active' : ''}`}
                      onClick={() => setRegRole('admin')}
                    >
                      <ShieldCheck size={14} />
                      <span>Admin</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`role-pill-btn ${regRole === 'student' ? 'active' : ''}`}
                    onClick={() => setRegRole('student')}
                  >
                    <UserCheck size={14} />
                    <span>Student</span>
                  </button>
                  <button
                    type="button"
                    className={`role-pill-btn ${regRole === 'faculty' ? 'active' : ''}`}
                    onClick={() => setRegRole('faculty')}
                  >
                    <GraduationCap size={14} />
                    <span>Faculty</span>
                  </button>
                </div>
              </div>

              <div className="form-group">
                <label>Full Name *</label>
                <div className="input-with-icon">
                  <User size={16} className="input-icon-left" />
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Enter your full name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Email Address *</label>
                <div className="input-with-icon">
                  <Mail size={16} className="input-icon-left" />
                  <input
                    type="email"
                    className="form-control"
                    placeholder="you@example.com"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    autoComplete="email"
                    required
                  />
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Password * (min 6 chars)</label>
                  <div className="input-with-icon">
                    <Lock size={16} className="input-icon-left" />
                    <input
                      type={showRegPassword ? 'text' : 'password'}
                      className="form-control"
                      placeholder="Create password"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      autoComplete="new-password"
                      minLength={6}
                      required
                    />
                    <button
                      type="button"
                      className="input-icon-btn-right"
                      onClick={() => setShowRegPassword(!showRegPassword)}
                    >
                      {showRegPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label>Confirm Password *</label>
                  <div className="input-with-icon">
                    <Lock size={16} className="input-icon-left" />
                    <input
                      type={showRegPassword ? 'text' : 'password'}
                      className="form-control"
                      placeholder="Re-enter password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      minLength={6}
                      required
                    />
                  </div>
                </div>
              </div>

              {regRole === 'student' && (
                <>
                  <div className="form-row">
                    <div className="form-group">
                      <label>Register Number (optional)</label>
                      <div className="input-with-icon">
                        <Hash size={16} className="input-icon-left" />
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Auto-generated if blank"
                          value={registerNumber}
                          onChange={(e) => setRegisterNumber(e.target.value.toUpperCase())}
                        />
                      </div>
                    </div>

                    <div className="form-group">
                      <label>Department</label>
                      {departments.length > 0 ? (
                        <select
                          className="form-control"
                          value={department}
                          onChange={(e) => setDepartment(e.target.value)}
                        >
                          {departments.map((d) => (
                            <option key={d._id} value={d.code}>
                              {d.code} - {d.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="form-control"
                          placeholder="e.g. IT, CSE, ECE"
                          value={department}
                          onChange={(e) => setDepartment(e.target.value.toUpperCase())}
                        />
                      )}
                    </div>
                  </div>

                  <div className="form-row">
                    <div className="form-group">
                      <label>Year of Study</label>
                      <select
                        className="form-control"
                        value={year}
                        onChange={(e) => setYear(e.target.value)}
                      >
                        <option value="1">1st Year</option>
                        <option value="2">2nd Year</option>
                        <option value="3">3rd Year</option>
                        <option value="4">4th Year</option>
                      </select>
                    </div>

                    <div className="form-group">
                      <label>Section</label>
                      <select
                        className="form-control"
                        value={section}
                        onChange={(e) => setSection(e.target.value)}
                      >
                        <option value="A">Section A</option>
                        <option value="B">Section B</option>
                        <option value="C">Section C</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              {regRole === 'faculty' && (
                <>
                  <div className="form-row">
                    <div className="form-group">
                      <label>Faculty ID (optional)</label>
                      <div className="input-with-icon">
                        <Hash size={16} className="input-icon-left" />
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Auto-generated if blank"
                          value={facultyId}
                          onChange={(e) => setFacultyId(e.target.value.toUpperCase())}
                        />
                      </div>
                    </div>

                    <div className="form-group">
                      <label>Department</label>
                      {departments.length > 0 ? (
                        <select
                          className="form-control"
                          value={department}
                          onChange={(e) => setDepartment(e.target.value)}
                        >
                          {departments.map((d) => (
                            <option key={d._id} value={d.code}>
                              {d.code} - {d.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="form-control"
                          placeholder="e.g. IT, CSE, ECE"
                          value={department}
                          onChange={(e) => setDepartment(e.target.value.toUpperCase())}
                        />
                      )}
                    </div>
                  </div>

                  <div className="form-group">
                    <label>Phone Number (optional)</label>
                    <div className="input-with-icon">
                      <Phone size={16} className="input-icon-left" />
                      <input
                        type="text"
                        className="form-control"
                        placeholder="+91 98765 43210"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: '100%', marginTop: '0.75rem', padding: '0.75rem', backgroundColor: '#7a1c1d', fontSize: '0.92rem' }}
                disabled={loading}
              >
                <UserPlus size={16} />
                <span>
                  {loading
                    ? 'Creating Account...'
                    : `Create ${regRole === 'admin' ? 'Admin' : regRole === 'faculty' ? 'Faculty' : 'Student'} Account`}
                </span>
              </button>
            </form>

            {renderGoogleSection('signup_with')}
          </>
        )}
      </div>
    </div>
  );
};

export default LoginPage;
