// پوسته‌ی دسکتاپ Amifit Video (ویندوز، مک، لینوکس).
// این اپ همیشه نسخه‌ی آنلاین ادیتور را باز می‌کند، پس هر بار سایت به‌روز شود، اپ هم خودکار به‌روز است.
const { app, BrowserWindow, shell, session } = require('electron');
const path = require('node:path');
const config = require('./app.config.json');

const APP_URL = process.env.AMIFIT_URL || config.url;
const APP_ORIGIN = new URL(APP_URL).origin;

if (!app.requestSingleInstanceLock()) app.quit();

let win;
let proxyMode = 'system';

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 360,
    minHeight: 560,
    title: config.name,
    backgroundColor: '#0e1016',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  // لینک‌های بیرونی در مرورگر باز شوند، نه داخل اپ
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(APP_ORIGIN)) shell.openExternal(url);
    else win.loadURL(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(APP_ORIGIN) && !url.startsWith('file:')) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });

  // بدون اینترنت (و بدون نسخه‌ی ذخیره‌شده): صفحه‌ی «دوباره تلاش کنید»
  // اگر یک پروکسی/VPN خاموش‌شده در تنظیمات ویندوز مانده باشد، یک بار بدون پروکسی امتحان می‌کنیم
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return; // -3 = لغو شده
    if (proxyMode === 'system') {
      proxyMode = 'direct';
      session.defaultSession.setProxy({ mode: 'direct' }).catch(() => {}).then(() => win && win.loadURL(url || APP_URL).catch(() => {}));
      return;
    }
    proxyMode = 'system';
    session.defaultSession.setProxy({ mode: 'system' }).catch(() => {}).then(() => {
      if (win) win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: url || APP_URL, code: `${code} ${desc || ''}` } });
    });
  });

  win.loadURL(APP_URL).catch(() => {});
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  // میکروفون فقط برای خود سایت Amifit (برای ضبط صدا در آینده)؛ بقیه‌ی دسترسی‌ها بسته
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    const fromApp = wc.getURL().startsWith(APP_ORIGIN);
    cb(fromApp && ['media', 'clipboard-sanitized-write', 'fullscreen', 'notifications'].includes(permission));
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
