import portalStorage from '../utils/portalStorage';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useToast } from './toast';
import api, { sessionRequest } from '../api/axios';

import { AuthContext } from './auth';

export function AuthProvider({ children }) {
  const toast = useToast();
  const [admin, setAdmin] = useState(null);
  const [loading, setLoading] = useState(true);
  const lastRefresh = useRef(0);
  const epoch = useRef(0);
  const lastActivity = useRef(Date.now());
  const isAuthenticated = Boolean(admin);

  const setSession = useCallback((account) => {
    epoch.current++;
    setAdmin(account);
    lastRefresh.current = Date.now();
    lastActivity.current = Date.now();
    if (account) portalStorage.setItem('portalSession', String(Date.now()));
    else portalStorage.removeItem('portalSession');
  }, []);

  useEffect(() => {
    portalStorage.removeItem('token');
    portalStorage.removeItem('admin');
    let active = true;
    const request = api.interceptors.request.use(config => {
      config.sessionEpoch = epoch.current;
      return config;
    });
    const response = api.interceptors.response.use(undefined, error => {
      if (error.response?.status === 401 && error.config?.sessionEpoch === epoch.current &&
          error.config.url !== '/auth/login') setSession(null);
      return Promise.reject(error);
    });

    const renew = async () => {
      const current = epoch.current;
      try {
        await sessionRequest(async () => {
          if (!active || epoch.current !== current) return;
          const { data } = await api.post('/auth/refresh');
          if (!active || epoch.current !== current) return;
          setAdmin(data.admin);
          lastRefresh.current = Date.now();
        });
      } catch {
        // Only a confirmed 401 ends a session during a network interruption.
      } finally {
        if (active) setLoading(false);
      }
    };
    renew();
    const recordActivity = () => { lastActivity.current = Date.now(); };
    const onFocus = () => {
      recordActivity();
      if (document.visibilityState === 'visible' && Date.now() - lastRefresh.current >= 60000) renew();
    };
    const storage = event => {
      if (event.key !== 'portalSession') return;
      epoch.current++;
      setAdmin(null);
      if (event.newValue) {
        setLoading(true);
        renew();
      } else setLoading(false);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('storage', storage);
    window.addEventListener('pointerdown', recordActivity);
    window.addEventListener('keydown', recordActivity);
    const interval = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastRefresh.current >= 2 * 3600000 ||
          (lastActivity.current > lastRefresh.current && Date.now() - lastRefresh.current >= 15 * 60000)) {
        renew();
      }
    }, 60000);
    return () => {
      active = false;
      api.interceptors.request.eject(request);
      api.interceptors.response.eject(response);
      clearInterval(interval);
      window.removeEventListener('pointerdown', recordActivity);
      window.removeEventListener('keydown', recordActivity);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('storage', storage);
    };
  }, [setSession]);

  const login = useCallback((identifier, password, role, newPassword) => sessionRequest(async () => {
    const { data } = await api.post('/auth/login', { identifier, password, role, newPassword });
    if (data.mustChangePassword) return data;
    setSession(data.admin);
    return data.admin;
  }), [setSession]);

  const changePassword = useCallback((currentPassword, newPassword) =>
    sessionRequest(() => api.put('/auth/change-password', { currentPassword, newPassword })), []);

  const logout = useCallback(() => sessionRequest(async () => {
    try {
      await api.post('/auth/logout');
    } catch (error) {
      if (error.response?.status !== 401) {
        toast.warning('Sign-out failed. Your session may still be active. Please try again.', 8000);
        return false;
      }
    }
    setSession(null);
    return true;
  }), [setSession, toast]);

  return (
    <AuthContext.Provider value={{ admin, loading, isAuthenticated, login, logout, changePassword, updateAdmin: setAdmin }}>
      {children}
    </AuthContext.Provider>
  );
}
