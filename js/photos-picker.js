// Google Photos Picker API client
// Flow: createSession -> user opens pickerUri -> pollSession until mediaItemsSet -> listMediaItems -> download via /api/photo-proxy

import { ensureAccessToken } from './auth.js';
import { formatDateKey } from './config.js';

const PICKER_API = 'https://photospicker.googleapis.com/v1';

export async function createPickerSession() {
  const token = await ensureAccessToken();
  const res = await fetch(`${PICKER_API}/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({})
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`無法建立 Google 相簿挑選階段 (${res.status})：${text.slice(0, 200)}`);
  }
  return await res.json();
}

export async function getPickerSession(sessionId) {
  const token = await ensureAccessToken();
  const res = await fetch(`${PICKER_API}/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`無法查詢相簿挑選狀態 (${res.status})：${text.slice(0, 200)}`);
  }
  return await res.json();
}

export async function listPickedMediaItems(sessionId) {
  const token = await ensureAccessToken();
  const items = [];
  let pageToken = '';

  do {
    const url = new URL(`${PICKER_API}/mediaItems`);
    url.searchParams.set('sessionId', sessionId);
    url.searchParams.set('pageSize', '50');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`無法讀取已選照片清單 (${res.status})：${text.slice(0, 200)}`);
    }
    const data = await res.json();
    if (Array.isArray(data.mediaItems)) {
      items.push(...data.mediaItems);
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);

  return items;
}

export async function deletePickerSession(sessionId) {
  try {
    const token = await ensureAccessToken();
    await fetch(`${PICKER_API}/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
  } catch {
    // Best-effort cleanup
  }
}

export async function downloadPickedPhotoBlob(baseUrl, sizeParam = '=w1600-h1600') {
  const token = await ensureAccessToken();
  const res = await fetch('/api/photo-proxy', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ baseUrl, sizeParam })
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      `透過代理下載 Google 相簿照片失敗 (${res.status})。請確認已部署到 Vercel 環境。${text.slice(0, 140)}`
    );
  }
  return await res.blob();
}

export function extractPickedItemDate(item) {
  const raw = item && item.createTime;
  if (!raw) return null;
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return null;
  return formatDateKey(dt);
}

// Compress a local/downloaded image Blob to a clean JPEG (max 1600px) to save Drive storage & speed up loading
export async function compressImageBlob(blob, maxDimension = 1600, quality = 0.85) {
  try {
    const bitmap = await createImageBitmap(blob);
    let { width, height } = bitmap;
    if (width > maxDimension || height > maxDimension) {
      const ratio = Math.min(maxDimension / width, maxDimension / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const compressed = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b || blob), 'image/jpeg', quality)
    );
    return compressed;
  } catch {
    return blob;
  }
}
