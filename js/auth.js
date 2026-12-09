// Google Identity Services (GIS) OAuth 2.0 authentication module
// Supports silent background refresh via Vercel /api/auth-exchange & /api/auth-refresh
// when GOOGLE_CLIENT_SECRET is configured, with automatic fallback to token flow.

import { GOOGLE_SCOPES } from './config.js';

const STORAGE_TOKEN_KEY = 'card_diary_google_session_v1';
const STORAGE_CLIENT_ID_KEY = 'card_diary_google_client_id';

let cachedClientId = '';
let hasRefreshSupport = false;
let configLoaded = false;
let refreshPromise = null;
let session = loadStoredSession();

function loadStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (!parsed.accessToken && !parsed.refreshToken)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveSession(nextSession) {
  session = nextSession;
  if (nextSession) {
    localStorage.setItem(STORAGE_TOKEN_KEY, JSON.stringify(nextSession));
  } else {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
  }
}

export async function resolveGoogleClientId() {
  if (configLoaded && cachedClientId) return cachedClientId;

  // 1. Try Vercel serverless /api/config
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data && data.googleClientId) {
        cachedClientId = data.googleClientId.trim();
        hasRefreshSupport = Boolean(data.hasRefreshSupport);
        configLoaded = true;
        return cachedClientId;
      }
    }
  } catch {
    // Running on static local server without /api/config; fallback to localStorage
  }

  // 2. Fallback to user-configured Client ID in localStorage
  const stored = (localStorage.getItem(STORAGE_CLIENT_ID_KEY) || '').trim();
  if (stored) {
    cachedClientId = stored;
  }
  configLoaded = true;
  return cachedClientId;
}

export function setManualClientId(clientId) {
  const cleaned = (clientId || '').trim();
  cachedClientId = cleaned;
  if (cleaned) {
    localStorage.setItem(STORAGE_CLIENT_ID_KEY, cleaned);
  } else {
    localStorage.removeItem(STORAGE_CLIENT_ID_KEY);
  }
}

export function getManualClientId() {
  return (localStorage.getItem(STORAGE_CLIENT_ID_KEY) || '').trim();
}

export function getSession() {
  return session;
}

export function isTokenValid() {
  return Boolean(session && session.accessToken && Date.now() < (session.expiresAt || 0) - 60_000);
}

export function hasRefreshToken() {
  return Boolean(session && session.refreshToken);
}

export function isSignedIn() {
  return isTokenValid() || hasRefreshToken();
}

export function getAccessToken() {
  return isTokenValid() ? session.accessToken : null;
}

function waitForGis(timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) {
      resolve();
      return;
    }
    const start = Date.now();
    const timer = setInterval(() => {
      if (window.google && window.google.accounts && window.google.accounts.oauth2) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('無法載入 Google 登入元件，請檢查網路連線後重試。'));
      }
    }, 150);
  });
}

async function fetchUserProfile(accessToken) {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      name: data.name || data.email || 'Google 使用者',
      email: data.email || '',
      picture: data.picture || ''
    };
  } catch {
    return null;
  }
}

async function refreshAccessTokenSilently() {
  if (!session || !session.refreshToken) {
    throw new Error('Google 登入已過期，請重新登入。');
  }
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth-refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken })
      });

      if (res.status === 401) {
        saveSession(null);
        throw new Error('Google 登入憑證已過期，請重新點右上角登入。');
      }
      if (!res.ok) {
        throw new Error('自動續期暫時失敗，請稍後再試或重新登入。');
      }

      const data = await res.json();
      const expiresInSec = Number(data.expires_in) || 3599;
      const next = {
        ...session,
        accessToken: data.access_token,
        expiresAt: Date.now() + expiresInSec * 1000
      };
      saveSession(next);
      return next.accessToken;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function forceRefreshAccessToken() {
  if (!hasRefreshToken()) {
    saveSession(null);
    throw new Error('Google 登入已過期，請重新登入。');
  }
  return await refreshAccessTokenSilently();
}

async function signInWithCodeFlow(clientId) {
  return new Promise((resolve, reject) => {
    const codeClient = window.google.accounts.oauth2.initCodeClient({
      client_id: clientId,
      scope: GOOGLE_SCOPES,
      ux_mode: 'popup',
      access_type: 'offline',
      prompt: 'consent',
      callback: async (response) => {
        if (response.error || !response.code) {
          reject(new Error(`Google 登入失敗：${response.error_description || response.error || '未取得授權碼'}`));
          return;
        }
        try {
          const exRes = await fetch('/api/auth-exchange', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: response.code })
          });
          const data = await exRes.json().catch(() => ({}));
          if (!exRes.ok || !data.access_token) {
            reject(new Error(`授權交換失敗：${data.detail || data.error || exRes.status}`));
            return;
          }

          const expiresInSec = Number(data.expires_in) || 3599;
          const user = await fetchUserProfile(data.access_token);
          const next = {
            accessToken: data.access_token,
            refreshToken: data.refresh_token || (session && session.refreshToken) || null,
            expiresAt: Date.now() + expiresInSec * 1000,
            user: user || (session && session.user) || { name: 'Google 使用者', email: '', picture: '' }
          };
          saveSession(next);
          resolve(next);
        } catch (err) {
          reject(new Error(err && err.message ? err.message : '無法完成 Google 登入授權。'));
        }
      },
      error_callback: (err) => {
        reject(new Error(err && err.message ? err.message : '登入視窗已取消或被瀏覽器阻擋。'));
      }
    });

    codeClient.requestCode();
  });
}

async function signInWithTokenFlow(clientId, prompt = '') {
  return new Promise((resolve, reject) => {
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_SCOPES,
      callback: async (tokenResponse) => {
        if (tokenResponse.error) {
          reject(new Error(`Google 登入失敗：${tokenResponse.error_description || tokenResponse.error}`));
          return;
        }
        const expiresInSec = Number(tokenResponse.expires_in) || 3599;
        const user = await fetchUserProfile(tokenResponse.access_token);
        const next = {
          accessToken: tokenResponse.access_token,
          refreshToken: null,
          expiresAt: Date.now() + expiresInSec * 1000,
          user: user || (session && session.user) || { name: 'Google 使用者', email: '', picture: '' }
        };
        saveSession(next);
        resolve(next);
      },
      error_callback: (err) => {
        reject(new Error(err && err.message ? err.message : '登入視窗已取消或被瀏覽器阻擋。'));
      }
    });

    tokenClient.requestAccessToken({ prompt });
  });
}

export async function signIn({ prompt = '' } = {}) {
  if (!hasRefreshSupport) {
    configLoaded = false;
  }
  const clientId = await resolveGoogleClientId();
  if (!clientId) {
    throw new Error('尚未設定 Google Client ID，請先到設定頁面填入或在 Vercel 環境變數設定 GOOGLE_CLIENT_ID。');
  }

  await waitForGis();

  if (hasRefreshSupport) {
    return await signInWithCodeFlow(clientId);
  }
  return await signInWithTokenFlow(clientId, prompt);
}

export async function ensureAccessToken() {
  if (isTokenValid()) {
    return session.accessToken;
  }
  if (hasRefreshToken()) {
    return await refreshAccessTokenSilently();
  }
  const next = await signIn({ prompt: '' });
  return next.accessToken;
}

export function signOut() {
  if (session && session.accessToken && window.google && window.google.accounts && window.google.accounts.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(session.accessToken, () => {});
    } catch {
      // Ignore revoke errors
    }
  }
  saveSession(null);
}
