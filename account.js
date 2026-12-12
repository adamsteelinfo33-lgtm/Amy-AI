// حساب کاربری در صفحه‌ی اصلی Amifit: دکمه‌ی 👤 در بالای صفحه و همگام‌سازی حافظه (🧠) با حساب.
// بعد از اسکریپت اصلی index.html بارگذاری می‌شود و از window.amifitMemory (get/set) استفاده می‌کند.
(() => {
  const isFa = () => (document.documentElement.lang || 'fa') === 'fa';
  const label = (user) => (user ? '👤 ' + (user.name || user.email).split(' ')[0] : isFa() ? '👤 ورود' : '👤 Sign in');

  const btn = document.createElement('a');
  btn.className = 'icon-btn';
  btn.id = 'accountBtn';
  btn.href = '/login';
  btn.style.cssText = 'text-decoration:none;display:inline-flex;align-items:center;white-space:nowrap';
  btn.textContent = label(null);
  const anchor = document.getElementById('historyBtn');
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(btn, anchor);

  window.amifitUser = null;

  // ---------- همگام‌سازی حافظه ----------
  const uniq = (arr) => [...new Set((arr || []).filter((x) => typeof x === 'string' && x.trim()))];
  const mem = () => window.amifitMemory;
  let lastSynced = '';
  const snap = (m) => JSON.stringify({ facts: m.facts || [], rules: m.rules || [] });

  async function pushMemory() {
    if (!window.amifitUser || !mem()) return;
    const snapshot = snap(mem().get());
    if (snapshot === lastSynced) return;
    try {
      const res = await fetch('/api/auth/data', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, keepalive: true,
        body: JSON.stringify({ data: { memory: JSON.parse(snapshot) } }),
      });
      if (res.ok) lastSynced = snapshot;
    } catch {}
  }

  async function pullMemory() {
    if (!mem()) return;
    try {
      const res = await fetch('/api/auth/data', { cache: 'no-store' });
      if (!res.ok) return;
      const remote = (await res.json()).data?.memory;
      if (remote) {
        // حافظه‌ی این دستگاه و حافظه‌ی حساب با هم یکی می‌شوند (چیزی پاک نمی‌شود)
        const local = mem().get();
        mem().set({
          ...local,
          facts: uniq([...(remote.facts || []), ...(local.facts || [])]),
          rules: uniq([...(remote.rules || []), ...(local.rules || [])]),
        });
        lastSynced = snap(remote);
      }
      await pushMemory();
    } catch {}
  }

  (async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      if (!res.ok) return;
      const { user, config } = await res.json();
      if (user?.blocked) { btn.textContent = '⛔'; btn.title = isFa() ? 'حساب شما مسدود شده است' : 'Your account is blocked'; return; }
      window.amifitUser = user || null;
      btn.textContent = label(user);
      btn.title = user ? user.email : '';
      // صاحب برنامه که قبلاً /?owner=رمز را باز کرده، با همین حساب مدیر می‌شود
      const ownerCode = localStorage.getItem('amy.owner');
      if (user && user.role !== 'admin' && ownerCode) {
        const r = await fetch('/api/auth/claim-owner', { method: 'POST', headers: { 'content-type': 'application/json', 'x-amy-owner': ownerCode }, body: '{}' });
        if (r.ok) window.amifitUser = (await r.json()).user;
      }
      if (user) {
        await pullMemory();
        setInterval(pushMemory, 15000);
        addEventListener('pagehide', pushMemory);
        document.addEventListener('visibilitychange', () => { if (document.hidden) pushMemory(); });
      } else if (config?.required) {
        location.href = '/login';
      }
    } catch {}
  })();
})();
