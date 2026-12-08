// App configuration, Google API scopes, and Card Diary aesthetic presets

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email'
].join(' ');

export const MONTHS = [
  { num: 1, en: 'JAN', fullEn: 'January', zh: '一月', defaultColor: '#5B6C7D', subtitle: '新的一年，慢慢開始' },
  { num: 2, en: 'FEB', fullEn: 'February', zh: '二月', defaultColor: '#B87A72', subtitle: '冬日微光與日常片刻' },
  { num: 3, en: 'MAR', fullEn: 'March', zh: '三月', defaultColor: '#768F7B', subtitle: '春風拂面，萬物復甦' },
  { num: 4, en: 'APR', fullEn: 'April', zh: '四月', defaultColor: '#9C8A78', subtitle: '人間四月天' },
  { num: 5, en: 'MAY', fullEn: 'May', zh: '五月', defaultColor: '#668780', subtitle: '初夏微風與綠意' },
  { num: 6, en: 'JUN', fullEn: 'June', zh: '六月', defaultColor: '#5C7B93', subtitle: '仲夏光影與雨聲' },
  { num: 7, en: 'JUL', fullEn: 'July', zh: '七月', defaultColor: '#C48A5A', subtitle: '盛夏陽光與遠行' },
  { num: 8, en: 'AUG', fullEn: 'August', zh: '八月', defaultColor: '#B56B5E', subtitle: '夏末餘溫與晚風' },
  { num: 9, en: 'SEP', fullEn: 'September', zh: '九月', defaultColor: '#8B7D6B', subtitle: '初秋微涼，節奏放慢' },
  { num: 10, en: 'OCT', fullEn: 'October', zh: '十月', defaultColor: '#A67253', subtitle: '秋高氣爽，靜好日常' },
  { num: 11, en: 'NOV', fullEn: 'November', zh: '十一月', defaultColor: '#6E6A7C', subtitle: '深秋落葉與暖茶' },
  { num: 12, en: 'DEC', fullEn: 'December', zh: '十二月', defaultColor: '#485460', subtitle: '歲末回望，溫柔收尾' }
];

export const CARD_PALETTE = [
  '#485460', '#5B6C7D', '#5C7B93', '#668780',
  '#768F7B', '#8B7D6B', '#9C8A78', '#C48A5A',
  '#A67253', '#D98A6C', '#B87A72', '#B56B5E',
  '#7C677F', '#6E6A7C', '#3D405B', '#2F3640'
];

export const MOODS = [
  { id: 'happy', icon: '😊', label: '開心' },
  { id: 'calm', icon: '😌', label: '平靜' },
  { id: 'grateful', icon: '🥰', label: '幸福' },
  { id: 'inspired', icon: '✨', label: '充實' },
  { id: 'chill', icon: '☕', label: '悠閒' },
  { id: 'tired', icon: '😮‍💨', label: '疲憊' },
  { id: 'thoughtful', icon: '🌙', label: '沉思' },
  { id: 'sad', icon: '🌧️', label: '低落' },
  { id: 'annoyed', icon: '😤', label: '煩躁' }
];

export const WEATHERS = [
  { id: 'sunny', icon: '☀️', label: '晴天' },
  { id: 'partly', icon: '⛅', label: '多雲' },
  { id: 'cloudy', icon: '☁️', label: '陰天' },
  { id: 'rainy', icon: '🌦️', label: '小雨' },
  { id: 'heavy-rain', icon: '🌧️', label: '大雨' },
  { id: 'storm', icon: '⛈️', label: '雷雨' },
  { id: 'windy', icon: '🍃', label: '微風' },
  { id: 'snow', icon: '❄️', label: '下雪' }
];

export const WEEKDAYS_ZH = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];

export const DEFAULT_TAGS = ['日常', '美食', '旅遊', '家人', '工作', '心情'];

export function formatDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getYearMonthKey(dateKey) {
  return dateKey.slice(0, 7); // YYYY-MM
}

export function parseDateParts(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return {
    year: y,
    month: m,
    day: d,
    weekday: WEEKDAYS_ZH[dt.getDay()] || ''
  };
}
