// به ادیتور خبر می‌دهد که داخل اپ دسکتاپ اجرا می‌شود (فعلاً فقط برای نمایش).
const { contextBridge } = require('electron');
contextBridge.exposeInMainWorld('amifitNative', { platform: process.platform, shell: 'desktop' });
