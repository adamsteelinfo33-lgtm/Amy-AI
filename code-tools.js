// ابزارهای کد برای جواب‌های Amifit: رنگ‌بندی همه‌ی زبان‌های برنامه‌نویسی، کپی، دانلود و اجرا.
// اجرا کاملاً داخل مرورگر و جدا از صفحه انجام می‌شود (Web Worker یا iframe ایزوله)، پس امن و رایگان است.
(() => {
  const HLJS = 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11';
  const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
  const RUN_TIMEOUT_MS = 15000;

  // نام‌های رایج → نام زبان در highlight.js و پسوند فایل
  const ALIASES = {
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', node: 'javascript', ts: 'typescript', tsx: 'typescript',
    py: 'python', python3: 'python', rb: 'ruby', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', ps: 'powershell',
    ps1: 'powershell', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', 'f#': 'fsharp', kt: 'kotlin', rs: 'rust', golang: 'go',
    yml: 'yaml', md: 'markdown', html: 'xml', htm: 'xml', svg: 'xml', vue: 'xml', objc: 'objectivec', 'objective-c': 'objectivec',
    tex: 'latex', pl: 'perl', ex: 'elixir', exs: 'elixir', hs: 'haskell', ml: 'ocaml', clj: 'clojure', proto: 'protobuf',
    dockerfile: 'dockerfile', docker: 'dockerfile', sol: 'solidity', gd: 'gdscript', jl: 'julia', r: 'r', vb: 'vbnet',
  };
  const EXT = {
    javascript: 'js', typescript: 'ts', python: 'py', ruby: 'rb', bash: 'sh', powershell: 'ps1', cpp: 'cpp', c: 'c',
    csharp: 'cs', fsharp: 'fs', java: 'java', kotlin: 'kt', rust: 'rs', go: 'go', php: 'php', swift: 'swift', dart: 'dart',
    sql: 'sql', yaml: 'yml', json: 'json', markdown: 'md', xml: 'html', css: 'css', scss: 'scss', lua: 'lua', perl: 'pl',
    r: 'r', scala: 'scala', haskell: 'hs', elixir: 'ex', erlang: 'erl', julia: 'jl', matlab: 'm', objectivec: 'm',
    dockerfile: 'Dockerfile', latex: 'tex', ocaml: 'ml', clojure: 'clj', vbnet: 'vb', solidity: 'sol', zig: 'zig',
  };

  const norm = (lang) => {
    const l = (lang || '').toLowerCase().trim();
    return ALIASES[l] || l;
  };

  // ---------- رنگ‌بندی ----------
  let hljsReady = null;
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  function ensureHljs() {
    if (!hljsReady) {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = `${HLJS}/styles/github-dark.min.css`;
      document.head.appendChild(css);
      hljsReady = loadScript(`${HLJS}/highlight.min.js`);
    }
    return hljsReady;
  }
  const langLoads = {};
  async function ensureLang(lang) {
    await ensureHljs();
    if (!lang || window.hljs.getLanguage(lang)) return;
    // زبانی که در بسته‌ی پایه نیست، همان لحظه از CDN بارگیری می‌شود (۱۹۰+ زبان)
    langLoads[lang] ||= loadScript(`${HLJS}/languages/${encodeURIComponent(lang)}.min.js`).catch(() => {});
    await langLoads[lang];
  }
  async function highlight(codeEl, lang) {
    try {
      await ensureLang(lang);
      if (lang && window.hljs.getLanguage(lang)) codeEl.className = `language-${lang}`;
      window.hljs.highlightElement(codeEl);
    } catch { /* بدون رنگ‌بندی نمایش داده می‌شود */ }
  }

  // ---------- اجرای JavaScript ----------
  const JS_WORKER = `
    const fmt = (v) => { try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? String(v); } catch { return String(v); } };
    const out = (kind) => (...a) => postMessage({ kind, text: a.map(fmt).join(' ') });
    console.log = console.info = console.debug = out('out'); console.warn = console.error = out('err');
    onmessage = async (e) => {
      try {
        const AsyncFunction = (async () => {}).constructor;
        await new AsyncFunction(e.data)();
      } catch (err) { postMessage({ kind: 'err', text: String(err && err.stack || err) }); }
      postMessage({ kind: 'done' });
    };`;
  function runJs(code, onLine) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(new Blob([JS_WORKER], { type: 'text/javascript' }));
      const w = new Worker(url);
      const timer = setTimeout(() => { w.terminate(); resolve('timeout'); }, RUN_TIMEOUT_MS);
      w.onmessage = (e) => {
        if (e.data.kind === 'done') { clearTimeout(timer); w.terminate(); URL.revokeObjectURL(url); resolve('ok'); }
        else onLine(e.data.kind, e.data.text);
      };
      w.postMessage(code);
    });
  }

  // ---------- اجرای Python (Pyodide) ----------
  const PY_WORKER = `
    importScripts('${PYODIDE}pyodide.js');
    const ready = loadPyodide({ indexURL: '${PYODIDE}' });
    onmessage = async (e) => {
      const py = await ready;
      postMessage({ kind: 'ready' });
      py.setStdout({ batched: (t) => postMessage({ kind: 'out', text: t }) });
      py.setStderr({ batched: (t) => postMessage({ kind: 'err', text: t }) });
      try {
        await py.loadPackagesFromImports(e.data);
        const r = await py.runPythonAsync(e.data);
        if (r !== undefined && r !== null) postMessage({ kind: 'out', text: String(r) });
      } catch (err) { postMessage({ kind: 'err', text: String(err && err.message || err) }); }
      postMessage({ kind: 'done' });
    };`;
  let pyWorker = null;
  function runPython(code, onLine, onReady) {
    return new Promise((resolve) => {
      if (!pyWorker) pyWorker = new Worker(URL.createObjectURL(new Blob([PY_WORKER], { type: 'text/javascript' })));
      const w = pyWorker;
      let timer = null;
      w.onerror = (e) => { onLine('err', e.message || 'Python failed to load'); pyWorker = null; w.terminate(); resolve('error'); };
      w.onmessage = (e) => {
        const { kind, text } = e.data;
        if (kind === 'ready') {
          onReady();
          // زمان‌سنج از وقتی شروع می‌شود که پایتون آماده است
          timer = setTimeout(() => { w.terminate(); pyWorker = null; resolve('timeout'); }, RUN_TIMEOUT_MS * 2);
        } else if (kind === 'done') { clearTimeout(timer); resolve('ok'); }
        else onLine(kind, text);
      };
      w.postMessage(code);
    });
  }

  // ---------- نوار ابزار هر بلوک کد ----------
  function button(label, onClick) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.onclick = onClick;
    return b;
  }

  window.AmyCode = {
    enhance(container, t) {
      container.querySelectorAll('pre[data-lang]:not([data-enhanced])').forEach((pre) => {
        pre.dataset.enhanced = '1';
        const codeEl = pre.querySelector('code');
        const raw = pre.dataset.lang;
        const lang = norm(raw);
        const getCode = () => codeEl.textContent;

        const wrap = document.createElement('div');
        wrap.className = 'code-block';
        pre.replaceWith(wrap);
        const bar = document.createElement('div');
        bar.className = 'code-bar';
        const name = document.createElement('span');
        name.className = 'code-lang'; name.textContent = raw || 'code';
        bar.appendChild(name);
        const output = document.createElement('div');
        output.className = 'code-output';

        const copyBtn = button(t('code_copy'), async () => {
          try { await navigator.clipboard.writeText(getCode()); } catch {
            const ta = document.createElement('textarea'); ta.value = getCode(); document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
          }
          copyBtn.textContent = t('code_copied'); setTimeout(() => (copyBtn.textContent = t('code_copy')), 1500);
        });
        const dlBtn = button(t('code_download'), () => {
          const ext = EXT[lang] || lang || 'txt';
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([getCode()], { type: 'text/plain' }));
          a.download = ext === 'Dockerfile' ? 'Dockerfile' : `amy-code.${ext}`;
          a.click();
        });
        bar.append(copyBtn, dlBtn);

        const show = () => { output.innerHTML = ''; output.style.display = 'block'; };
        const line = (kind, text) => {
          const d = document.createElement('div'); d.className = kind === 'err' ? 'err' : ''; d.textContent = text;
          output.appendChild(d);
        };
        const finish = (status, runBtn, label) => {
          if (status === 'timeout') line('err', t('code_timeout'));
          if (!output.textContent.trim()) line('out', t('code_no_output'));
          runBtn.disabled = false; runBtn.textContent = label;
        };

        if (lang === 'javascript') {
          const runBtn = button(t('code_run'), async () => {
            show(); runBtn.disabled = true; runBtn.textContent = t('code_running');
            finish(await runJs(getCode(), line), runBtn, t('code_run'));
          });
          bar.appendChild(runBtn);
        } else if (lang === 'python') {
          const runBtn = button(t('code_run'), async () => {
            show(); runBtn.disabled = true; runBtn.textContent = t('code_running');
            const loading = document.createElement('div'); loading.className = 'muted'; loading.textContent = t('code_loading_py');
            if (!pyWorker) output.appendChild(loading);
            finish(await runPython(getCode(), line, () => loading.remove()), runBtn, t('code_run'));
          });
          bar.appendChild(runBtn);
        } else if (lang === 'xml' && /<(html|body|div|script|style|svg|canvas|h1|p)\b/i.test(getCode())) {
          const runBtn = button(t('code_preview'), () => {
            output.innerHTML = ''; output.style.display = 'block'; output.classList.add('preview');
            const f = document.createElement('iframe');
            f.setAttribute('sandbox', 'allow-scripts'); // ایزوله: بدون دسترسی به صفحه‌ی Amifit
            f.srcdoc = getCode();
            output.appendChild(f);
          });
          bar.appendChild(runBtn);
        }

        wrap.append(bar, pre, output);
        highlight(codeEl, lang);
      });
    },
  };
})();
