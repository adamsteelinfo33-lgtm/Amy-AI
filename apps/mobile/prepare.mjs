// تنظیمات اپ موبایل را از app.config.json می‌سازد.
// اپ همیشه نسخه‌ی آنلاین ادیتور را باز می‌کند، پس با هر به‌روزرسانی سایت، اپ هم به‌روز است.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../app.config.json', import.meta.url)));
const url = process.env.AMIFIT_URL || cfg.url;
const host = new URL(url).hostname;
const root = host.replace(/^www\./, '');

const capConfig = {
  appId: cfg.appId,
  appName: cfg.name,
  webDir: 'www',
  backgroundColor: '#0e1016',
  server: {
    url,
    androidScheme: 'https',
    errorPath: 'index.html',
    allowNavigation: [root, `*.${root}`],
  },
  android: { allowMixedContent: false },
  ios: { contentInset: 'never', limitsNavigationsToAppBoundDomains: false },
};
writeFileSync(new URL('./capacitor.config.json', import.meta.url), JSON.stringify(capConfig, null, 2) + '\n');

mkdirSync(new URL('./www', import.meta.url), { recursive: true });
const offline = readFileSync(new URL('../offline.html', import.meta.url), 'utf8')
  .replace('<script>', `<script>window.AMIFIT_URL=${JSON.stringify(url)};`);
writeFileSync(new URL('./www/index.html', import.meta.url), offline);

mkdirSync(new URL('./assets', import.meta.url), { recursive: true });
copyFileSync(new URL('../assets/icon.png', import.meta.url), new URL('./assets/icon-only.png', import.meta.url));
copyFileSync(new URL('../assets/splash.png', import.meta.url), new URL('./assets/splash.png', import.meta.url));
copyFileSync(new URL('../assets/splash.png', import.meta.url), new URL('./assets/splash-dark.png', import.meta.url));

console.log(`Amifit Video → ${url}`);
