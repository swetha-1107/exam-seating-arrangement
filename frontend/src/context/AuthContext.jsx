import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api from '../services/api';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('token') || null);
  const [loading, setLoading] = useState(true);
  const [authConfig, setAuthConfig] = useState({
    googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim(),
    googleAuthEnabled: Boolean((import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()),
    hasAdmin: true,
    isFirstUser: false,
    loaded: false,
  });

  const refreshAuthConfig = useCallback(async () => {
    try {
      const res = await api.get('/auth/config');
      const backendClientId = (res.data?.googleClientId || '').trim();
      const envClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
      const finalClientId = backendClientId || envClientId;

      setAuthConfig({
        googleClientId: finalClientId,
        googleAuthEnabled: Boolean(finalClientId),
        hasAdmin: res.data?.hasAdmin ?? true,
        isFirstUser: res.data?.isFirstUser ?? false,
        loaded: true,
      });
    } catch (err) {
      const envClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
      setAuthConfig((prev) => ({
        ...prev,
        googleClientId: envClientId,
        googleAuthEnabled: Boolean(envClientId),
        loaded: true,
      }));
    }
  }, []);

  useEffect(() => {
    refreshAuthConfig();
  }, [refreshAuthConfig]);

  useEffect(() => {
    const fetchCurrentUser = async () => {
      if (token) {
        try {
          const res = await api.get('/auth/me');
          setUser(res.data);
        } catch (err) {
          console.error('Session expired or invalid token:', err.message);
          localStorage.removeItem('token');
          setToken(null);
          setUser(null);
        }
      }
      setLoading(false);
    };

    fetchCurrentUser();
  }, [token]);

  const applySession = (data) => {
    const { token: receivedToken, ...userData } = data;
    localStorage.setItem('token', receivedToken);
    setToken(receivedToken);
    setUser(userData);
    refreshAuthConfig();
    return userData;
  };

  const login = async (identifier, password) => {
    const res = await api.post('/auth/login', { identifier, email: identifier, password });
    return applySession(res.data);
  };

  const register = async (registrationData) => {
    const res = await api.post('/auth/register', registrationData);
    return applySession(res.data);
  };

  const loginWithGoogle = async (googlePayload) => {
    const res = await api.post('/auth/google', googlePayload);
    return applySession(res.data);
  };

  const logout = () => {
    localStorage.removeItem('token');
    setToken(null);
    setUser(null);
    refreshAuthConfig();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        authConfig,
        refreshAuthConfig,
        login,
        register,
        loginWithGoogle,
        logout,
        isAuthenticated: !!user,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
