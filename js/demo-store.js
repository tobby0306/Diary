// LocalStorage-backed demo store so users can experience Card Diary immediately
// before configuring Google Cloud OAuth or while previewing offline.

import { formatDateKey, getYearMonthKey } from './config.js';

const DEMO_META_KEY = 'card_diary_demo_meta_v1';
const DEMO_ENTRIES_PREFIX = 'card_diary_demo_entries_v1_';
const DEMO_PHOTO_PREFIX = 'card_diary_demo_photo_v1_';

function seedDemoIfEmpty() {
  if (localStorage.getItem(DEMO_META_KEY)) return;
  const today = new Date();
  const todayKey = formatDateKey(today);
  const ym = getYearMonthKey(todayKey);

  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const yesterdayKey = formatDateKey(yesterday);
  const yesterdayYm = getYearMonthKey(yesterdayKey);

  const sample1 = {
    id: 'demo_welcome_1',
    date: todayKey,
    title: '開始用卡片記錄日常',
    content:
      '歡迎來到你的專屬卡片日記！\n\n目前為「本機試用模式」，你可以先體驗月份卡片、自訂封面色、心情天氣、標籤與寫作介面。\n\n點擊右上角登入 Google 帳號後，所有日記就會自動同步到你自己的 Google 雲端硬碟 Diary 資料夾，並支援從 Google 相簿挑選照片。',
    mood: 'happy',
    weather: 'sunny',
    location: '台北',
    tags: ['日常', '開始'],
    photos: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  const sample2 = {
    id: 'demo_welcome_2',
    date: yesterdayKey,
    title: '午後的一杯熱拿鐵',
    content:
      '下午找了一間安靜的咖啡店坐了一下，窗外陽光剛好灑在桌角。\n記錄下這個小小的片刻，以後翻回來一定會很喜歡。',
    mood: 'calm',
    weather: 'partly',
    location: '咖啡廳',
    tags: ['咖啡', '小確幸'],
    photos: [],
    createdAt: Date.now() - 86400000,
    updatedAt: Date.now() - 86400000
  };

  const meta = {
    months: {},
    counts: {}
  };

  if (ym === yesterdayYm) {
    localStorage.setItem(DEMO_ENTRIES_PREFIX + ym, JSON.stringify([sample1, sample2]));
    meta.counts[ym] = 2;
  } else {
    localStorage.setItem(DEMO_ENTRIES_PREFIX + ym, JSON.stringify([sample1]));
    localStorage.setItem(DEMO_ENTRIES_PREFIX + yesterdayYm, JSON.stringify([sample2]));
    meta.counts[ym] = 1;
    meta.counts[yesterdayYm] = 1;
  }

  localStorage.setItem(DEMO_META_KEY, JSON.stringify(meta));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export const demoStore = {
  mode: 'demo',

  async init() {
    seedDemoIfEmpty();
  },

  async loadMeta() {
    seedDemoIfEmpty();
    try {
      const meta = JSON.parse(localStorage.getItem(DEMO_META_KEY) || '{}');
      return { months: meta.months || {}, counts: meta.counts || {} };
    } catch {
      return { months: {}, counts: {} };
    }
  },

  async saveMeta(meta) {
    localStorage.setItem(DEMO_META_KEY, JSON.stringify(meta));
  },

  async loadMonthEntries(yearMonth) {
    try {
      const raw = localStorage.getItem(DEMO_ENTRIES_PREFIX + yearMonth);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  async saveMonthEntries(yearMonth, entries) {
    const sorted = [...entries].sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    localStorage.setItem(DEMO_ENTRIES_PREFIX + yearMonth, JSON.stringify(sorted));
    return sorted;
  },

  async listAllMonthKeys() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DEMO_ENTRIES_PREFIX)) {
        keys.push(k.slice(DEMO_ENTRIES_PREFIX.length));
      }
    }
    return keys.sort((a, b) => b.localeCompare(a));
  },

  async uploadPhoto(blob, filename = `photo_${Date.now()}.jpg`) {
    const id = 'demo_img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const dataUrl = await blobToDataUrl(blob);
    try {
      localStorage.setItem(DEMO_PHOTO_PREFIX + id, dataUrl);
    } catch {
      throw new Error('本機試用模式空間已滿，請登入 Google 雲端硬碟來存放更多照片。');
    }
    return { fileId: id, name: filename };
  },

  async getPhotoUrl(fileId) {
    return localStorage.getItem(DEMO_PHOTO_PREFIX + fileId) || '';
  },

  async deletePhoto(fileId) {
    localStorage.removeItem(DEMO_PHOTO_PREFIX + fileId);
  }
};
