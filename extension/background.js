importScripts('config.js', 'core/jobs-core.js', 'search-filters.js', 'platforms.js');
const local = chrome.storage.local;
const cfg = self.JF_CONFIG.search;
const J = self.JFJobs;
const SEARCH_LIMIT = 40;
const DRY_SEARCH_LIMIT = 3;
const GROUP_TITLE = 'Jhontu-pilot';
const alarm = 'filteredSearchTimeout';
let chain = Promise.resolve();
function serial(fn) {
  const result = chain.then(fn);
  chain = result.catch(() => {});
  return result;
}
function planFor(f) {
  const byUrl = new Map();
  for (const scope of f.locations) {
    if (scope === 'Remote' && ['On-site','Hybrid'].includes(f.mode)) continue;
    const places = scope === 'Other Indian cities' ? (cfg.locations || []).filter(city => !/^(remote|kolkata|calcutta|india)$/i.test(city)) : [scope];
    for (const keyword of f.roles) for (const place of places) for (const site of f.sites) {
      const location = scope === 'International' ? (site === 'linkedin' ? 'Worldwide' : 'India') : place;
      const target = { scope, location, keyword };
      const part = { site, ...target, targets: [target] };
      const url = searchUrl(part, f, 1);
      if (byUrl.has(url)) byUrl.get(url).targets.push(target);
      else byUrl.set(url, part);
    }
  }
  return [...byUrl.values()];
}
function searchUrl(part, f, page) {
  const settings = { ...cfg, posted_within_days: f.days, experience_years: null,
    work_mode: JobFilters.modes.indexOf(f.mode) || null,
    linkedin: { easy_apply_only: false, experience_levels: f.years === 'Internship' ? [1] : [] } };
  return Platforms.urlFor(part, page, f, settings);
}
function pageUrl(run) {
  return searchUrl(run.plan[run.index], run.filters, run.page);
}
async function finish(run, status, changes = {}) {
  run.status = status;
  delete run.pending;
  await local.set({ ...changes, run });
  await chrome.alarms.clear(alarm);
  await chrome.tabs.remove(run.tabId).catch(() => {});
}
async function navigate(run, changes = {}) {
  run.token = crypto.randomUUID();
  run.deadline = Date.now() + 75000;
  await local.set({ ...changes, run });
  await chrome.alarms.create(alarm, { when: run.deadline });
  try { await chrome.tabs.update(run.tabId, { url: pageUrl(run) }); }
  catch { await finish(run, 'Search tab unavailable'); }
}
// Work through one site at a time, in Platforms.names order (LinkedIn, then Naukri, then the
// rest). Each site gets a share of the remaining searches and is left early when it is blocked
// or its last few searches add nothing new. Each result page costs one search.
const SITE_WEIGHT = { linkedin: 3, naukri: 2 };
async function nextSearch(run, changes = {}) {
  const completed = run.plan;
  const done = run.doneSites ||= [];
  const budgets = run.siteBudgets ||= {};
  const blocked = run.blockedSites || [];
  const current = completed.at(-1)?.site;
  if (current && !done.includes(current)) {
    const onSite = completed.filter(p => p.site === current);
    const dry = onSite.length >= DRY_SEARCH_LIMIT && onSite.slice(-DRY_SEARCH_LIMIT).every(p => !p.added);
    if (blocked.includes(current) || onSite.length >= (budgets[current] || Infinity) || dry) done.push(current);
  }
  const candidates = run.pending.filter(p => !done.includes(p.site) && !blocked.includes(p.site));
  if (completed.length >= run.limit || !candidates.length) {
    run.stopReason = completed.length >= run.limit ? 'Reached the ' + run.limit + '-search maximum.' : 'Searched every enabled site.';
    return finish(run, 'Search complete', changes);
  }
  const siteOrder = JobFilters.sites;
  const site = candidates.some(p => p.site === current) ? current : siteOrder.find(s => candidates.some(p => p.site === s));
  if (current && site !== current && !done.includes(current)) done.push(current);
  if (!budgets[site]) {
    const weight = s => SITE_WEIGHT[s] || 1;
    const total = [...new Set(candidates.map(p => p.site))].reduce((n, s) => n + weight(s), 0);
    budgets[site] = Math.max(2, Math.round((run.limit - completed.length) * weight(site) / total));
  }

  // Within the site, cover each role, location scope and city before repeating one.
  const onSite = completed.filter(p => p.site === site);
  const roles = new Set(onSite.map(p => p.keyword));
  const scopes = new Set(onSite.map(p => p.scope));
  const locations = new Set(onSite.map(p => p.location));
  const roleOrder = [...new Set([...(cfg.keywords || []), ...run.filters.roles])];
  const pool = candidates.filter(p => p.site === site).sort((a, b) =>
    Number(roles.has(a.keyword)) - Number(roles.has(b.keyword)) ||
    Number(scopes.has(a.scope)) - Number(scopes.has(b.scope)) ||
    Number(locations.has(a.location)) - Number(locations.has(b.location)) ||
    (b.page || 1) - (a.page || 1) ||
    roleOrder.indexOf(a.keyword) - roleOrder.indexOf(b.keyword)
  );
  const next = pool[0];
  run.pending = candidates.filter(p => p !== next);
  run.index = completed.length;
  run.page = next.page || 1;
  run.pageIds = next.previousIds || [];
  delete next.previousIds;
  completed.push(next);
  await navigate(run, changes);
}
async function start(raw) {
  const { run: current } = await local.get('run');
  if (current?.status === 'Searching') return;
  const filters = JobFilters.validate(raw);
  const plan = planFor(filters);
  if (!plan.length) throw Error('No searches match the selected sites, locations and work mode.');
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  await addToGroup(tab.id);
  await nextSearch({ filters, pending: plan, plan: [], limit: SEARCH_LIMIT, index: 0, tabId: tab.id, status: 'Searching', keys: [], issues: [] });
}
// Keep the search tab and the listings opened from the results in one "Jhontu-pilot" tab group,
// reusing the group in the tab's window when it still exists.
async function addToGroup(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const [existing] = await chrome.tabGroups.query({ windowId: tab.windowId, title: GROUP_TITLE });
    const groupId = await chrome.tabs.group(existing ? { groupId: existing.id, tabIds: [tabId] } : { tabIds: [tabId] });
    if (!existing) await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: 'blue', collapsed: false });
  } catch { /* Grouping is cosmetic; the search works without it. */ }
}
async function advance(run, msg) {
  const part = run.plan[run.index];
  const { jobs = [] } = await local.get('jobs');
  const history = new Map(jobs.map(job => [job.key, job]));
  const keys = new Set(run.keys);
  let added = 0;
  const cap = cfg.max_per_search || 25;
  // Experience is governed by the selected level. Keep configured company and stack exclusions.
  const settings = { ...cfg, strict_location: false, exclude_title_words: (cfg.exclude_title_words || []).filter(w =>
    !/^(intern|internship|trainee|fresher|freshers|principal|staff|director|head|vp|manager|architect|\d+\+)$/.test(w)) };
  const cities = (cfg.locations || []).filter(city => !J.isRemote(city));
  const targets = run.filters.locations.flatMap(scope =>
    (scope === 'Other Indian cities' ? cities.filter(city => !/^(kolkata|calcutta|india)$/i.test(city)) : [scope])
      .map(location => ({ scope, location })));
  const rejected = run.rejected ||= {};
  for (const j of msg.items || []) {
    if (run.pageIds.includes(j.id)) continue;
    run.pageIds.push(j.id);
    const key = part.site + ':' + j.id;
    if (keys.has(key)) continue;
    let reason;
    const target = targets.find(t => {
      const failure = JobFilters.rejection(j, run.filters, t, cities);
      if (!reason || reason === 'location or eligibility') reason = failure;
      return !failure;
    });
    if (target) reason = J.filterReason(settings, j, target.location);
    if (reason) {
      rejected[reason] = (rejected[reason] || 0) + 1;
      continue;
    }
    const previous = history.get(key);
    const status = ['applied', 'opened', 'skipped'].includes(previous?.status) ? previous.status : 'new';
    delete j.hiringText;
    history.set(key, { ...previous, site: part.site, keyword: part.keyword, searchLocation: target.location, ...j, key, status, found: new Date().toISOString() });
    keys.add(key);
    if (status === 'new' || status === 'opened') added++;
  }
  run.keys = [...keys];
  if (msg.issue && !run.issues.includes(msg.issue)) run.issues.push(msg.issue);
  const changes = { jobs: [...history.values()] };
  run.index++;
  if (!run.pending) {
    run.stopReason = 'Start a new search to use the updated search limit.';
    return finish(run, 'Search complete', changes);
  }
  part.added = added;
  if (msg.blocked) (run.blockedSites ||= []).push(part.site);
  if (!msg.blocked && added && run.pageIds.length < cap && run.page < 3 &&
      searchUrl(part, run.filters, run.page + 1) !== searchUrl(part, run.filters, run.page)) {
    run.pending.push({ ...part, page: run.page + 1, previousIds: run.pageIds });
  }
  await nextSearch(run, changes);
}
chrome.alarms.onAlarm.addListener(a => {
  if (a.name === alarm) serial(async () => {
    const { run } = await local.get('run');
    if (run?.status !== 'Searching' || Date.now() < run.deadline) return;
    if (!run.filters.locations) await finish(run, 'Search settings updated. Start a new search.');
    else await advance(run, { issue: Platforms.names[run.plan[run.index].site] + ' timed out.' });
  });
});
chrome.tabs.onRemoved.addListener(id => {
  serial(async () => {
    const { run } = await local.get('run');
    if (run?.status === 'Searching' && run.tabId === id) await finish(run, 'Search stopped');
  });
  chrome.storage.session.remove('job:' + id);
});
async function fill(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:\/\//.test(tab.url || '')) throw Error('Open a web application form first.');
  const target = { tabId, allFrames: true };
  const { jobs = [] } = await local.get('jobs');
  const findListing = url => jobs.find(job => job.url === url?.split('#')[0]);
  let listing = findListing(tab.url);
  const context = (await chrome.storage.session.get('job:' + tabId))['job:' + tabId];
  if (!listing && !context?.title && tab.openerTabId != null) {
    const opener = await chrome.tabs.get(tab.openerTabId).catch(() => null);
    listing = findListing(opener?.url);
  }
  const ctc = listing ? J.ctcForJob(listing, null) : context?.title ? context.ctc : null;
  await chrome.scripting.executeScript({ target, files: ['config.js','core/match-core.js','core/detect-core.js','fill-dom.js','content.js'] });
  await chrome.scripting.insertCSS({ target, css: '[data-jf-state="filled"]{outline:2px solid #16a34a!important}[data-jf-state="empty"]{outline:2px solid #dc2626!important}' });
  const results = await chrome.scripting.executeScript({ target, func: opts => self.__jfFill(opts),
    args: [{ ctc, jobTitle: listing?.title || context?.title || tab.title }] });
  const frames = results.map(r => r.result).filter(Boolean);
  const unmatched = frames.flatMap(r => r.unmatched);
  if (unmatched.length) await serial(async () => {
    const prior = (await local.get('unmatched')).unmatched || [];
    const unique = new Map([...prior, ...unmatched].map(m => [m.url + '|' + m.descriptor, m]));
    await local.set({ unmatched: [...unique.values()] });
  });
  const sum = fn => frames.reduce((n, r) => n + fn(r), 0);
  return { message: frames.length ? 'Filled ' + sum(r => r.stats.filled) + ' · Already filled ' + sum(r => r.stats.prefilled) + ' · Left empty ' + sum(r => r.leftEmpty) : 'No form fields found. Open the application form first.' };
}
async function handle(msg, sender) {
  if (msg.type === 'listingHtml') {
    const { run } = await local.get('run');
    if (run?.status !== 'Searching' || sender.tab?.id !== run.tabId || sender.frameId !== 0 || msg.token !== run.token) return {};
    const site = run.plan[run.index].site;
    if (site !== 'google' || !/^https:\/\/www\.google\.(com|co\.in)\/search\?/.test(sender.url || '') || !Platforms.listing(site, msg.url)) return {};
    const res = await fetch(Platforms.listing(site, msg.url), { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(5000) });
    if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) return {};
    return { html: (await res.text()).slice(0, 1500000) };
  }
  if (msg.type === 'fill') return fill(msg.tabId);
  if (msg.type === 'resume') {
    if (!Object.values(self.JF_CONFIG.profile.resume).includes(msg.name)) return null;
    const res = await fetch(chrome.runtime.getURL('resumes/' + msg.name));
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { name: msg.name, b64: btoa(bin) };
  }
  return serial(async () => {
    if (msg.type === 'startFilteredSearch' || msg.type === 'start') {
      await start(msg.type === 'start' && msg.filters?.level && !msg.filters.years ? JobFilters.restore(msg.filters) : msg.filters);
      return { accepted: true };
    }
    const { run } = await local.get('run');
    if (msg.type === 'setJob' || msg.type === 'openJob') {
      if (!run?.keys.includes(msg.key)) return;
      const { jobs } = await local.get('jobs');
      const job = jobs.find(j => j.key === msg.key);
      if (msg.type === 'openJob') {
        const tab = await chrome.tabs.create({ url: job.url });
        await addToGroup(tab.id);
        await chrome.storage.session.set({ ['job:' + tab.id]: { title: job.title, ctc: J.ctcForJob(job, null) } });
        if (job.status === 'new') job.status = 'opened';
      } else if (['new','skipped','applied'].includes(msg.status)) job.status = msg.status;
      await local.set({ jobs });
      return;
    }
    if (run?.status !== 'Searching') return;
    if (!run.filters.locations) return finish(run, 'Search settings updated. Start a new search to use the location filters.');
    if (msg.type === 'stop') return finish(run, 'Search stopped');
    if (sender.tab?.id !== run.tabId || sender.frameId !== 0) return;
    if (msg.type === 'searchStep') return { token: run.token, site: run.plan[run.index]?.site,
      // The work mode LinkedIn's search URL filters on (f_WT), if any.
      mode: run.filters.mode !== JobFilters.modes[0] ? run.filters.mode : (run.plan[run.index].targets || [run.plan[run.index]]).every(t => t.scope === 'Remote') ? 'Remote' : null,
      international: (run.plan[run.index].targets || [run.plan[run.index]]).some(t => t.scope === 'International'), years: run.filters.years, roles: run.filters.roles };
    if (msg.type === 'searchResult' && msg.token === run.token) {
      if (msg.blocked) msg.issue = Platforms.names[run.plan[run.index].site] + ' requires sign-in or verification.';
      return advance(run, msg);
    }
  });
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then(result => reply(result ?? {}), err => reply({ error: err.message }));
  return true;
});

chrome.runtime.onStartup.addListener(() => serial(async () => {
  const { run } = await local.get('run');
  if (run?.status === 'Searching') {
    await local.set({ run: { ...run, status: 'Search interrupted by browser restart' } });
    await chrome.alarms.clear(alarm);
  }
}));
