import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authAPI } from '../api/index.js';
import api from '../api/index.js';

const AuthContext = createContext(null);

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }) {
  const [user,                setUser]                = useState(null);
  const [loading,             setLoading]             = useState(true);
  const [activeProfile,       setActiveProfileState]  = useState(null);
  const [subscriptionEnabled, setSubscriptionEnabled] = useState(false);

  useEffect(() => {
    const token   = localStorage.getItem('token');
    const userStr = localStorage.getItem('user');

    if (token && userStr) {
      try { setUser(JSON.parse(userStr)); } catch {}

      // Refresh user from API to get up-to-date plan/subscription fields
      authAPI.me()
        .then(r => {
          if (r.data) {
            setUser(r.data);
            localStorage.setItem('user', JSON.stringify(r.data));
          }
          // renova o acesso pra não ter que entrar de novo quando vencer
          api.post('/api/auth/refresh').then(res => {
            if (res.data && res.data.token && localStorage.getItem('token')) localStorage.setItem('token', res.data.token);
          }).catch(() => {});
        })
        .catch(err => {
          // Só sai da conta se o servidor recusar o acesso. Sem internet ou
          // servidor fora do ar, continua logado.
          if (!err || !err.response || err.response.status !== 401) return;
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          localStorage.removeItem('profile');
          setUser(null);
          setActiveProfileState(null);
        })
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }

    const fetchSettings = () => {
      api.get('/api/settings').then(r => {
        setSubscriptionEnabled(r.data && [true, 'true'].includes(r.data.subscription_enabled));
      }).catch(() => {});
    };
    fetchSettings();
    const iv = setInterval(fetchSettings, 30000);
    return () => clearInterval(iv);
  }, []);

  const refreshUser = useCallback(async () => {
    const token = localStorage.getItem('token');
    if (!token) return null;
    const { data } = await authAPI.me();
    const account = data?.user || data;
    if (token !== localStorage.getItem('token')) return null;
    if (!account?.id) throw new Error('Conta indisponível');
    setUser(account);
    localStorage.setItem('user', JSON.stringify(account));
    return account;
  }, []);

  useEffect(() => {
    if (!user?.id) return undefined;
    const refresh = () => {
      if (!document.hidden) refreshUser().catch(() => {});
    };
    const timer = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user?.id, refreshUser]);

  const hasValidSubscription = (account = user, enabled = subscriptionEnabled) => {
    if (!enabled) return true;
    if (!account) return false;
    return Boolean(account.is_admin || (
      (account.plan && account.plan !== 'free' && Date.parse(account.plan_expires_at) > Date.now())
      || account.subscription_active === true
      || Date.parse(account.active_until) > Date.now()
    ));
  };

  const login = async (email, password) => {
    const res = await authAPI.login(email, password);
    const { token, user: u } = res.data;
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(u));
    setUser(u);
    setActiveProfileState(null);
    localStorage.removeItem('profile');
  };

  const loginWithToken = (token, u) => {
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(u));
    setUser(u);
    setActiveProfileState(null);
    localStorage.removeItem('profile');
  };

  const logout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('profile');
    setUser(null);
    setActiveProfileState(null);
  };

  const setActiveProfile = (profile) => {
    setActiveProfileState(profile);
    if (profile) localStorage.setItem('profile', JSON.stringify(profile));
    else localStorage.removeItem('profile');
  };

  return (
    <AuthContext.Provider value={{
      user, loading,
      login, loginWithToken, logout, refreshUser,
      activeProfile, setActiveProfile,
      subscriptionEnabled, hasValidSubscription,
    }}>
      {children}
    </AuthContext.Provider>
  );
}
