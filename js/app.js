// Main Card Diary PWA controller

import {
  MONTHS,
  CARD_PALETTE,
  MOODS,
  WEATHERS,
  DEFAULT_TAGS,
  formatDateKey,
  getYearMonthKey,
  parseDateParts
} from './config.js';
import {
  resolveGoogleClientId,
  setManualClientId,
  getManualClientId,
  getSession,
  hasRefreshToken,
  isSignedIn,
  signIn,
  signOut
} from './auth.js';
import { driveStore, clearDriveCache } from './drive.js';
import { demoStore } from './demo-store.js';
import {
  createPickerSession,
  getPickerSession,
  listPickedMediaItems,
  deletePickerSession,
  downloadPickedPhotoBlob,
  extractPickedItemDate,
  compressImageBlob
} from './photos-picker.js';
import { extractExifFromFile, reverseGeocode } from './exif.js';

// ==================== STATE ====================
const DRAFT_STORAGE_KEY = 'card_diary_autosave_draft_v1';
let draftSaveTimer = null;

const state = {
  year: new Date().getFullYear(),
  activeYearMonth: null,
  meta: { months: {}, counts: {} },
  monthEntriesCache: new Map(), // YYYY-MM -> entries[]
  readingEntry: null,           // entry currently shown in Reader View
  readerReturnView: 'view-month',
  galleryScope: 'year',         // 'year' | 'all'
  statsScope: 'year',           // 'year' | 'all'
  editingEntry: null,           // draft object in editor
  editingOriginalYm: null,
  editingInitialSnapshot: '',
  suggestedPhotoDate: null,
  customMonthDraft: null,
  activePickerPoll: null,
  searchMoodFilter: '',
  searchTagFilter: ''
};

function getStore() {
  return isSignedIn() ? driveStore : demoStore;
}

// ==================== DOM HELPERS ====================
const $ = (id) => document.getElementById(id);

let toastTimer = null;
function showToast(msg, duration = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
}

function showView(viewId) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  $(viewId).classList.add('active');
  if (viewId === 'view-home') {
    renderDraftBanner();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// ==================== AUTO-DRAFT PROTECTION ====================
function loadSavedDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.draft) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearSavedDraft() {
  clearTimeout(draftSaveTimer);
  localStorage.removeItem(DRAFT_STORAGE_KEY);
  renderDraftBanner();
}

function renderDraftBanner() {
  const banner = $('draft-banner');
  const saved = loadSavedDraft();
  if (!saved || !saved.draft) {
    banner.classList.add('hidden');
    return;
  }
  const d = saved.draft;
  const snippet = (d.title || d.content || '').trim().replace(/\s+/g, ' ').slice(0, 16);
  const label = snippet ? `${d.date} · 「${snippet}${snippet.length >= 16 ? '…' : ''}」` : `${d.date}`;
  $('draft-banner-text').textContent = `📝 未儲存的草稿（${label}）`;
  banner.classList.remove('hidden');
}

