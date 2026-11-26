// Read one listing at a time. Do not combine metadata from neighbouring jobs.
function readBoard(site, indexSearch) {
  const jobs = new Map();
  const detailUrl = a => {
    let href;
    try { href = new URL(a.href || a.dataset.href || a.dataset.url, location.href).href; }
    catch { return null; }
    if (indexSearch && a.pathname === '/url' && a.origin === location.origin) {
      const params = new URL(href).searchParams;
      href = params.get('q') || params.get('url');
    }
    return Platforms.listing(site, href);
  };
  const links = indexSearch ? 'a[href]' : 'a[href], [data-href], [data-url]';
  for (const a of document.querySelectorAll(links)) {
    const url = detailUrl(a);
    if (!url || jobs.has(url)) continue;
    if (indexSearch) {
      const title = a.querySelector('h3')?.textContent.trim();
      if (!title) continue;
      // The result snippet is the fallback when the career page publishes no JobPosting data.
      const result = a.closest('.MjjYud, .g, [data-hveid]') || a.parentElement;
      const snippet = result?.innerText.replace(/\s+/g, ' ').slice(0, 1500) || '';
      const age = snippet.match(/\b\d+\s*(?:minutes?|hours?|days?|weeks?)\s+ago\b/i)?.[0];
      const day = snippet.match(/\b(?:[A-Z][a-z]{2} \d{1,2}, \d{4}|\d{1,2} [A-Z][a-z]{2} \d{4})\b/)?.[0];
      const date = day && new Date(day);
      const posted = age || (date && Number.isFinite(+date)
        ? [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-') : '');
      const where = snippet.match(/\b(?:remote|worldwide|anywhere)\b[^.·|]{0,40}/i)?.[0] || '';
      jobs.set(url, { id: url, url, title, posted, location: where, workMode: /\bremote\b/i.test(snippet) && !/\b(?:not|no|non)[ -]remote\b/i.test(snippet) ? 'Remote' : '', hiringText: snippet });
      continue;
    }
    let card = a;
    for (let depth = 0; depth < 8; depth++) {
      const parent = card.parentElement;
      if (!parent || parent.matches('body, main, html') || parent.innerText.length > 20000) break;
      if ([...parent.querySelectorAll(links)].some(link => {
        const other = detailUrl(link);
        return other && other !== url;
      })) break;
      card = parent;
      if (card.matches('article, li, [data-jk], [data-testid="job-card"], .job_seen_beacon, .opportunity')) break;
    }
    const pick = sel => card.querySelector(sel)?.textContent.trim() || '';
    const lines = card.innerText.split('\n').map(s => s.trim()).filter(Boolean);
    const text = lines.join('\n');
    const title = pick('[data-testid="jobTitle"], .jobTitle, [itemprop="title"], .job-title, .jobTitleText') || a.getAttribute('title') || a.innerText.trim() || pick('h2,h3');
    const age = text.match(/\b(?:\d+\s*(?:minutes?|hours?|days?|weeks?|months?|years?|[mhdw])\s+ago|just posted|just now|posted today|yesterday)\b/i);
    const calendar = text.match(/\bposted(?: on)?\s+(\d{1,2} [a-z]{3,9} \d{4})\b/i);
    const date = calendar && new Date(calendar[1]);
    const posted = card.querySelector('time[datetime]')?.getAttribute('datetime') ||
      (date && Number.isFinite(+date) ? [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-') : '') ||
      age?.[0].replace(/just posted/i, 'just now') || lines.find(l => /^today$/i.test(l)) || '';
    const loc = pick('[data-testid="text-location"], [itemprop="jobLocation"], [class*="job-location" i], [class*="jobLocation" i], [class*="location" i]') ||
      lines.find(l => l !== title && l.length < 160 && /\b(remote|India|Kolkata|Calcutta|Bengaluru|Bangalore|Hyderabad|Pune|in office|onsite|worldwide)\b/i.test(l)) || '';
    jobs.set(url, { id: url, url, title, posted, location: loc,
      company: pick('[data-testid="company-name"], [itemprop="hiringOrganization"], [class*="company-name" i], [class*="companyName" i]'),
      experience: JobFilters.experience(text.replace(/\b\d+\s+years?\s+ago\b/gi, ''))?.[0], hiringText: text.slice(0, 4000),
      workMode: lines.find(l => l.length < 120 && /\b(remote|hybrid|on[ -]?site|in office|work from home)\b/i.test(l)) || '' });
  }
  if (!indexSearch) {
    for (const item of listingNodes(document)) {
      const url = Platforms.listing(site, item.url || item['@id']);
      if (!url) continue;
      const job = jobs.get(url) || { id: url, url, hiringText: '' };
      job.title ||= item.title || item.name;
      if ([item['@type']].flat().includes('JobPosting')) job.posting = item;
      jobs.set(url, job);
    }
  }
  return [...jobs.values()];
}
function listingNodes(doc) {
  const nodes = [];
  function collect(node) {
    if (Array.isArray(node)) { node.forEach(collect); return; }
    if (!node || typeof node !== 'object') return;
    nodes.push(node);
    for (const key of ['@graph', 'itemListElement', 'item']) if (node[key]) collect(node[key]);
  }
  for (const tag of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { collect(JSON.parse(tag.textContent)); } catch { /* Ignore invalid structured data. */ }
  }
  return nodes;
}
