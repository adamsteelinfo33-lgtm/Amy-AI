// تنظیمات قابل تغییر از پنل مدیریت (بدون نیاز به استقرار دوباره).
// در فایل data/settings.json ذخیره می‌شوند؛ هر چیزی که خالی باشد از متغیرهای محیطی/پیش‌فرض‌ها می‌آید.
import { readJSONSync, updateJSON } from './store.js';
import { safeUrl } from './apps.js';

export const TONES = ['friendly', 'funny', 'teacher', 'coach', 'formal', 'brief'];

export const DEFAULT_SETTINGS = {
  systemPrompt: '',      // خالی = AMY_SYSTEM_PROMPT یا شخصیت پیش‌فرض
  defaultModel: '',      // خالی = AI_MODEL
  defaultTone: '',       // خالی = انتخاب خود برنامه
  limits: { chat: 0, image: 0, video: 0 }, // سقف روزانهٔ هر نفر؛ ۰ = نامحدود
  appLinks: { voice: '', creator: '' },     // خالی = AMIFIT_VOICE_URL / AMIFIT_CREATOR_URL
  announcement: { text: '', active: false, id: 0 },
  maintenance: { active: false, text: '' },
  signupsOpen: true,     // بخش ورود/ثبت‌نام می‌تواند از این استفاده کند
};

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
const int = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 ? Math.min(n, 100000) : undefined; };

function merge(saved) {
  const s = structuredClone(DEFAULT_SETTINGS);
  if (!saved || typeof saved !== 'object') return s;
  for (const k of Object.keys(s)) {
    if (saved[k] === undefined) continue;
    s[k] = s[k] && typeof s[k] === 'object' ? { ...s[k], ...saved[k] } : saved[k];
  }
  return s;
}

export function getSettingsSync() {
  return merge(readJSONSync('settings', {}));
}

export async function getSettings() {
  return getSettingsSync();
}

// ورودی پنل را تمیز می‌کند؛ فقط فیلدهای شناخته‌شده با نوع درست پذیرفته می‌شوند
export function cleanPatch(p = {}) {
  const out = {};
  const sp = str(p.systemPrompt, 20000); if (sp !== undefined) out.systemPrompt = sp;
  const dm = str(p.defaultModel, 120); if (dm !== undefined && /^[\w.:/@-]*$/.test(dm)) out.defaultModel = dm;
  if (p.defaultTone === '' || TONES.includes(p.defaultTone)) out.defaultTone = p.defaultTone;
  if (p.limits && typeof p.limits === 'object') {
    out.limits = {};
    for (const k of ['chat', 'image', 'video']) { const n = int(p.limits[k]); if (n !== undefined) out.limits[k] = n; }
  }
  if (p.appLinks && typeof p.appLinks === 'object') {
    out.appLinks = {};
    for (const k of ['voice', 'creator']) {
      const v = str(p.appLinks[k], 500);
      if (v !== undefined) out.appLinks[k] = v ? safeUrl(v) || '' : '';
    }
  }
  if (p.announcement && typeof p.announcement === 'object') {
    out.announcement = {};
    const t = str(p.announcement.text, 1000); if (t !== undefined) out.announcement.text = t;
    if (typeof p.announcement.active === 'boolean') out.announcement.active = p.announcement.active;
  }
  if (p.maintenance && typeof p.maintenance === 'object') {
    out.maintenance = {};
    const t = str(p.maintenance.text, 500); if (t !== undefined) out.maintenance.text = t;
    if (typeof p.maintenance.active === 'boolean') out.maintenance.active = p.maintenance.active;
  }
  if (typeof p.signupsOpen === 'boolean') out.signupsOpen = p.signupsOpen;
  return out;
}

export function saveSettings(patch, env = process.env) {
  const clean = cleanPatch(patch);
  return updateJSON('settings', {}, (saved) => {
    const before = merge(saved);
    for (const [k, v] of Object.entries(clean)) {
      saved[k] = v && typeof v === 'object' ? { ...(saved[k] || {}), ...v } : v;
    }
    // هر بار متن اطلاعیه عوض شود، شناسهٔ تازه می‌گیرد تا دوباره به همه نشان داده شود
    if (merge(saved).announcement.text !== before.announcement.text) saved.announcement = { ...saved.announcement, id: Date.now() };
  }).then(merge);
}

// آنچه همهٔ کاربران (بدون رمز) می‌توانند ببینند
export function publicConfig(s, env = process.env) {
  return {
    announcement: s.announcement.active && s.announcement.text ? { id: s.announcement.id, text: s.announcement.text } : null,
    maintenance: s.maintenance.active ? { text: s.maintenance.text } : null,
    defaultTone: s.defaultTone || null,
    defaultModel: s.defaultModel || null,
    signupsOpen: s.signupsOpen,
  };
}

export async function handleConfig(_request, env = process.env) {
  return new Response(JSON.stringify(publicConfig(await getSettings(env), env)), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