function persistDraftNow() {
  if (!state.editingEntry || !$('view-editor').classList.contains('active')) return;
  const draft = state.editingEntry;
  draft.title = $('editor-title').value;
  draft.content = $('editor-content').value;
  draft.location = $('editor-location').value;
  draft.date = $('editor-date-input').value || draft.date;

  const hasContent = Boolean(
    (draft.title && draft.title.trim()) ||
    (draft.content && draft.content.trim()) ||
    (draft.photos && draft.photos.length > 0) ||
    (draft.tags && draft.tags.length > 0)
  );
  const currentSnapshot = JSON.stringify({
    date: draft.date,
    title: draft.title,
    content: draft.content,
    location: draft.location,
    mood: draft.mood,
    weather: draft.weather,
    tags: draft.tags,
    photos: draft.photos
  });

  if (!hasContent || currentSnapshot === state.editingInitialSnapshot) {
    return;
  }

  try {
    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({
        draft,
        originalYm: state.editingOriginalYm,
        savedAt: Date.now()
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function scheduleDraftSave() {
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(persistDraftNow, 400);
}

function openModal(id) {
  $(id).classList.remove('hidden');
}

function closeModal(id) {
  $(id).classList.add('hidden');
}

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getMoodObj(id) {
  return MOODS.find((m) => m.id === id) || MOODS[0];
}

function getWeatherObj(id) {
  return WEATHERS.find((w) => w.id === id) || WEATHERS[0];
}

// ==================== ACCOUNT & SYNC UI ====================
function renderAccountStatus() {
  const dot = $('account-status-dot');
  const label = $('account-status-text');
  const banner = $('demo-banner');
  const session = getSession();

  if (isSignedIn() && session && session.user) {
    dot.className = 'status-dot online';
    label.textContent = session.user.name.split(' ')[0];
    banner.classList.add('hidden');
  } else {
    dot.className = 'status-dot demo';
    label.textContent = '試用模式';
    banner.classList.remove('hidden');
  }
}

async function renderSettingsModal() {
  const card = $('settings-account-card');
  const btnIn = $('btn-google-signin');
  const btnOut = $('btn-google-signout');
  const session = getSession();

  if (isSignedIn() && session && session.user) {
    const avatarHtml = session.user.picture
      ? `<img class="account-avatar" src="${escapeHtml(session.user.picture)}" alt="" />`
      : `<div class="account-avatar">👤</div>`;
    const refreshBadge = hasRefreshToken()
      ? '✅ 自動續期已啟用'
      : '⚠️ 尚未取得自動續期（請點下方重新授權）';
    card.innerHTML = `
      ${avatarHtml}
      <div>
        <div class="account-info-name">${escapeHtml(session.user.name)}</div>
        <div class="account-info-sub">${escapeHtml(session.user.email)} · 已連線至 Google Drive <code>Diary</code></div>
        <div class="account-info-sub">${refreshBadge}</div>
      </div>
    `;
    btnIn.textContent = '重新授權 / 切換帳號';
    btnOut.classList.remove('hidden');
  } else {
    card.innerHTML = `
      <div class="account-avatar">📔</div>
      <div>
        <div class="account-info-name">目前為本機試用模式</div>
        <div class="account-info-sub">登入 Google 後，日記將自動儲存於你的 Google 雲端硬碟 <code>Diary</code> 資料夾。</div>
      </div>
    `;
    btnIn.textContent = '使用 Google 帳號登入';
    btnOut.classList.add('hidden');
  }

  $('input-client-id').value = getManualClientId();
}

async function refreshAllData() {
  state.monthEntriesCache.clear();
  const store = getStore();
  try {
    await store.init();
    state.meta = await store.loadMeta();
    if (!state.meta.months) state.meta.months = {};
    if (!state.meta.counts) state.meta.counts = {};
    if (!state.meta.autoCovers) state.meta.autoCovers = {};
    if (!Array.isArray(state.meta.savedTags)) state.meta.savedTags = [...DEFAULT_TAGS];
  } catch (err) {
    showToast(err.message || '讀取雲端資料失敗', 3600);
    state.meta = { months: {}, counts: {}, autoCovers: {}, savedTags: [...DEFAULT_TAGS] };
  }
  renderAccountStatus();
  renderDraftBanner();
  await renderMonthCards();
  renderOnThisDayCard();
}

// ==================== ON THIS DAY MEMORY CARD ====================
async function renderOnThisDayCard() {
  const card = $('on-this-day-card');
  const listEl = $('otd-list');
  const now = new Date();
  const currentYear = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const targetMmDd = `-${mm}-${dd}`;

  const counts = state.meta.counts || {};
  const candidateYms = Object.keys(counts).filter((ym) => {
    const [yStr, mStr] = ym.split('-');
    return mStr === mm && Number(yStr) < currentYear && Number(counts[ym]) > 0;
  });

  if (candidateYms.length === 0) {
    card.classList.add('hidden');
    return;
  }

  try {
    const monthArrays = await Promise.all(candidateYms.map((ym) => loadEntriesForMonth(ym)));
    const matches = monthArrays
      .flat()
      .filter((entry) => entry && typeof entry.date === 'string' && entry.date.endsWith(targetMmDd))
      .sort((a, b) => b.date.localeCompare(a.date));

    if (matches.length === 0) {
      card.classList.add('hidden');
      return;
    }

    $('otd-title').textContent = `✨ 那年今日 · ${now.getMonth() + 1} 月 ${now.getDate()} 日`;
    listEl.innerHTML = '';
    const store = getStore();

    for (const entry of matches) {
      const entryYear = Number(entry.date.slice(0, 4));
      const yearsAgo = currentYear - entryYear;
      const mood = getMoodObj(entry.mood);
      const title = (entry.title || '').trim() || '無標題日記';
      const excerpt = (entry.content || '').trim().replace(/\s+/g, ' ');
      const firstPhoto = Array.isArray(entry.photos) && entry.photos.length > 0 ? entry.photos[0] : null;

      const row = document.createElement('div');
      row.className = 'otd-item';
      row.innerHTML = `
        <div class="otd-item-body">
          <div class="otd-year-badge">${yearsAgo} 年前 · ${entryYear} 年 ${mood.icon}</div>
          <div class="otd-item-title">${escapeHtml(title)}</div>
          ${excerpt ? `<div class="otd-item-excerpt">${escapeHtml(excerpt)}</div>` : ''}
        </div>
      `;

      if (firstPhoto && firstPhoto.fileId) {
        const img = document.createElement('img');
        img.className = 'otd-thumb';
        img.alt = '';
        row.appendChild(img);
        store.getPhotoUrl(firstPhoto.fileId).then((url) => {
          if (url) img.src = url;
        }).catch(() => {});
      }

      row.addEventListener('click', () => openReader(entry));
      listEl.appendChild(row);
    }

    card.classList.remove('hidden');
  } catch {
    card.classList.add('hidden');
  }
}

function findFirstPhotoInEntries(entries) {
  for (const entry of entries || []) {
    if (Array.isArray(entry.photos) && entry.photos.length > 0 && entry.photos[0].fileId) {
      return entry.photos[0].fileId;
    }
  }
  return null;
}

function resolveMonthCoverPhotoId(ym) {
  const custom = (state.meta.months && state.meta.months[ym]) || {};
  if (custom.coverPhotoId) return custom.coverPhotoId;
  if (custom.disableAutoCover) return null;
  return (state.meta.autoCovers && state.meta.autoCovers[ym]) || null;
}

// ==================== HOME VIEW: MONTHLY CARDS ====================
async function renderMonthCards() {
  $('current-year-label').textContent = String(state.year);
  const grid = $('month-cards-grid');
  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const store = getStore();

  grid.innerHTML = '';

  for (const m of MONTHS) {
    const ym = `${state.year}-${String(m.num).padStart(2, '0')}`;
    const custom = (state.meta.months && state.meta.months[ym]) || {};
    const count = (state.meta.counts && state.meta.counts[ym]) || 0;
    const color = custom.color || m.defaultColor;
    const subtitle = custom.subtitle || m.subtitle;

    const btn = document.createElement('button');
    btn.className = `month-card${ym === currentYm ? ' is-current' : ''}`;
    btn.style.backgroundColor = color;
    btn.innerHTML = `
      <div class="month-card-scrim"></div>
      <div class="month-card-top">
        <div>
          <div class="month-num">${String(m.num).padStart(2, '0')}</div>
          <div class="month-en">${m.en}</div>
        </div>
        <div class="month-count-pill">${count > 0 ? `${count} 篇` : '空白'}</div>
      </div>
      <div class="month-card-bottom">
        <div class="month-zh">${m.zh}</div>
        <div class="month-subtitle">${escapeHtml(subtitle)}</div>
      </div>
    `;

    btn.addEventListener('click', () => openMonthView(ym));
    grid.appendChild(btn);

    const coverPhotoId = resolveMonthCoverPhotoId(ym);
    if (coverPhotoId) {
      store.getPhotoUrl(coverPhotoId).then((url) => {
        if (url) btn.style.backgroundImage = `url("${url}")`;
      }).catch(() => {});
    } else if (
      count > 0 &&
      !custom.disableAutoCover &&
      !(state.meta.autoCovers && Object.prototype.hasOwnProperty.call(state.meta.autoCovers, ym))
    ) {
      // Backfill auto-cover for existing months that already have diary entries with photos
      loadEntriesForMonth(ym).then((entries) => {
        const autoId = findFirstPhotoInEntries(entries);
        if (!state.meta.autoCovers) state.meta.autoCovers = {};
        state.meta.autoCovers[ym] = autoId;
        if (autoId) {
          store.saveMeta(state.meta).catch(() => {});
          store.getPhotoUrl(autoId).then((url) => {
            if (url) btn.style.backgroundImage = `url("${url}")`;
          }).catch(() => {});
        }
      }).catch(() => {});
    }
  }
}

// ==================== MONTH VIEW: ENTRIES LIST ====================
async function openMonthView(ym) {
  state.activeYearMonth = ym;
  showView('view-month');
  await renderMonthHero(ym);

  const listEl = $('entries-list');
  const emptyEl = $('entries-empty');
  const loadingEl = $('entries-loading');
  listEl.innerHTML = '';
  emptyEl.classList.add('hidden');
  loadingEl.classList.remove('hidden');

  try {
    const entries = await loadEntriesForMonth(ym);
    loadingEl.classList.add('hidden');
    if (!state.meta.autoCovers) state.meta.autoCovers = {};
    const autoId = findFirstPhotoInEntries(entries);
    if (state.meta.autoCovers[ym] !== autoId) {
      state.meta.autoCovers[ym] = autoId;
      getStore().saveMeta(state.meta).catch(() => {});
      await renderMonthHero(ym);
    }
    if (entries.length === 0) {
      emptyEl.classList.remove('hidden');
    } else {
      renderEntriesList(listEl, entries);
    }
  } catch (err) {
    loadingEl.classList.add('hidden');
    showToast(err.message || '載入該月日記失敗', 3500);
  }
}

async function renderMonthHero(ym) {
  const [yStr, mStr] = ym.split('-');
  const mObj = MONTHS[Number(mStr) - 1] || MONTHS[0];
  const custom = (state.meta.months && state.meta.months[ym]) || {};
  const hero = $('month-hero');

  hero.style.backgroundColor = custom.color || mObj.defaultColor;
  hero.style.backgroundImage = '';
  $('month-hero-en').textContent = `${mObj.fullEn.toUpperCase()} ${yStr}`;
  $('month-hero-title').textContent = mObj.zh;
  $('month-hero-subtitle').textContent = custom.subtitle || mObj.subtitle;

  const coverPhotoId = resolveMonthCoverPhotoId(ym);
  if (coverPhotoId) {
    try {
      const url = await getStore().getPhotoUrl(coverPhotoId);
      if (url) hero.style.backgroundImage = `url("${url}")`;
    } catch {
      // Fallback to solid color
    }
  }
}

async function loadEntriesForMonth(ym) {
  if (state.monthEntriesCache.has(ym)) {
    return state.monthEntriesCache.get(ym);
  }
  const entries = await getStore().loadMonthEntries(ym);
  state.monthEntriesCache.set(ym, entries);
  return entries;
}

function renderEntriesList(container, entries) {
  const store = getStore();
  container.innerHTML = '';

  for (const entry of entries) {
    const { day, weekday } = parseDateParts(entry.date);
    const mood = getMoodObj(entry.mood);
    const weather = getWeatherObj(entry.weather);
    const title = entry.title && entry.title.trim() ? entry.title : '無標題日記';
    const excerpt = (entry.content || '').trim();
    const photos = Array.isArray(entry.photos) ? entry.photos : [];
    const tags = Array.isArray(entry.tags) ? entry.tags : [];

    const card = document.createElement('article');
    card.className = 'entry-card';
    card.innerHTML = `
      <div class="entry-date-col">
        <div class="entry-day">${String(day).padStart(2, '0')}</div>
        <div class="entry-weekday">${weekday}</div>
      </div>
      <div class="entry-main">
        <div class="entry-header-row">
          <div class="entry-title">${escapeHtml(title)}</div>
          <div class="entry-icons">
            <span title="${mood.label}">${mood.icon}</span>
            <span title="${weather.label}">${weather.icon}</span>
          </div>
        </div>
        ${excerpt ? `<div class="entry-excerpt">${escapeHtml(excerpt)}</div>` : ''}
        ${photos.length > 0 ? `<div class="entry-thumbs" data-thumbs></div>` : ''}
        <div class="entry-footer-meta">
          ${entry.location ? `<span>📍 ${escapeHtml(entry.location)}</span>` : ''}
          ${tags.map((t) => `<span class="entry-tag-pill">#${escapeHtml(t)}</span>`).join('')}
        </div>
      </div>
    `;

    card.addEventListener('click', () => openReader(entry));
    container.appendChild(card);

    if (photos.length > 0) {
      const thumbsWrap = card.querySelector('[data-thumbs]');
      for (const p of photos.slice(0, 3)) {
        const img = document.createElement('img');
        img.className = 'entry-thumb';
        img.alt = '';
        thumbsWrap.appendChild(img);
        store.getPhotoUrl(p.fileId).then((url) => {
          if (url) img.src = url;
        }).catch(() => {});
      }
    }
  }
}

// ==================== PHOTO GALLERY WALL VIEW ====================
async function openGalleryView(scope = state.galleryScope) {
  state.galleryScope = scope;
  $('btn-gallery-year').textContent = `${state.year} 年`;
  $('btn-gallery-year').classList.toggle('active', scope === 'year');
  $('btn-gallery-all').classList.toggle('active', scope === 'all');

  showView('view-gallery');
  const groupsEl = $('gallery-groups');
  const emptyEl = $('gallery-empty');
  const loadingEl = $('gallery-loading');
  groupsEl.innerHTML = '';
  emptyEl.classList.add('hidden');
  loadingEl.classList.remove('hidden');

  try {
    const store = getStore();
    let keys = await store.listAllMonthKeys();
    if (scope === 'year') {
      const prefix = `${state.year}-`;
      keys = keys.filter((k) => k.startsWith(prefix));
    }
    keys.sort((a, b) => b.localeCompare(a));

    const monthEntriesList = await Promise.all(keys.map((k) => loadEntriesForMonth(k)));
    loadingEl.classList.add('hidden');

    let totalPhotos = 0;
    keys.forEach((ym, idx) => {
      const entries = monthEntriesList[idx] || [];
      const tiles = [];
      for (const entry of entries) {
        const photos = Array.isArray(entry.photos) ? entry.photos : [];
        for (const p of photos) {
          if (p && p.fileId) {
            tiles.push({ photo: p, entry });
          }
        }
      }
      if (tiles.length === 0) return;
      totalPhotos += tiles.length;

      const [yStr, mStr] = ym.split('-');
      const group = document.createElement('section');
      group.innerHTML = `
        <h2 class="gallery-group-title">
          <span>${yStr} 年 ${Number(mStr)} 月</span>
          <span class="gallery-group-count">${tiles.length} 張</span>
        </h2>
        <div class="gallery-grid"></div>
      `;
      const grid = group.querySelector('.gallery-grid');

      for (const { photo, entry } of tiles) {
        const { day } = parseDateParts(entry.date);
        const tile = document.createElement('div');
        tile.className = 'gallery-tile';
        const img = document.createElement('img');
        img.alt = entry.title || '日記照片';
        img.loading = 'lazy';
        const badge = document.createElement('span');
        badge.className = 'gallery-tile-date';
        badge.textContent = `${day}日`;
        tile.appendChild(img);
        tile.appendChild(badge);
        tile.addEventListener('click', () => openReader(entry, 'view-gallery'));
        grid.appendChild(tile);

        store.getPhotoUrl(photo.fileId).then((url) => {
          if (url) img.src = url;
        }).catch(() => {});
      }

      groupsEl.appendChild(group);
    });

    if (totalPhotos === 0) {
      emptyEl.classList.remove('hidden');
    }
  } catch (err) {
    loadingEl.classList.add('hidden');
    showToast(err.message || '載入照片回憶牆失敗', 3500);
  }
}

// ==================== READER VIEW (POSTCARD MODE) ====================
function openReader(entry, returnView = 'view-month') {
  state.readingEntry = entry;
  state.readerReturnView = returnView;
  state.activeYearMonth = getYearMonthKey(entry.date);

  const parts = parseDateParts(entry.date);
  const mood = getMoodObj(entry.mood);
  const weather = getWeatherObj(entry.weather);
  const photos = Array.isArray(entry.photos) ? entry.photos : [];
  const tags = Array.isArray(entry.tags) ? entry.tags : [];

  $('reader-bar-date').textContent = `${parts.year} 年 ${parts.month} 月`;
  $('reader-day').textContent = String(parts.day).padStart(2, '0');
  $('reader-full-date').textContent = `${parts.year} 年 ${parts.month} 月 ${parts.day} 日 · ${parts.weekday}`;

  const pillsEl = $('reader-meta-pills');
  pillsEl.innerHTML = `
    <span class="reader-pill">${mood.icon} ${escapeHtml(mood.label)}</span>
    <span class="reader-pill">${weather.icon} ${escapeHtml(weather.label)}</span>
    ${entry.location ? `<span class="reader-pill">📍 ${escapeHtml(entry.location)}</span>` : ''}
  `;

  const photosEl = $('reader-photos');
  photosEl.innerHTML = '';
  photosEl.className = `reader-photos ${photos.length === 1 ? 'single' : 'multi'}`;
  const store = getStore();
  photos.forEach((p) => {
    const img = document.createElement('img');
    img.className = 'reader-photo-img';
    img.alt = p.name || '日記照片';
    img.addEventListener('click', () => {
      if (img.src) {
        $('lightbox-img').src = img.src;
        openModal('modal-lightbox');
      }
    });
    photosEl.appendChild(img);
    store.getPhotoUrl(p.fileId).then((url) => {
      if (url) img.src = url;
    }).catch(() => {});
  });

  $('reader-title').textContent = (entry.title || '').trim();
  $('reader-content').textContent = entry.content || '';

  const tagsEl = $('reader-tags');
  tagsEl.innerHTML = tags
    .map((t) => `<span class="entry-tag-pill">#${escapeHtml(t)}</span>`)
    .join('');

  showView('view-reader');
}

// ==================== EDITOR VIEW ====================
function openNewEntry(defaultDate = null) {
  const dateKey = defaultDate || formatDateKey(new Date());
  const draft = {
    id: null,
    date: dateKey,
    title: '',
    content: '',
    mood: 'happy',
    weather: 'sunny',
    location: '',
    tags: [],
    photos: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  openEditor(draft, true);
}

function openEditor(entry, isNew = false, overrideOriginalYm = undefined) {
  state.editingEntry = JSON.parse(JSON.stringify(entry));
  state.editingOriginalYm = overrideOriginalYm !== undefined
    ? overrideOriginalYm
    : (isNew ? null : getYearMonthKey(entry.date));
  state.editingInitialSnapshot = JSON.stringify({
    date: state.editingEntry.date,
    title: state.editingEntry.title || '',
    content: state.editingEntry.content || '',
    location: state.editingEntry.location || '',
    mood: state.editingEntry.mood,
    weather: state.editingEntry.weather,
    tags: state.editingEntry.tags || [],
    photos: state.editingEntry.photos || []
  });
  state.suggestedPhotoDate = null;

  $('photo-date-hint').classList.add('hidden');
  $('btn-editor-delete').classList.toggle('hidden', isNew || !entry.id);

  syncEditorInputsFromDraft();
  showView('view-editor');
}

function syncEditorInputsFromDraft() {
  const d = state.editingEntry;
  const parts = parseDateParts(d.date);
  $('editor-date-display').textContent = `${parts.year} 年 ${parts.month} 月 ${parts.day} 日 ${parts.weekday}`;
  $('editor-date-input').value = d.date;

  const mood = getMoodObj(d.mood);
  $('editor-mood-icon').textContent = mood.icon;
  $('editor-mood-label').textContent = mood.label;

  const weather = getWeatherObj(d.weather);
  $('editor-weather-icon').textContent = weather.icon;
  $('editor-weather-label').textContent = weather.label;

  $('editor-location').value = d.location || '';
  $('editor-title').value = d.title || '';
  $('editor-content').value = d.content || '';

  renderEditorTags();
  renderEditorPhotos();
}

function getSavedTags() {
  if (!Array.isArray(state.meta.savedTags)) {
    state.meta.savedTags = [...DEFAULT_TAGS];
  }
  return state.meta.savedTags;
}

function renderEditorTags() {
  const picker = $('editor-tags-picker');
  const list = $('editor-tags-list');
  const entryTags = state.editingEntry.tags || [];
  const savedTags = getSavedTags();

  // Quick-pick preset tags (tap to toggle on/off)
  picker.innerHTML = '';
  savedTags.forEach((tag) => {
    const isSelected = entryTags.includes(tag);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tag-pick-chip${isSelected ? ' selected' : ''}`;
    btn.textContent = isSelected ? `✓ #${tag}` : `#${tag}`;
    btn.addEventListener('click', () => {
      const idx = state.editingEntry.tags.indexOf(tag);
      if (idx >= 0) {
        state.editingEntry.tags.splice(idx, 1);
      } else {
        state.editingEntry.tags.push(tag);
      }
      renderEditorTags();
      scheduleDraftSave();
    });
    picker.appendChild(btn);
  });

  // Extra tags on this entry that are no longer in savedTags
  list.innerHTML = '';
  entryTags.forEach((tag, idx) => {
    if (savedTags.includes(tag)) return;
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.innerHTML = `#${escapeHtml(tag)} <button type="button" aria-label="移除標籤">×</button>`;
    chip.querySelector('button').addEventListener('click', () => {
      state.editingEntry.tags.splice(idx, 1);
      renderEditorTags();
    });
    list.appendChild(chip);
  });
}

function renderManageTagsModal() {
  const list = $('manage-tags-list');
  const savedTags = getSavedTags();
  list.innerHTML = '';

  if (savedTags.length === 0) {
    list.innerHTML = '<span class="muted-text small">目前沒有常用標籤，請從上方新增。</span>';
    return;
  }

  savedTags.forEach((tag, idx) => {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.innerHTML = `#${escapeHtml(tag)} <button type="button" aria-label="刪除常用標籤">×</button>`;
    chip.querySelector('button').addEventListener('click', () => {
      state.meta.savedTags.splice(idx, 1);
      renderManageTagsModal();
      if (state.editingEntry) renderEditorTags();
      getStore().saveMeta(state.meta).catch(() => {});
    });
    list.appendChild(chip);
  });
}

function renderEditorPhotos() {
  const grid = $('editor-photos-grid');
  const photos = state.editingEntry.photos || [];
  const store = getStore();
  grid.innerHTML = '';

  photos.forEach((photo, idx) => {
    const tile = document.createElement('div');
    tile.className = 'editor-photo-tile';
    const img = document.createElement('img');
    img.alt = photo.name || '日記照片';
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'photo-remove-btn';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', async () => {
      state.editingEntry.photos.splice(idx, 1);
      renderEditorPhotos();
      scheduleDraftSave();
    });

    img.addEventListener('click', () => {
      if (img.src) {
        $('lightbox-img').src = img.src;
        openModal('modal-lightbox');
      }
    });

    tile.appendChild(img);
    tile.appendChild(removeBtn);
    grid.appendChild(tile);

    store.getPhotoUrl(photo.fileId).then((url) => {
      if (url) img.src = url;
    }).catch(() => {});
  });
}

function maybeSuggestPhotoDate(photoDate, sourceLabel) {
  if (!photoDate || !state.editingEntry) return;
  if (photoDate === state.editingEntry.date) return;

  // If brand-new empty entry, auto-apply smoothly and notify
  const isFresh = !state.editingEntry.id && !$('editor-title').value.trim() && !$('editor-content').value.trim();
  if (isFresh) {
    state.editingEntry.date = photoDate;
    const parts = parseDateParts(photoDate);
    $('editor-date-display').textContent = `${parts.year} 年 ${parts.month} 月 ${parts.day} 日 ${parts.weekday}`;
    $('editor-date-input').value = photoDate;
    showToast(`已自動帶入${sourceLabel}的拍攝日期：${photoDate}`);
    return;
  }

  state.suggestedPhotoDate = photoDate;
  $('photo-date-hint-text').textContent = `偵測到照片拍攝日期為 ${photoDate}，要改成這一天嗎？`;
  $('photo-date-hint').classList.remove('hidden');
}

async function saveCurrentEntry() {
  const btn = $('btn-editor-save');
  btn.disabled = true;
  btn.textContent = '儲存中…';

  try {
    const draft = state.editingEntry;
    draft.title = $('editor-title').value.trim();
    draft.content = $('editor-content').value;
    draft.location = $('editor-location').value.trim();
    draft.date = $('editor-date-input').value || formatDateKey(new Date());
    draft.updatedAt = Date.now();
    if (!draft.id) {
      draft.id = `entry_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      draft.createdAt = Date.now();
    }

    const targetYm = getYearMonthKey(draft.date);
    const store = getStore();

    if (!state.meta.autoCovers) state.meta.autoCovers = {};

    // If date moved to a different month, remove from old month
    if (state.editingOriginalYm && state.editingOriginalYm !== targetYm) {
      const oldEntries = await loadEntriesForMonth(state.editingOriginalYm);
      const remaining = oldEntries.filter((e) => e.id !== draft.id);
      const savedOld = await store.saveMonthEntries(state.editingOriginalYm, remaining);
      state.monthEntriesCache.set(state.editingOriginalYm, savedOld);
      state.meta.counts[state.editingOriginalYm] = savedOld.length;
      state.meta.autoCovers[state.editingOriginalYm] = findFirstPhotoInEntries(savedOld);
    }

    const monthEntries = await loadEntriesForMonth(targetYm);
    const idx = monthEntries.findIndex((e) => e.id === draft.id);
    const nextList = [...monthEntries];
    if (idx >= 0) {
      nextList[idx] = draft;
    } else {
      nextList.unshift(draft);
    }

    const saved = await store.saveMonthEntries(targetYm, nextList);
    state.monthEntriesCache.set(targetYm, saved);
    state.meta.counts[targetYm] = saved.length;
    state.meta.autoCovers[targetYm] = findFirstPhotoInEntries(saved);
    await store.saveMeta(state.meta);

    clearSavedDraft();
    showToast('日記已儲存');
    state.year = Number(targetYm.slice(0, 4));
    await openMonthView(targetYm);
  } catch (err) {
    showToast(err.message || '儲存失敗，請再試一次', 3800);
  } finally {
    btn.disabled = false;
    btn.textContent = '儲存';
  }
}

async function deleteCurrentEntry() {
  const draft = state.editingEntry;
  if (!draft || !draft.id) return;
  if (!window.confirm('確定要刪除這篇日記嗎？此操作無法復原。')) return;

  try {
    const ym = state.editingOriginalYm || getYearMonthKey(draft.date);
    const store = getStore();
    const entries = await loadEntriesForMonth(ym);
    const remaining = entries.filter((e) => e.id !== draft.id);
    const saved = await store.saveMonthEntries(ym, remaining);
    state.monthEntriesCache.set(ym, saved);
    state.meta.counts[ym] = saved.length;
    if (!state.meta.autoCovers) state.meta.autoCovers = {};
    state.meta.autoCovers[ym] = findFirstPhotoInEntries(saved);
    await store.saveMeta(state.meta);

    for (const p of draft.photos || []) {
      store.deletePhoto(p.fileId).catch(() => {});
    }

    clearSavedDraft();
    showToast('已刪除日記');
    await openMonthView(ym);
  } catch (err) {
    showToast(err.message || '刪除失敗', 3500);
  }
}

// ==================== GOOGLE PHOTOS PICKER FLOW ====================
function stopPickerPolling() {
  if (state.activePickerPoll) {
    clearTimeout(state.activePickerPoll.timer);
    if (state.activePickerPoll.onVisibility) {
      document.removeEventListener('visibilitychange', state.activePickerPoll.onVisibility);
    }
    state.activePickerPoll.cancelled = true;
    state.activePickerPoll = null;
  }
}

function isIosDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

async function startGooglePhotosFlow({ onPickedItems }) {
  if (!isSignedIn()) {
    showToast('請先登入 Google 帳號才能使用 Google 相簿');
    renderSettingsModal();
    openModal('modal-settings');
    return;
  }

  stopPickerPolling();
  const statusEl = $('gphotos-status-text');
  const openLink = $('gphotos-open-link');
  const extraActions = $('gphotos-extra-actions');
  const subHint = $('gphotos-subhint');
  statusEl.textContent = '正在連線到 Google 相簿…';
  openLink.classList.add('hidden');
  extraActions.classList.add('hidden');
  subHint.classList.add('hidden');
  openModal('modal-gphotos');

  let sessionId = null;
  let checking = false;
  const pollState = { cancelled: false, timer: null, onVisibility: null, pickerUrl: '', checkNow: null };
  state.activePickerPoll = pollState;

  try {
    const session = await createPickerSession();
    if (pollState.cancelled) return;

    sessionId = session.id;
    // On iOS/PWA, avoid appending /autoclose which can cause blank/broken redirect inside SFSafariViewController
    const pickerUrl = isIosDevice()
      ? session.pickerUri
      : (session.pickerUri.endsWith('/autoclose') ? session.pickerUri : `${session.pickerUri}/autoclose`);

    pollState.pickerUrl = pickerUrl;
    openLink.href = pickerUrl;
    openLink.classList.remove('hidden');
    extraActions.classList.remove('hidden');
    subHint.classList.remove('hidden');
    statusEl.textContent = '點擊下方按鈕開啟 Google 相簿，選完後回到這裡即可：';

    const pollIntervalMs = Math.max(
      2000,
      parseFloat((session.pollingConfig && session.pollingConfig.pollInterval) || '3') * 1000
    );

    const checkSession = async (manual = false) => {
      if (pollState.cancelled || checking) return;
      checking = true;
      try {
        const current = await getPickerSession(sessionId);
        if (pollState.cancelled) return;

        if (current.mediaItemsSet) {
          openLink.classList.add('hidden');
          extraActions.classList.add('hidden');
          subHint.classList.add('hidden');
          statusEl.textContent = '已選取照片，正在匯入並存至 Google Drive…';

          const items = await listPickedMediaItems(sessionId);
          await onPickedItems(items, (msg) => {
            statusEl.textContent = msg;
          });

          deletePickerSession(sessionId);
          stopPickerPolling();
          closeModal('modal-gphotos');
          return;
        } else if (manual) {
          showToast('尚未偵測到已完成選取，請確認在 Google 相簿有按下「完成」');
        }
      } catch (err) {
        if (!pollState.cancelled) {
          statusEl.textContent = err.message || '查詢相簿狀態時發生錯誤';
        }
      } finally {
        checking = false;
      }

      if (!pollState.cancelled) {
        clearTimeout(pollState.timer);
        pollState.timer = setTimeout(() => checkSession(false), pollIntervalMs);
      }
    };

    pollState.checkNow = () => checkSession(true);
    pollState.onVisibility = () => {
      if (document.visibilityState === 'visible' && !pollState.cancelled) {
        checkSession(false);
      }
    };
    document.addEventListener('visibilitychange', pollState.onVisibility);

    pollState.timer = setTimeout(() => checkSession(false), pollIntervalMs);
  } catch (err) {
    statusEl.textContent = err.message || '無法開啟 Google 相簿挑選器';
  }
}

async function handleGooglePhotosForEditor() {
  await startGooglePhotosFlow({
    onPickedItems: async (items, setStatus) => {
      const store = getStore();
      let firstDate = null;
      let imported = 0;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const baseUrl = item.mediaFile && item.mediaFile.baseUrl;
        if (!baseUrl) continue;

        setStatus(`正在儲存第 ${i + 1} / ${items.length} 張照片至 Google Drive…`);
        const rawBlob = await downloadPickedPhotoBlob(baseUrl, '=w1600-h1600');
        const compressed = await compressImageBlob(rawBlob, 1600, 0.86);
        const filename = (item.mediaFile && item.mediaFile.filename) || `gphoto_${Date.now()}_${i}.jpg`;
        const uploaded = await store.uploadPhoto(compressed, filename);

        const photoDate = extractPickedItemDate(item);
        if (!firstDate && photoDate) firstDate = photoDate;

        state.editingEntry.photos.push({
          fileId: uploaded.fileId,
          name: uploaded.name,
          source: 'google_photos',
          createTime: item.createTime || null
        });
        imported++;
      }

      renderEditorPhotos();
      if (firstDate) {
        maybeSuggestPhotoDate(firstDate, 'Google 相簿');
      }
      if (imported > 0) {
        scheduleDraftSave();
        showToast(`已成功匯入 ${imported} 張 Google 相簿照片`);
      }
    }
  });
}

// ==================== LOCAL PHOTO UPLOAD (WITH EXIF DATE & GPS) ====================
async function handleLocalPhotosUpload(files) {
  if (!files || files.length === 0) return;
  const store = getStore();
  showToast('正在處理照片並上傳…', 4000);

  let firstDate = null;
  let firstGps = null;
  let uploadedCount = 0;

  for (const file of Array.from(files)) {
    try {
      const exif = await extractExifFromFile(file);
      if (!firstDate && exif.date) firstDate = exif.date;
      if (!firstGps && exif.lat != null && exif.lng != null) {
        firstGps = { lat: exif.lat, lng: exif.lng };
      }

      const compressed = await compressImageBlob(file, 1600, 0.85);
      const uploaded = await store.uploadPhoto(compressed, file.name || `photo_${Date.now()}.jpg`);
      state.editingEntry.photos.push({
        fileId: uploaded.fileId,
        name: uploaded.name,
        source: 'local'
      });
      uploadedCount++;
    } catch (err) {
      showToast(err.message || '照片上傳失敗', 3500);
    }
  }

  renderEditorPhotos();

  if (firstDate) {
    maybeSuggestPhotoDate(firstDate, '照片 EXIF');
  }
  if (firstGps && !$('editor-location').value.trim()) {
    const place = await reverseGeocode(firstGps.lat, firstGps.lng);
    if (place && !$('editor-location').value.trim()) {
      $('editor-location').value = place;
      state.editingEntry.location = place;
      showToast(`已從照片自動帶入地點：${place}`);
      return;
    }
  }
  if (uploadedCount > 0) {
    scheduleDraftSave();
    showToast(`已加入 ${uploadedCount} 張照片`);
  }
}

// ==================== MOOD / WEATHER PICKERS ====================
function openChoicePicker(type) {
  const isMood = type === 'mood';
  const items = isMood ? MOODS : WEATHERS;
  const current = isMood ? state.editingEntry.mood : state.editingEntry.weather;

  $('modal-picker-title').textContent = isMood ? '選擇今天的心情' : '選擇今天的天氣';
  const grid = $('modal-picker-grid');
  grid.innerHTML = '';

  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `picker-option${item.id === current ? ' selected' : ''}`;
    btn.innerHTML = `<span class="emoji">${item.icon}</span><span class="label">${item.label}</span>`;
    btn.addEventListener('click', () => {
      if (isMood) {
        state.editingEntry.mood = item.id;
        $('editor-mood-icon').textContent = item.icon;
        $('editor-mood-label').textContent = item.label;
      } else {
        state.editingEntry.weather = item.id;
        $('editor-weather-icon').textContent = item.icon;
        $('editor-weather-label').textContent = item.label;
      }
      scheduleDraftSave();
      closeModal('modal-picker');
    });
    grid.appendChild(btn);
  });

  openModal('modal-picker');
}

// ==================== MONTH CARD CUSTOMIZER ====================
function openMonthCustomizer() {
  const ym = state.activeYearMonth;
  if (!ym) return;
  const mIdx = Number(ym.split('-')[1]) - 1;
  const mObj = MONTHS[mIdx] || MONTHS[0];
  const existing = (state.meta.months && state.meta.months[ym]) || {};

  state.customMonthDraft = {
    ym,
    color: existing.color || mObj.defaultColor,
    subtitle: existing.subtitle || mObj.subtitle,
    coverPhotoId: existing.coverPhotoId || null,
    disableAutoCover: Boolean(existing.disableAutoCover)
  };

  $('custom-month-subtitle').value = state.customMonthDraft.subtitle;
  $('btn-cover-clear').classList.toggle('hidden', !resolveMonthCoverPhotoId(ym));

  const colorGrid = $('custom-color-grid');
  colorGrid.innerHTML = '';
  CARD_PALETTE.forEach((hex) => {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = `color-swatch${hex === state.customMonthDraft.color ? ' selected' : ''}`;
    swatch.style.backgroundColor = hex;
    swatch.addEventListener('click', () => {
      state.customMonthDraft.color = hex;
      colorGrid.querySelectorAll('.color-swatch').forEach((s) => s.classList.remove('selected'));
      swatch.classList.add('selected');
    });
    colorGrid.appendChild(swatch);
  });

  openModal('modal-month-custom');
}

async function saveMonthCustomizer() {
  const d = state.customMonthDraft;
  if (!d) return;
  d.subtitle = $('custom-month-subtitle').value.trim();

  state.meta.months[d.ym] = {
    color: d.color,
    subtitle: d.subtitle,
    coverPhotoId: d.coverPhotoId || null,
    disableAutoCover: Boolean(d.disableAutoCover)
  };

  try {
    await getStore().saveMeta(state.meta);
    closeModal('modal-month-custom');
    await renderMonthHero(d.ym);
    await renderMonthCards();
    showToast('已更新月份卡片');
  } catch (err) {
    showToast(err.message || '更新失敗', 3500);
  }
}

// ==================== STATS MODAL ====================
async function openStatsModal(scope = state.statsScope) {
  state.statsScope = scope;
  $('btn-stats-year').textContent = `${state.year} 年`;
  $('btn-stats-year').classList.toggle('active', scope === 'year');
  $('btn-stats-all').classList.toggle('active', scope === 'all');

  const contentEl = $('stats-content');
  const loadingEl = $('stats-loading');
  contentEl.innerHTML = '';
  loadingEl.classList.remove('hidden');
  openModal('modal-stats');

  try {
    const store = getStore();
    let keys = await store.listAllMonthKeys();
    if (scope === 'year') {
      const prefix = `${state.year}-`;
      keys = keys.filter((k) => k.startsWith(prefix));
    }

    const monthArrays = await Promise.all(keys.map((k) => loadEntriesForMonth(k)));
    loadingEl.classList.add('hidden');

    const entries = monthArrays.flat();
    if (entries.length === 0) {
      contentEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📊</div>
          <p class="empty-title">這個範圍還沒有日記</p>
          <p class="empty-desc">寫下幾篇日記後，這裡就會呈現你的心情與標籤統計</p>
        </div>
      `;
      return;
    }

    let totalPhotos = 0;
    let totalChars = 0;
    const moodCounts = new Map();
    const tagCounts = new Map();
    const monthlyCounts = Array(12).fill(0);

    for (const e of entries) {
      totalPhotos += Array.isArray(e.photos) ? e.photos.length : 0;
      totalChars += ((e.title || '') + (e.content || '')).replace(/\s+/g, '').length;

      const moodId = e.mood || 'happy';
      moodCounts.set(moodId, (moodCounts.get(moodId) || 0) + 1);

      for (const t of e.tags || []) {
        if (t) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }

      if (scope === 'year' && typeof e.date === 'string') {
        const mIdx = Number(e.date.slice(5, 7)) - 1;
        if (mIdx >= 0 && mIdx < 12) monthlyCounts[mIdx] += 1;
      }
    }

    const sortedMoods = Array.from(moodCounts.entries()).sort((a, b) => b[1] - a[1]);
    const sortedTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12);

    let html = `
      <div class="stats-kpi-grid">
        <div class="stats-kpi-card">
          <div class="stats-kpi-value">${entries.length}</div>
          <div class="stats-kpi-label">日記篇數</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-value">${totalPhotos}</div>
          <div class="stats-kpi-label">珍藏照片</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-value">${totalChars.toLocaleString()}</div>
          <div class="stats-kpi-label">記錄字數</div>
        </div>
      </div>
    `;

    if (scope === 'year') {
      const maxMonth = Math.max(1, ...monthlyCounts);
      html += `
        <div class="stats-section">
          <h4 class="stats-section-title">${state.year} 年每月寫作活躍度</h4>
          <div class="stats-monthly-bars">
            ${monthlyCounts
              .map((cnt, idx) => {
                const h = cnt > 0 ? Math.max(12, Math.round((cnt / maxMonth) * 72)) : 4;
                return `
                  <div class="stats-bar-col">
                    <span class="stats-bar-num">${cnt > 0 ? cnt : ''}</span>
                    <div class="stats-bar-fill${cnt === 0 ? ' empty' : ''}" style="height:${h}px"></div>
                    <span class="stats-bar-label">${idx + 1}</span>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    }

    html += `
      <div class="stats-section">
        <h4 class="stats-section-title">心情分布</h4>
        <div class="stats-mood-list">
          ${sortedMoods
            .map(([moodId, cnt]) => {
              const m = getMoodObj(moodId);
              const pct = Math.round((cnt / entries.length) * 100);
              return `
                <div class="stats-mood-row">
                  <span class="stats-mood-name">${m.icon} ${escapeHtml(m.label)}</span>
                  <div class="stats-mood-track"><div class="stats-mood-bar" style="width:${pct}%"></div></div>
                  <span class="stats-mood-count">${cnt} 篇 · ${pct}%</span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;

    if (sortedTags.length > 0) {
      html += `
        <div class="stats-section">
          <h4 class="stats-section-title">最常使用的標籤</h4>
          <div class="stats-tags-wrap">
            ${sortedTags
              .map(([tag, cnt]) => `<span class="stats-tag-badge">#${escapeHtml(tag)} <strong>${cnt}</strong></span>`)
              .join('')}
          </div>
        </div>
      `;
    }

    contentEl.innerHTML = html;
  } catch (err) {
    loadingEl.classList.add('hidden');
    showToast(err.message || '載入統計資料失敗', 3500);
  }
}

// ==================== SEARCH ====================
function renderSearchTagFilters() {
  const tagRow = $('search-tag-filters');
  tagRow.innerHTML = '';

  const tagSet = new Set(getSavedTags());
  for (const list of state.monthEntriesCache.values()) {
    for (const entry of list) {
      for (const t of entry.tags || []) {
        if (t) tagSet.add(t);
      }
    }
  }
  const allTags = Array.from(tagSet);
  if (allTags.length === 0) return;

  const allTagBtn = document.createElement('button');
  allTagBtn.type = 'button';
  allTagBtn.className = `mood-filter-chip${state.searchTagFilter === '' ? ' active' : ''}`;
  allTagBtn.textContent = '全部標籤';
  allTagBtn.addEventListener('click', () => {
    state.searchTagFilter = '';
    renderSearchTagFilters();
    runSearch();
  });
  tagRow.appendChild(allTagBtn);

  for (const tag of allTags) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `mood-filter-chip${state.searchTagFilter === tag ? ' active' : ''}`;
    chip.textContent = `#${tag}`;
    chip.addEventListener('click', () => {
      state.searchTagFilter = state.searchTagFilter === tag ? '' : tag;
      renderSearchTagFilters();
      runSearch();
    });
    tagRow.appendChild(chip);
  }
}

async function openSearchModal() {
  state.searchMoodFilter = '';
  state.searchTagFilter = '';
  $('search-input').value = '';
  $('search-results').innerHTML = '';
  $('search-status').textContent = '載入歷史日記索引中…';

  const moodRow = $('search-mood-filters');
  moodRow.innerHTML = '';
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'mood-filter-chip active';
  allBtn.textContent = '全部心情';
  allBtn.addEventListener('click', () => {
    state.searchMoodFilter = '';
    updateSearchMoodChips(allBtn);
    runSearch();
  });
  moodRow.appendChild(allBtn);

  for (const m of MOODS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'mood-filter-chip';
    chip.textContent = `${m.icon} ${m.label}`;
    chip.addEventListener('click', () => {
      state.searchMoodFilter = m.id;
      updateSearchMoodChips(chip);
      runSearch();
    });
    moodRow.appendChild(chip);
  }

  renderSearchTagFilters();
  openModal('modal-search');

  try {
    const store = getStore();
    const keys = await store.listAllMonthKeys();
    await Promise.all(keys.map((k) => loadEntriesForMonth(k)));
    renderSearchTagFilters();
    runSearch();
  } catch (err) {
    $('search-status').textContent = err.message || '載入搜尋資料失敗';
  }
}

function updateSearchMoodChips(activeBtn) {
  $('search-mood-filters').querySelectorAll('.mood-filter-chip').forEach((c) => c.classList.remove('active'));
  activeBtn.classList.add('active');
}

function runSearch() {
  const q = $('search-input').value.trim().toLowerCase();
  const moodFilter = state.searchMoodFilter;
  const tagFilter = state.searchTagFilter;
  const all = [];

  for (const list of state.monthEntriesCache.values()) {
    all.push(...list);
  }

  const matched = all
    .filter((entry) => {
      if (moodFilter && entry.mood !== moodFilter) return false;
      if (tagFilter && !(entry.tags || []).includes(tagFilter)) return false;
      if (!q) return true;
      const hay = [
        entry.title || '',
        entry.content || '',
        entry.location || '',
        ...(entry.tags || [])
      ].join(' ').toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  $('search-status').textContent = `找到 ${matched.length} 篇日記`;
  const resultsEl = $('search-results');
  renderEntriesList(resultsEl, matched);

  // Close search modal when user clicks a result
  resultsEl.querySelectorAll('.entry-card').forEach((card) => {
    card.addEventListener('click', () => closeModal('modal-search'), { capture: true });
  });
}

// ==================== MAP LOCATION PICKER (OPENSTREETMAP) ====================
let leafletMap = null;
let leafletMarker = null;
let pickedMapCoords = null;

function initLeafletMapIfNeeded(lat, lng, zoom) {
  if (!window.L) {
    showToast('地圖元件載入中，請稍候 1 秒再試');
    return false;
  }
  if (!leafletMap) {
    leafletMap = window.L.map('map-canvas', { zoomControl: true }).setView([lat, lng], zoom);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(leafletMap);

    leafletMap.on('click', async (ev) => {
      const { lat: cLat, lng: cLng } = ev.latlng;
      placeMapMarker(cLat, cLng);
      $('map-picked-name').value = '正在查詢地名…';
      const place = await reverseGeocode(cLat, cLng);
      $('map-picked-name').value = place;
    });
  } else {
    leafletMap.setView([lat, lng], zoom);
  }
  return true;
}

function placeMapMarker(lat, lng) {
  pickedMapCoords = { lat, lng };
  if (!leafletMap || !window.L) return;
  if (!leafletMarker) {
    leafletMarker = window.L.marker([lat, lng]).addTo(leafletMap);
  } else {
    leafletMarker.setLatLng([lat, lng]);
  }
}

function openMapPickerModal() {
  $('map-search-input').value = '';
  const resultsEl = $('map-search-results');
  resultsEl.innerHTML = '';
  resultsEl.classList.add('hidden');

  const existingCoords = state.editingEntry && state.editingEntry.locationCoords;
  const existingName = $('editor-location').value.trim();
  $('map-picked-name').value = existingName;
  pickedMapCoords = existingCoords ? { ...existingCoords } : null;

  openModal('modal-map');

  const initLat = existingCoords ? existingCoords.lat : 25.033;
  const initLng = existingCoords ? existingCoords.lng : 121.5654;
  const initZoom = existingCoords ? 15 : 11;

  if (initLeafletMapIfNeeded(initLat, initLng, initZoom)) {
    if (existingCoords) {
      placeMapMarker(existingCoords.lat, existingCoords.lng);
    } else if (leafletMarker) {
      leafletMap.removeLayer(leafletMarker);
      leafletMarker = null;
    }
    setTimeout(() => {
      if (leafletMap) leafletMap.invalidateSize();
    }, 180);
  }
}

async function searchMapLocation() {
  const q = $('map-search-input').value.trim();
  if (!q) return;
  const resultsEl = $('map-search-results');
  resultsEl.innerHTML = '<div class="muted-text small">搜尋中…</div>';
  resultsEl.classList.remove('hidden');

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&accept-language=zh-TW&limit=5`;
    const res = await fetch(url);
    const items = res.ok ? await res.json() : [];
    resultsEl.innerHTML = '';

    if (!Array.isArray(items) || items.length === 0) {
      resultsEl.innerHTML = '<div class="muted-text small">找不到符合的地點，請換個關鍵字或直接在地圖上點選</div>';
      return;
    }

    items.forEach((item, idx) => {
      const lat = parseFloat(item.lat);
      const lng = parseFloat(item.lon);
      const shortName = item.name || (item.display_name || '').split(',')[0].trim();

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-search-item';
      btn.textContent = item.display_name || shortName;
      btn.addEventListener('click', () => {
        if (leafletMap) {
          leafletMap.setView([lat, lng], 15);
          placeMapMarker(lat, lng);
        }
        $('map-picked-name').value = shortName;
        resultsEl.classList.add('hidden');
      });
      resultsEl.appendChild(btn);

      if (idx === 0 && leafletMap) {
        leafletMap.setView([lat, lng], 14);
        placeMapMarker(lat, lng);
        $('map-picked-name').value = shortName;
      }
    });
  } catch {
    resultsEl.innerHTML = '<div class="muted-text small">搜尋失敗，請直接在地圖上點擊位置</div>';
  }
}

// ==================== GEOLOCATION ====================
function handleGeolocate() {
  if (!navigator.geolocation) {
    showToast('此瀏覽器不支援定位功能');
    return;
  }
  showToast('正在取得目前位置…');
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const place = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      $('editor-location').value = place;
      if (state.editingEntry) state.editingEntry.location = place;
      showToast(`已填入位置：${place}`);
    },
    () => {
      showToast('無法取得定位權限，請手動輸入地點');
    },
    { enableHighAccuracy: false, timeout: 8000 }
  );
}

// ==================== EVENT WIRING ====================
function bindEvents() {
  // Home view
  $('btn-prev-year').addEventListener('click', () => {
    state.year -= 1;
    renderMonthCards();
  });
  $('btn-next-year').addEventListener('click', () => {
    state.year += 1;
    renderMonthCards();
  });
  $('btn-fab-home').addEventListener('click', () => openNewEntry());
  $('btn-open-stats').addEventListener('click', () => openStatsModal('year'));
  $('btn-stats-year').addEventListener('click', () => openStatsModal('year'));
  $('btn-stats-all').addEventListener('click', () => openStatsModal('all'));
  $('btn-open-gallery').addEventListener('click', () => openGalleryView('year'));
  $('btn-open-search').addEventListener('click', openSearchModal);
  $('btn-open-settings').addEventListener('click', () => {
    renderSettingsModal();
    openModal('modal-settings');
  });
  $('btn-banner-login').addEventListener('click', () => {
    renderSettingsModal();
    openModal('modal-settings');
  });
  $('btn-draft-resume').addEventListener('click', () => {
    const saved = loadSavedDraft();
    if (!saved || !saved.draft) {
      renderDraftBanner();
      return;
    }
    openEditor(saved.draft, !saved.draft.id, saved.originalYm);
    state.editingInitialSnapshot = ''; // Ensure resumed draft stays protected until saved
    showToast('已恢復未儲存的草稿');
  });
  $('btn-draft-discard').addEventListener('click', () => {
    clearSavedDraft();
    showToast('已捨棄暫存草稿');
  });

  // Month view
  $('btn-month-back').addEventListener('click', () => {
    showView('view-home');
    renderMonthCards();
    renderOnThisDayCard();
  });
  $('btn-customize-month').addEventListener('click', openMonthCustomizer);
  $('btn-fab-month').addEventListener('click', () => {
    const todayKey = formatDateKey(new Date());
    const defaultDate = getYearMonthKey(todayKey) === state.activeYearMonth
      ? todayKey
      : `${state.activeYearMonth}-01`;
    openNewEntry(defaultDate);
  });
  $('btn-empty-new').addEventListener('click', () => $('btn-fab-month').click());

  // Gallery view
  $('btn-gallery-back').addEventListener('click', () => {
    showView('view-home');
    renderMonthCards();
  });
  $('btn-gallery-year').addEventListener('click', () => openGalleryView('year'));
  $('btn-gallery-all').addEventListener('click', () => openGalleryView('all'));

  // Reader view
  $('btn-reader-back').addEventListener('click', () => {
    if (state.readerReturnView === 'view-gallery') {
      openGalleryView(state.galleryScope);
    } else if (state.activeYearMonth) {
      openMonthView(state.activeYearMonth);
    } else {
      showView('view-home');
    }
  });
  $('btn-reader-edit').addEventListener('click', () => {
    if (state.readingEntry) {
      openEditor(state.readingEntry, false);
    }
  });

  // Editor view
  $('btn-editor-back').addEventListener('click', () => {
    if (state.editingEntry && state.editingEntry.id && state.readingEntry && state.readingEntry.id === state.editingEntry.id) {
      openReader(state.readingEntry);
    } else if (state.activeYearMonth) {
      openMonthView(state.activeYearMonth);
    } else {
      showView('view-home');
    }
  });
  $('editor-date-input').addEventListener('change', (e) => {
    if (!e.target.value) return;
    state.editingEntry.date = e.target.value;
    const parts = parseDateParts(e.target.value);
    $('editor-date-display').textContent = `${parts.year} 年 ${parts.month} 月 ${parts.day} 日 ${parts.weekday}`;
    scheduleDraftSave();
  });
  $('editor-title').addEventListener('input', scheduleDraftSave);
  $('editor-content').addEventListener('input', scheduleDraftSave);
  $('editor-location').addEventListener('input', scheduleDraftSave);
  window.addEventListener('pagehide', persistDraftNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistDraftNow();
  });
  $('btn-editor-save').addEventListener('click', saveCurrentEntry);
  $('btn-editor-delete').addEventListener('click', deleteCurrentEntry);
  $('btn-pick-mood').addEventListener('click', () => openChoicePicker('mood'));
  $('btn-pick-weather').addEventListener('click', () => openChoicePicker('weather'));
  $('btn-map-pick').addEventListener('click', openMapPickerModal);
  $('btn-map-search').addEventListener('click', searchMapLocation);
  $('map-search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchMapLocation();
    }
  });
  $('btn-map-confirm').addEventListener('click', () => {
    const name = $('map-picked-name').value.trim();
    if (!name) {
      showToast('請先在地圖上點選位置或輸入地名');
      return;
    }
    $('editor-location').value = name;
    if (state.editingEntry) {
      state.editingEntry.location = name;
      if (pickedMapCoords) {
        state.editingEntry.locationCoords = { ...pickedMapCoords };
      }
    }
    scheduleDraftSave();
    closeModal('modal-map');
    showToast(`已匯入地點：${name}`);
  });
  $('btn-geolocate').addEventListener('click', handleGeolocate);

  $('btn-add-google-photo').addEventListener('click', handleGooglePhotosForEditor);
  $('input-local-photo').addEventListener('change', (e) => {
    handleLocalPhotosUpload(e.target.files);
    e.target.value = '';
  });

  $('btn-apply-photo-date').addEventListener('click', () => {
    if (!state.suggestedPhotoDate) return;
    state.editingEntry.date = state.suggestedPhotoDate;
    const parts = parseDateParts(state.suggestedPhotoDate);
    $('editor-date-display').textContent = `${parts.year} 年 ${parts.month} 月 ${parts.day} 日 ${parts.weekday}`;
    $('editor-date-input').value = state.suggestedPhotoDate;
    $('photo-date-hint').classList.add('hidden');
    showToast(`日期已更新為 ${state.suggestedPhotoDate}`);
  });
  $('btn-dismiss-photo-date').addEventListener('click', () => {
    $('photo-date-hint').classList.add('hidden');
  });

  // Manage Saved Tags modal
  $('btn-manage-tags').addEventListener('click', () => {
    $('manage-tag-input').value = '';
    renderManageTagsModal();
    openModal('modal-tags');
  });
  const addManagedTag = () => {
    const input = $('manage-tag-input');
    const val = input.value.trim().replace(/^#/, '');
    if (!val) return;
    const savedTags = getSavedTags();
    if (!savedTags.includes(val)) {
      savedTags.push(val);
      getStore().saveMeta(state.meta).catch(() => {});
      renderManageTagsModal();
      if (state.editingEntry) renderEditorTags();
      showToast(`已新增常用標籤 #${val}`);
    } else {
      showToast(`#${val} 已經在常用標籤裡了`);
    }
    input.value = '';
  };
  $('btn-manage-tag-add').addEventListener('click', addManagedTag);
  $('manage-tag-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addManagedTag();
    }
  });

  // Month customizer
  $('btn-save-month-custom').addEventListener('click', saveMonthCustomizer);
  $('btn-cover-clear').addEventListener('click', () => {
    if (!state.customMonthDraft) return;
    state.customMonthDraft.coverPhotoId = null;
    state.customMonthDraft.disableAutoCover = true;
    $('btn-cover-clear').classList.add('hidden');
    showToast('已改回純色封面，請按儲存套用');
  });
  $('input-cover-local').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file || !state.customMonthDraft) return;
    try {
      showToast('正在上傳封面照片…');
      const compressed = await compressImageBlob(file, 1400, 0.85);
      const uploaded = await getStore().uploadPhoto(compressed, `cover_${state.customMonthDraft.ym}.jpg`);
      state.customMonthDraft.coverPhotoId = uploaded.fileId;
      state.customMonthDraft.disableAutoCover = false;
      $('btn-cover-clear').classList.remove('hidden');
      showToast('封面照片已上傳，請按儲存套用');
    } catch (err) {
      showToast(err.message || '封面上傳失敗');
    }
  });
  $('btn-cover-google-photo').addEventListener('click', async () => {
    if (!state.customMonthDraft) return;
    await startGooglePhotosFlow({
      onPickedItems: async (items, setStatus) => {
        const first = items && items[0];
        const baseUrl = first && first.mediaFile && first.mediaFile.baseUrl;
        if (!baseUrl) return;
        setStatus('正在儲存封面照片至 Google Drive…');
        const raw = await downloadPickedPhotoBlob(baseUrl, '=w1400-h1400');
        const compressed = await compressImageBlob(raw, 1400, 0.85);
        const uploaded = await getStore().uploadPhoto(compressed, `cover_${state.customMonthDraft.ym}.jpg`);
        state.customMonthDraft.coverPhotoId = uploaded.fileId;
        state.customMonthDraft.disableAutoCover = false;
        $('btn-cover-clear').classList.remove('hidden');
        showToast('已選取封面照片，請按儲存套用');
      }
    });
  });

  // Search
  $('search-input').addEventListener('input', runSearch);

  // Settings & OAuth
  $('btn-google-signin').addEventListener('click', async () => {
    try {
      await signIn({ prompt: 'select_account' });
      clearDriveCache();
      closeModal('modal-settings');
      showToast('Google 登入成功，正在同步你的 Diary 資料夾…');
      await refreshAllData();
    } catch (err) {
      showToast(err.message || 'Google 登入失敗', 4000);
    }
  });

  $('btn-google-signout').addEventListener('click', async () => {
    signOut();
    clearDriveCache();
    closeModal('modal-settings');
    showToast('已登出，切換回本機試用模式');
    await refreshAllData();
  });

  $('btn-save-client-id').addEventListener('click', () => {
    setManualClientId($('input-client-id').value);
    showToast('已儲存 Google Client ID');
  });

  // Google Photos modal buttons
  $('btn-gphotos-cancel').addEventListener('click', () => {
    stopPickerPolling();
    closeModal('modal-gphotos');
  });
  $('btn-gphotos-check').addEventListener('click', () => {
    if (state.activePickerPoll && state.activePickerPoll.checkNow) {
      state.activePickerPoll.checkNow();
    }
  });
  $('btn-gphotos-copy').addEventListener('click', async () => {
    const url = state.activePickerPoll && state.activePickerPoll.pickerUrl;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      showToast('已複製挑圖連結！請貼到 Safari 開啟並選圖，選完再回來');
    } catch {
      window.prompt('請長按複製以下連結並貼到 Safari 開啟：', url);
    }
  });

  // Generic modal close
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close')));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        if (backdrop.id === 'modal-gphotos') stopPickerPolling();
        backdrop.classList.add('hidden');
      }
    });
  });

  // Lightbox
  $('btn-lightbox-close').addEventListener('click', () => closeModal('modal-lightbox'));
  $('modal-lightbox').addEventListener('click', (e) => {
    if (e.target.id === 'modal-lightbox') closeModal('modal-lightbox');
  });
}

// ==================== BOOTSTRAP ====================
async function initApp() {
  bindEvents();
  await resolveGoogleClientId();
  await refreshAllData();

  if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

initApp();
