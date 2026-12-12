// پوسته دسکتاپ Amifit (ویندوز، مک، لینوکس): سایت زنده amifitai.com را در یک پنجره مستقل باز می‌کند.
// هر تغییری که روی سایت منتشر شود، همان لحظه اینجا هم دیده می‌شود و نیازی به نصب دوباره نیست.
const { app, BrowserWindow, shell, session, dialog, systemPreferences } = require('electron');
const path = require('node:path');

const APP_URL = 'https://amifitai.com/';
const VERSION_URL = 'https://amifitai.com/apps/version.json';

const isOurSite = (url) => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && (hostname === 'amifitai.com' || hostname.endsWith('.amifitai.com'));
  } catch { return false; }
};

let win = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(start);
}

function start() {
  // اجازه میکروفون، اعلان و کلیپ‌بورد فقط برای سایت خود Amifit
  const allowed = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'clipboard-read', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (!allowed.has(permission) || !isOurSite(details.requestingUrl || wc.getURL())) return callback(false);
    if (permission === 'media' && process.platform === 'darwin') {
      const ok = await systemPreferences.askForMediaAccess('microphone').catch(() => false);
      return callback(ok);
    }
    callback(true);
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => allowed.has(permission) && isOurSite(origin));
  session.defaultSession.setUserAgent(`${session.defaultSession.getUserAgent()} AmifitApp/${app.getVersion()} (desktop)`);

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  setTimeout(checkForNewVersion, 5000);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 780,
    minWidth: 360,
    minHeight: 500,
    title: 'Amifit',
    backgroundColor: '#f6f5fb',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });

  // لینک‌های بیرونی در مرورگر اصلی باز شوند، نه داخل اپ
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOurSite(url)) win.loadURL(url).catch(() => {});
    else if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.includes('amifit-open-in-browser')) { e.preventDefault(); return shell.openExternal(APP_URL); }
    if (!isOurSite(url) && !url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); }
  });
  win.webContents.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = لغو شده، خطا نیست
    console.error(`load failed ${code} ${desc} ${url}`);
    // بعضی وقت‌ها یک پروکسی/VPN خاموش‌شده هنوز در تنظیمات ویندوز مانده و Electron را از اینترنت جدا می‌کند.
    // یک بار بدون پروکسی امتحان می‌کنیم؛ اگر باز نشد، دوباره به تنظیمات سیستم برمی‌گردیم.
    if (proxyMode === 'system') {
      setProxy('direct').then(() => win && win.loadURL(APP_URL).catch(() => {}));
    } else {
      setProxy('system').then(() => showOffline(code, desc));
    }
  });
  win.on('closed', () => { win = null; });

  win.loadURL(APP_URL).catch(() => {});
}

let proxyMode = 'system';

function setProxy(mode) {
  proxyMode = mode;
  return session.defaultSession.setProxy({ mode }).catch(() => {});
}

function showOffline(code, desc) {
  if (!win) return;
  win.loadFile(path.join(__dirname, 'offline.html'), { query: { code: String(code), desc: String(desc || '') } });
}


const newer = (a, b) => {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

// محتوای اپ همیشه از سایت می‌آید. این فقط وقتی خود پوسته اپ نسخه جدید داشته باشد خبر می‌دهد.
async function checkForNewVersion() {
  try {
    const res = await fetch(VERSION_URL, { cache: 'no-store' });
    if (!res.ok) return;
    const info = await res.json();
    if (!info.version || !newer(info.version, app.getVersion()) || !win) return;
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      title: 'Amifit',
      message: 'نسخه جدید اپ Amifit آماده است',
      detail: info.notes || '',
      buttons: ['دانلود', 'بعداً'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) shell.openExternal(info.download || 'https://amifitai.com/download');
  } catch {}
}
