const $ = id => document.getElementById(id);
const send = async msg => {
  const res = await chrome.runtime.sendMessage(msg);
  if (res?.error) throw Error(res.error);
  return res;
};
let tabId;
const checked = id => [...$(id).querySelectorAll('input:checked')].map(input => input.value);
function options(id, type, choices, selected) {
  for (const [value, caption] of choices) {
    const input = document.createElement('input');
    input.name = id;
    input.type = type;
    input.value = value;
    input.checked = selected.includes(String(value));
    const label = document.createElement('label');
    label.append(input, caption);
    $(id).append(label);
  }
}
function selection() {
  return { sites: checked('sites'), roles: checked('roles'), locations: checked('locations'), days: Number(checked('days')[0]), years: checked('years')[0], mode: checked('mode')[0] };
}
function render(run) {
  const active = run?.status === 'Searching';
  $('status').textContent = run ? describeSearch(run) : '';
  $('start').hidden = active;
  $('stop').hidden = !active;
  $('progress').hidden = !active;
  for (const el of $('filters').querySelectorAll('input,select')) el.disabled = active;
}
async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab.id;
  const { run, draft } = await chrome.storage.local.get(['run','draft']);
  const f = JobFilters.restore((run?.status === 'Searching' ? run.filters : draft) || run?.filters);
  const pairs = values => values.map(v => [v, v]);
  options('sites', 'checkbox', JobFilters.sites.map(s => [s, s === 'google' ? 'Google · company career pages' : Platforms.names[s]]), f.sites);
  options('roles', 'checkbox', pairs(Object.keys(JobFilters.roles)), f.roles);
  options('locations', 'checkbox', JobFilters.locations.map(v => [v, v === 'International' ? 'International · worldwide remote, hires from India' : v]), f.locations);
  options('years', 'radio', Object.keys(JobFilters.ranges).map(v => [v, v === 'Any experience' ? 'Any' : v.replace(' years', '')]), [f.years]);
  options('days', 'radio', [[1,'Today'], [3,'Last 3 days'], [7,'Last 7 days']], [String(f.days)]);
  options('mode', 'radio', pairs(JobFilters.modes), [f.mode]);
  $('filters').onchange = () => {
    $('filterError').textContent = '';
    $('updateExtension').hidden = true;
    chrome.storage.local.set({ draft: selection() });
  };
  $('filters').onsubmit = async e => {
    e.preventDefault();
    $('start').disabled = true;
    $('filterError').textContent = '';
    try {
      const filters = JobFilters.validate(selection());
      await chrome.storage.local.set({ draft: filters });
      const reply = await send({ type: 'startFilteredSearch', filters });
      // Older workers acknowledge unknown messages without starting a search.
      if (!reply?.accepted) {
        $('filterError').textContent = 'Your filters are saved. Reload Jhontu-pilot in Chrome, then click Find jobs again.';
        $('updateExtension').hidden = false;
      }
    } catch (err) {
      $('filterError').textContent = err.message;
    } finally {
      $('start').disabled = false;
    }
  };
  $('updateExtension').onclick = () => chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
  $('stop').onclick = () => send({ type: 'stop' }).catch(err => $('status').textContent = err.message);
  $('results').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('jobs.html') });
  $('fill').onclick = async () => {
    $('fill').disabled = true; $('feedback').textContent = 'Filling the open form…';
    try { $('feedback').textContent = (await send({ type: 'fill', tabId })).message; }
    catch (err) { $('feedback').textContent = err.message; }
    finally { $('fill').disabled = false; }
  };
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.run) render(ch.run.newValue); });
  render((await chrome.storage.local.get('run')).run);
}
init().catch(err => $('feedback').textContent = err.message);
