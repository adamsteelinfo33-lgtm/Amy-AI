// انبار داده‌ی ساده‌ی Amifit: هر «جدول» یک فایل JSON در پوشه‌ی داده است (بدون هیچ پکیج و دیتابیس).
// روی لیارا این پوشه باید یک «دیسک» باشد تا با هر بار دیپلوی پاک نشود.
//
// خواندن هم‌زمان (sync) و از حافظه است تا بررسی‌های سریع مثل checkAccess همان‌طور sync بمانند.
// همه‌ی نوشتن‌ها باید از همین ماژول رد شوند (یک برنامه‌ی Node، یک پروسه).
// نوشتن روی دیسک اتمیک است (فایل موقت + rename) و پشت سر هم انجام می‌شود.
import { readFileSync, mkdirSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const cache = new Map(); // name -> data
const queues = new Map(); // name -> Promise (زنجیره‌ی نوشتن‌ها)

export function dataDir(env = process.env) {
  return resolve(env.AMIFIT_DATA_DIR || './data');
}

const fileOf = (name) => join(dataDir(), `${name}.json`);
const clone = (v) => (v === undefined ? v : structuredClone(v));

// داده‌ی فعلی را برمی‌گرداند (همان شیء داخل حافظه؛ مستقیم تغییرش ندهید، از updateJSON استفاده کنید)
export function readJSONSync(name, fallback) {
  if (cache.has(name)) return cache.get(name);
  let data;
  try {
    data = JSON.parse(readFileSync(fileOf(name), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(`store: ${name}.json خراب است؛ از مقدار پیش‌فرض استفاده شد`, err.message);
    data = clone(fallback);
  }
  cache.set(name, data);
  return data;
}

export async function readJSON(name, fallback) {
  return readJSONSync(name, fallback);
}

function persist(name) {
  const prev = queues.get(name) || Promise.resolve();
  const next = prev.then(async () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    const file = fileOf(name);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(cache.get(name)), 'utf8');
    await rename(tmp, file);
  });
  const safe = next.catch((err) => console.error(`store: نوشتن ${name}.json شکست خورد`, err));
  queues.set(name, safe);
  return next;
}

export async function writeJSON(name, data) {
  cache.set(name, data);
  await persist(name);
  return data;
}

// fn داده‌ی فعلی را می‌گیرد و یا همان را تغییر می‌دهد یا مقدار تازه برمی‌گرداند.
// تغییر در حافظه فوراً (sync) اعمال می‌شود؛ promise وقتی تمام می‌شود که روی دیسک نوشته شده باشد.
export function updateJSON(name, fallback, fn) {
  if (typeof fallback === 'function' && fn === undefined) [fn, fallback] = [fallback, undefined];
  const current = readJSONSync(name, fallback);
  const result = fn(current);
  const data = result === undefined ? current : result;
  cache.set(name, data);
  return persist(name).then(() => data);
}

// فقط برای تست‌ها
export function _resetStore() {
  cache.clear();
  queues.clear();
}
