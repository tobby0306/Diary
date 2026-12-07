// Google Identity Services (GIS) OAuth 2.0 authentication module

import { GOOGLE_SCOPES } from './config.js';

const STORAGE_TOKEN_KEY = 'card_diary_google_session_v1';
const STORAGE_CLIENT_ID_KEY = 'card_diary_google_client_id';

let cachedClientId = '';
let tokenClient = null;
let session = loadStoredSession();

function loadStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.accessToken || !parsed.expiresAt) return null;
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
  if (cachedClientId) return cachedClientId;

  // 1. Try Vercel serverless /api/config
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data && data.googleClientId) {
        cachedClientId = data.googleClientId.trim();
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
  return cachedClientId;
}

export function setManualClientId(clientId) {
  const cleaned = (clientId || '').trim();
  cachedClientId = cleaned;
  tokenClient = null;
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
  return Boolean(session && session.accessToken && Date.now() < session.expiresAt - 60_000);
}

export function isSignedIn() {
  return isTokenValid();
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

export async function signIn({ prompt = '' } = {}) {
  const clientId = await resolveGoogleClientId();
  if (!clientId) {
    throw new Error('尚未設定 Google Client ID，請先到設定頁面填入或在 Vercel 環境變數設定 GOOGLE_CLIENT_ID。');
  }

  await waitForGis();

  return new Promise((resolve, reject) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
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

export async function ensureAccessToken() {
  if (isTokenValid()) {
    return session.accessToken;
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
