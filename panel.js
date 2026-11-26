// panel.js — a small floating control panel injected into every tab of the Chrome window.
// Buttons call back into Node (exposeBinding); the panel polls a tiny state object once a second.
// It lives in a shadow root, so the form detector (document.querySelectorAll) never sees its buttons.

function panelScript() {
  if (window.top !== window || window.__jfPanel) return;
  window.__jfPanel = true;

  const store = {
    get(k, d) { try { const v = localStorage.getItem('__jf_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('__jf_' + k, JSON.stringify(v)); } catch {} },
  };

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .wrap { position: fixed; z-index: 2147483647; width: 292px; background: #fff; color: #1f2328;
      border: 1px solid #d0d7de; border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.18); font-size: 12px; overflow: hidden; }
    .head { display: flex; align-items: center; gap: 6px; padding: 7px 10px; background: #f6f8fa; border-bottom: 1px solid #d0d7de; cursor: move; user-select: none; }
    .title { font-weight: 600; font-size: 12px; flex: 1; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #1a7f37; }
    .dot.busy { background: #bf8700; animation: pulse 1s infinite; }
    @keyframes pulse { 50% { opacity: .35; } }
    .icon { border: 0; background: transparent; cursor: pointer; font-size: 14px; color: #57606a; padding: 0 2px; line-height: 1; }
    .body { padding: 8px 10px 10px; }
    .sec { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #57606a; margin: 6px 0 4px; }
    .row { display: flex; gap: 5px; flex-wrap: wrap; }
    button.b { flex: 1 1 auto; border: 1px solid #d0d7de; background: #f6f8fa; color: #1f2328; border-radius: 6px;
      padding: 5px 6px; font-size: 12px; cursor: pointer; white-space: nowrap; }
    button.b:hover:not(:disabled) { background: #eaeef2; }
    button.b.primary { background: #1f883d; border-color: #1a7f37; color: #fff; }
    button.b.primary:hover:not(:disabled) { background: #1a7f37; }
    button.b:disabled { opacity: .5; cursor: default; }
    .job { margin-top: 8px; padding: 6px 8px; background: #f6f8fa; border-radius: 6px; line-height: 1.35; }
    .job b { display: block; font-size: 12px; }
    .muted { color: #57606a; }
    .counts { margin-top: 6px; color: #57606a; }
    .log { margin-top: 8px; max-height: 150px; overflow: auto; background: #0d1117; color: #d1d9e0; border-radius: 6px;
      padding: 6px 8px; font: 11px/1.4 ui-monospace, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
    .pill { position: fixed; z-index: 2147483647; right: 16px; bottom: 16px; border: 0; border-radius: 18px; padding: 8px 12px;
      background: #1f883d; color: #fff; font: 600 12px system-ui, sans-serif; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.25); }
    .hint { margin-top: 6px; font-size: 10px; color: #57606a; }
    @media (prefers-color-scheme: dark) {
      .wrap { background: #161b22; color: #e6edf3; border-color: #30363d; }
      .head, .job { background: #0d1117; border-color: #30363d; }
      button.b { background: #21262d; color: #e6edf3; border-color: #30363d; }
      button.b:hover:not(:disabled) { background: #30363d; }
      .muted, .counts, .sec, .icon, .hint { color: #8d96a0; }
    }`;

  function el(tag, attrs = {}, kids = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const c of kids) n.appendChild(c);
    return n;
  }

  function mount() {
    if (!document.body || document.getElementById('__jf_host')) return;
    const host = el('div', { id: '__jf_host' });
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);

    const send = (cmd) => window.__jfCmd(cmd).catch(() => {});
    const buttons = [];
    const btn = (label, cmd, title, cls = '') => {
      const b = el('button', { class: 'b ' + cls, text: label, title, onclick: () => send(cmd) });
      buttons.push(b);
      return b;
    };

    const dot = el('span', { class: 'dot' });
    const jobBox = el('div', { class: 'job' });
    const counts = el('div', { class: 'counts' });
    const log = el('div', { class: 'log' });
    const showLog = store.get('log', true);
    log.style.display = showLog ? 'block' : 'none';

    const wrap = el('div', { class: 'wrap' }, [
      el('div', { class: 'head' }, [
        dot,
        el('span', { class: 'title', text: 'Jhontu-pilot' }),
        el('button', { class: 'icon', text: '≡', title: 'Show / hide log', onclick: () => { const on = log.style.display === 'none'; log.style.display = on ? 'block' : 'none'; store.set('log', on); } }),
        el('button', { class: 'icon', text: '–', title: 'Minimise', onclick: () => setMin(true) }),
      ]),
      el('div', { class: 'body' }, [
        el('div', { class: 'sec', text: 'This page' }),
        el('div', { class: 'row' }, [
          btn('Fill · Kolkata/remote', 'f', 'Fill this page — expected CTC Kolkata / remote (Alt+F)', 'primary'),
          btn('Fill · other state', 'fo', 'Fill this page — expected CTC other state (Alt+O)'),
          btn('Re-scan', 'r', 'Fill fields that are still empty, same CTC as last fill (Alt+R)'),
        ]),
        el('div', { class: 'sec', text: 'Job queue' }),
        el('div', { class: 'row' }, [
          btn('Search', 's', 'Search LinkedIn + Naukri (search.yaml)'),
          btn('Next job', 'n', 'Open the next queued job; LinkedIn: Easy Apply up to Submit (Alt+N)', 'primary'),
          btn('Continue', 'e', 'Continue Easy Apply after fixing red fields (Alt+E)'),
        ]),
        el('div', { class: 'row', style: 'margin-top:5px' }, [
          btn('✓ Applied', 'a', 'Mark the current job as applied'),
          btn('Skip', 'x', 'Skip the current job'),
        ]),
        jobBox,
        counts,
        log,
        el('div', { class: 'hint', text: 'Nothing is ever submitted — you click Submit.' }),
      ]),
    ]);
    const pill = el('button', { class: 'pill', text: 'JP', title: 'Open Jhontu-pilot', onclick: () => setMin(false) });

    // position (draggable by the header)
    const pos = store.get('pos', null);
    const place = (x, y) => {
      x = Math.max(0, Math.min(window.innerWidth - 300, x));
      y = Math.max(0, Math.min(window.innerHeight - 60, y));
      wrap.style.left = x + 'px'; wrap.style.top = y + 'px';
    };
    if (pos) place(pos.x, pos.y); else { wrap.style.right = '16px'; wrap.style.bottom = '16px'; }
    const head = wrap.firstChild;
    head.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      const r = wrap.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      wrap.style.right = 'auto'; wrap.style.bottom = 'auto';
      const move = (ev) => place(ev.clientX - dx, ev.clientY - dy);
      const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); const b = wrap.getBoundingClientRect(); store.set('pos', { x: b.left, y: b.top }); };
      addEventListener('mousemove', move); addEventListener('mouseup', up);
      e.preventDefault();
    });

    function setMin(min) {
      store.set('min', min);
      wrap.style.display = min ? 'none' : 'block';
      pill.style.display = min ? 'block' : 'none';
    }
    root.appendChild(wrap);
    root.appendChild(pill);
    setMin(store.get('min', false));
    document.documentElement.appendChild(host);

    // keyboard shortcuts
    addEventListener('keydown', (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const map = { f: 'f', o: 'fo', r: 'r', n: 'n', e: 'e' };
      const c = map[e.key.toLowerCase()];
      if (c) { e.preventDefault(); send(c); }
    }, true);

    // poll state from Node
    let seq = -1;
    async function poll() {
      if (document.visibilityState !== 'visible' || !document.getElementById('__jf_host')) return;
      let s;
      try { s = await window.__jfState(); } catch { return; }
      if (!s || s.seq === seq) return;
      seq = s.seq;
      dot.className = 'dot' + (s.busy ? ' busy' : '');
      dot.title = s.busy ? 'Working: ' + s.busy : 'Ready';
      for (const b of buttons) b.disabled = !!s.busy;
      jobBox.textContent = '';
      if (s.job) {
        jobBox.appendChild(el('b', { text: s.job.title }));
        jobBox.appendChild(el('span', { class: 'muted', text: `${s.job.company} · ${s.job.location || ''} · ${s.job.site}` }));
        jobBox.appendChild(el('div', { class: 'muted', text: 'Expected CTC: ' + (s.ctc === 'other_state' ? 'other state' : 'Kolkata / remote') }));
        jobBox.style.display = 'block';
      } else jobBox.style.display = 'none';
      const c = s.counts || {};
      counts.textContent = `Queue — new ${c.new || 0} · opened ${c.opened || 0} · applied ${c.applied || 0} · skipped ${c.skipped || 0}`;
      log.textContent = (s.log || []).join('\n');
      log.scrollTop = log.scrollHeight;
    }
    setInterval(poll, 1000);
    poll();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  // some single-page apps replace <body> content; re-mount if our host disappears
  setInterval(() => { if (document.body && !document.getElementById('__jf_host')) mount(); }, 2000);
}

async function installPanel(context, { onCommand, getState }) {
  await context.exposeBinding('__jfCmd', ({ page }, cmd) => { onCommand(String(cmd), page); return true; });
  await context.exposeBinding('__jfState', () => getState());
  await context.addInitScript(panelScript);
  // tabs that were already open before the init script existed
  for (const p of context.pages()) p.evaluate(panelScript).catch(() => {});
}

module.exports = { installPanel };
