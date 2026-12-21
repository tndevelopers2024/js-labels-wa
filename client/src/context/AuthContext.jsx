import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import api from '../api/axios';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [permissions, setPermissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState('');

  const checkAuth = useCallback(async () => {
    try {
      const res = await api.get('/auth/me');
      setUser(res.data.user);
      setRole(res.data.role);
      setPermissions(res.data.permissions || {});
      setConnectionError('');
    } catch (err) {
      const status = err.response?.status;
      // Only a real "not signed in" answer signs the user out. A rate limit,
      // server error or dropped connection keeps the session and offers a retry.
      if (status === 401 || status === 403 || status === 404) {
        setUser(null);
        setRole(null);
        setPermissions({});
        setConnectionError('');
      } else {
        setConnectionError(err.response?.data?.message || 'Could not reach the server. Check your connection and try again.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const login = useCallback(async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    setUser(res.data.user);
    setRole(res.data.user.role);
    setPermissions(res.data.permissions || {});
    return res.data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      setUser(null);
      setRole(null);
      setPermissions({});
    }
  }, []);

  const authValue = useMemo(() => ({
    user,
    role,
    permissions,
    loading,
    connectionError,
    login,
    logout,
    checkAuth
  }), [user, role, permissions, loading, connectionError, login, logout, checkAuth]);

  return (
    <AuthContext.Provider value={authValue}>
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
