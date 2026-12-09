// Google Drive API v3 storage layer
// Folder layout inside the user's Google Drive:
//   Diary/
//     meta.json          (month covers, subtitles, entry counts per YYYY-MM)
//     YYYY-MM.json       (array of diary entries for that month)
//     photos/            (uploaded / imported JPEG photos)

import { ensureAccessToken, forceRefreshAccessToken, hasRefreshToken, signOut } from './auth.js';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const ROOT_FOLDER_NAME = 'Diary';
const PHOTOS_FOLDER_NAME = 'photos';
const META_FILE_NAME = 'meta.json';

let rootFolderId = null;
let photosFolderId = null;
const fileIdCache = new Map(); // filename -> drive fileId
const photoUrlCache = new Map(); // drive fileId -> objectURL

export function clearDriveCache() {
  rootFolderId = null;
  photosFolderId = null;
  fileIdCache.clear();
  for (const url of photoUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  photoUrlCache.clear();
}

async function driveFetch(url, options = {}, retried = false) {
  const token = await ensureAccessToken();
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    if (!retried && hasRefreshToken()) {
      await forceRefreshAccessToken();
      return await driveFetch(url, options, true);
    }
    signOut();
    throw new Error('Google 登入已過期，請重新登入。');
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive 請求失敗 (${res.status})：${errText.slice(0, 200)}`);
  }
  return res;
}

async function findFolder(name, parentId = null) {
  const parentQuery = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
  const q = `name='${name}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentQuery}`;
  const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
  const res = await driveFetch(url);
  const data = await res.json();
  return data.files && data.files.length > 0 ? data.files[0].id : null;
}

async function createFolder(name, parentId = null) {
  const body = {
    name,
    mimeType: 'application/vnd.google-apps.folder'
  };
  if (parentId) body.parents = [parentId];

  const res = await driveFetch(`${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  return data.id;
}

async function ensureFolders() {
  if (!rootFolderId) {
    rootFolderId = await findFolder(ROOT_FOLDER_NAME);
    if (!rootFolderId) {
      rootFolderId = await createFolder(ROOT_FOLDER_NAME);
    }
  }
  if (!photosFolderId) {
    photosFolderId = await findFolder(PHOTOS_FOLDER_NAME, rootFolderId);
    if (!photosFolderId) {
      photosFolderId = await createFolder(PHOTOS_FOLDER_NAME, rootFolderId);
    }
  }
  return { rootFolderId, photosFolderId };
}

async function findFileInRoot(filename) {
  if (fileIdCache.has(filename)) {
    return fileIdCache.get(filename);
  }
  const { rootFolderId: rootId } = await ensureFolders();
  const q = `name='${filename}' and '${rootId}' in parents and trashed=false`;
  const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
  const res = await driveFetch(url);
  const data = await res.json();
  const id = data.files && data.files.length > 0 ? data.files[0].id : null;
  if (id) fileIdCache.set(filename, id);
  return id;
}

async function readJsonFile(filename, defaultValue) {
  const fileId = await findFileInRoot(filename);
  if (!fileId) return defaultValue;

  const res = await driveFetch(`${DRIVE_API}/files/${fileId}?alt=media`);
  try {
    return await res.json();
  } catch {
    return defaultValue;
  }
}

async function writeJsonFile(filename, data) {
  const { rootFolderId: rootId } = await ensureFolders();
  const existingId = await findFileInRoot(filename);
  const jsonString = JSON.stringify(data, null, 2);

  if (existingId) {
    await driveFetch(`${DRIVE_UPLOAD_API}/files/${existingId}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: jsonString
    });
    return existingId;
  }

  // Create new file with multipart upload
  const boundary = '-------CardDiaryBoundary' + Date.now();
  const metadata = {
    name: filename,
    mimeType: 'application/json',
    parents: [rootId]
  };
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonString}\r\n` +
    `--${boundary}--`;

  const res = await driveFetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: multipartBody
  });
  const created = await res.json();
  fileIdCache.set(filename, created.id);
  return created.id;
}

export const driveStore = {
  mode: 'drive',

  async init() {
    await ensureFolders();
  },

  async loadMeta() {
    const meta = await readJsonFile(META_FILE_NAME, { months: {}, counts: {} });
    if (!meta.months) meta.months = {};
    if (!meta.counts) meta.counts = {};
    return meta;
  },

  async saveMeta(meta) {
    await writeJsonFile(META_FILE_NAME, meta);
  },

  async loadMonthEntries(yearMonth) {
    const filename = `${yearMonth}.json`;
    const entries = await readJsonFile(filename, []);
    return Array.isArray(entries) ? entries : [];
  },

  async saveMonthEntries(yearMonth, entries) {
    const filename = `${yearMonth}.json`;
    const sorted = [...entries].sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    await writeJsonFile(filename, sorted);
    return sorted;
  },

  async listAllMonthKeys() {
    const { rootFolderId: rootId } = await ensureFolders();
    const q = `'${rootId}' in parents and mimeType='application/json' and trashed=false`;
    const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=200`;
    const res = await driveFetch(url);
    const data = await res.json();
    const keys = [];
    for (const file of data.files || []) {
      fileIdCache.set(file.name, file.id);
      const match = /^(\d{4}-\d{2})\.json$/.exec(file.name);
      if (match) keys.push(match[1]);
    }
    return keys.sort((a, b) => b.localeCompare(a));
  },

  async uploadPhoto(blob, filename = `photo_${Date.now()}.jpg`) {
    const { photosFolderId: photosId } = await ensureFolders();
    const metadata = {
      name: filename,
      parents: [photosId]
    };

    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', blob, filename);

    const res = await driveFetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name`, {
      method: 'POST',
      body: form
    });
    const created = await res.json();

    // Immediately cache the blob URL so the UI can display it without re-fetching
    const objectUrl = URL.createObjectURL(blob);
    photoUrlCache.set(created.id, objectUrl);

    return {
      fileId: created.id,
      name: created.name
    };
  },

  async getPhotoUrl(fileId) {
    if (!fileId) return '';
    if (photoUrlCache.has(fileId)) {
      return photoUrlCache.get(fileId);
    }
    const res = await driveFetch(`${DRIVE_API}/files/${fileId}?alt=media`);
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    photoUrlCache.set(fileId, objectUrl);
    return objectUrl;
  },

  async deletePhoto(fileId) {
    if (!fileId) return;
    if (photoUrlCache.has(fileId)) {
      URL.revokeObjectURL(photoUrlCache.get(fileId));
      photoUrlCache.delete(fileId);
    }
    try {
      await driveFetch(`${DRIVE_API}/files/${fileId}`, { method: 'DELETE' });
    } catch {
      // Ignore if already deleted
    }
  }
};
