// jobs.js — the "Jobs found" page: every job the search queued, with its status and actions.
const STATUSES = [
  ['new', 'To apply'],
  ['applied', 'Applied'],
  ['skipped', 'Skipped'],
];
const HINTS = {
  new: 'Open a listing, then use Fill this form from the toolbar on the application page.',
  applied: 'Jobs you marked as applied.',
  skipped: 'Jobs you skipped. Move one back to "To apply" if you change your mind.',
};
let state = { tab: 'new', q: '', site: '' };
let jobs = [];

const $ = (id) => document.getElementById(id);
function el(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') n.textContent = v;
    else if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const c of kids) if (c) n.appendChild(c);
  return n;
}
const send = (msg) => chrome.runtime.sendMessage(msg);
const ago = (iso) => {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

function renderTabs() {
  const counts = {};
  for (const j of jobs) {
    const status = j.status === 'opened' ? 'new' : j.status;
    counts[status] = (counts[status] || 0) + 1;
  }
  $('tabs').textContent = '';
  for (const [key, label] of STATUSES) {
    $('tabs').appendChild(el('button', {
      class: 'tab', 'aria-pressed': String(state.tab === key),
      onclick: () => { state.tab = key; render(); },
    }, [el('span', { text: label }), el('span', { class: 'n', text: String(counts[key] || 0) })]));
  }
}

function render() {
  renderTabs();
  $('hint').textContent = HINTS[state.tab];
  const q = state.q.toLowerCase();
  const rows = jobs
    .filter((j) => j.status === state.tab || (state.tab === 'new' && j.status === 'opened'))
    .filter((j) => !state.site || j.site === state.site)
    .filter((j) => !q || `${j.title} ${j.company} ${j.location} ${j.keyword}`.toLowerCase().includes(q));

  const list = $('list');
  list.textContent = '';
  if (!rows.length) {
    list.appendChild(el('div', { class: 'empty', text: jobs.length ? 'Nothing here.' : 'No matching jobs yet. Check search progress above.' }));
    return;
  }
  const tbody = el('tbody');
  for (const j of rows) {
    const actions = el('div', { class: 'actions' });
    if (j.status === 'new' || j.status === 'opened') {
      actions.appendChild(el('a', { class: 'btn small primary', href: j.url, target: '_blank', rel: 'noopener', text: 'Open listing ↗', onclick: e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        send({ type: 'openJob', key: j.key });
      } }));
      actions.appendChild(el('button', { class: 'btn small', text: 'I applied ✓', onclick: () => send({ type: 'setJob', key: j.key, status: 'applied' }) }));
      actions.appendChild(el('button', { class: 'btn small', text: 'Skip', onclick: () => send({ type: 'setJob', key: j.key, status: 'skipped' }) }));
    } else {
      actions.appendChild(el('button', { class: 'btn small', text: 'Move to "To apply"', onclick: () => send({ type: 'setJob', key: j.key, status: 'new' }) }));
      if (j.status === 'applied') actions.appendChild(el('a', { class: 'btn small', href: j.url, target: '_blank', rel: 'noopener', text: 'View' }));
    }
    tbody.appendChild(el('tr', {}, [
      el('td', { class: 'title' }, [
        el('a', { href: j.url, target: '_blank', rel: 'noopener', text: j.title || '(no title)' }),
        el('div', { class: 'sub', text: `found via "${j.keyword}" · ${ago(j.found)}` }),
      ]),
      el('td', {}, [el('div', { text: j.company || '' }), el('div', { class: 'sub', text: j.location || j.searchLocation || '' })]),
      el('td', {}, [el('span', { class: 'pill s-' + j.status, text: Platforms.names[j.site] || j.site })]),
      el('td', { class: 'sub', text: [j.posted, j.experience || j.level].filter(Boolean).join(' · ') }),
      el('td', {}, [actions]),
    ]));
  }
  list.appendChild(el('table', {}, [
    el('thead', {}, [el('tr', {}, ['Job', 'Company / location', 'Site', 'Details', ''].map((h) => el('th', { text: h })))]),
    tbody,
  ]));
}

async function load() {
  const { jobs: all = [], run } = await chrome.storage.local.get(['jobs','run']);
  const byKey = new Map(all.map(j => [j.key, j]));
  jobs = (run?.keys || []).map(key => byKey.get(key)).filter(Boolean);
  $('status').textContent = describeSearch(run);
  render();
}
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.jobs || ch.run)) load(); });
for (const [id, name] of Object.entries(Platforms.names)) $('site').add(new Option(name, id));
$('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('site').addEventListener('change', (e) => { state.site = e.target.value; render(); });
// download the fields the filler could not match (to extend mappings.yaml)
$('unmatched').addEventListener('click', async () => {
  const { unmatched = [] } = await chrome.storage.local.get('unmatched');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(unmatched, null, 2)], { type: 'application/json' }));
  a.download = 'unmatched.json';
  a.click();
});
load();
