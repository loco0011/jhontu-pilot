// jobs-core.js — search URLs, result-page scrapers and filters for LinkedIn / Naukri.
// Shared by the Node tool (require) and the Chrome extension (self.JFJobs).
// scrapeLinkedin / scrapeNaukri / scrollList run INSIDE the results page and must stay self-contained.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JFJobs = api;
})(typeof self !== 'undefined' ? self : this, function () {
  function isRemote(loc) {
    return /^(remote|work from home|wfh)$/i.test(String(loc || '').trim());
  }

  // ---------- search URLs ----------
  function linkedinUrl(cfg, keyword, location, start) {
    const days = Math.max(1, cfg.posted_within_days || 1);
    const remote = isRemote(location);
    // "Remote" = remote jobs anywhere in India
    const q = new URLSearchParams({ keywords: keyword, location: remote ? 'India' : location, f_TPR: 'r' + days * 86400, sortBy: 'DD' });
    if (cfg.linkedin && cfg.linkedin.easy_apply_only) q.set('f_AL', 'true');
    if (cfg.linkedin && cfg.linkedin.experience_levels && cfg.linkedin.experience_levels.length) q.set('f_E', cfg.linkedin.experience_levels.join(','));
    if (cfg.work_mode) q.set('f_WT', cfg.work_mode);
    else if (remote || cfg.remote) q.set('f_WT', '2');
    if (start) q.set('start', String(start));
    return 'https://www.linkedin.com/jobs/search/?' + q.toString();
  }

  function naukriUrl(cfg, keyword, location, pageNo = 1) {
    const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const q = new URLSearchParams();
    if (cfg.experience_years != null) q.set('experience', String(cfg.experience_years));
    if (cfg.posted_within_days) q.set('jobAge', String(cfg.posted_within_days));
    if (isRemote(location)) q.set('wfhType', '2'); // Naukri's work-from-home filter
    const loc = location && !/^india$/i.test(location) && !isRemote(location) ? `-in-${slug(location)}` : '';
    return `https://www.naukri.com/${slug(keyword)}-jobs${loc}${pageNo > 1 ? '-' + pageNo : ''}?${q.toString()}`;
  }

  // ---------- scrapers (run in page) ----------
  // LinkedIn: works for the logged-in and the guest layout — keyed off /jobs/view/<id> links.
  function scrapeLinkedin(includeEvidence = false) {
    const out = new Map();
    const cards = 'li, .base-card, .job-card-container, [data-occludable-job-id], [data-job-id]';
    for (const element of document.querySelectorAll('a[href*="/jobs/view/"], a[href*="currentJobId="], [data-occludable-job-id], [data-job-id]')) {
      const href = element.href || '';
      const id = href.match(/\/jobs\/view\/(?:[^/?]*-)?(\d+)/)?.[1] || href.match(/currentJobId=(\d+)/)?.[1]
        || element.getAttribute('data-occludable-job-id') || element.getAttribute('data-job-id');
      if (!/^\d+$/.test(id) || out.has(id)) continue;
      const card = element.closest(cards) || element.parentElement;
      const lines = (card.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean)
        .filter((l, i, arr) => l !== arr[i - 1] && !/ with verification$/.test(l));
      const text = (card.innerText || '').toLowerCase();
      const pick = selector => card.querySelector(selector)?.innerText.trim();
      const time = card.querySelector('time');
      const age = text.match(/\b(?:\d+\s*(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?|[smhdw])\s+ago|just now|today|yesterday)\b/i);
      if (!lines.length) continue;
      out.set(id, {
        id,
        title: pick('.base-search-card__title, .job-card-list__title strong, .job-card-list__title--link strong') || lines[0] || '',
        company: pick('.base-search-card__subtitle, .artdeco-entity-lockup__subtitle') || lines[1] || '',
        location: pick('.job-search-card__location, .job-card-container__metadata-wrapper, .artdeco-entity-lockup__caption') || lines[2] || '',
        posted: time?.getAttribute('datetime') || age?.[0] || '',
        workMode: lines.find(l => /\b(remote|hybrid|on[ -]?site|work from home)\b/i.test(l)) || '',
        level: lines.find(l => /^(internship|entry level|associate|mid-senior level|director|executive)$/i.test(l)) || '',
        url: `https://www.linkedin.com/jobs/view/${id}/`,
        ...(includeEvidence ? { hiringText: lines.join(' ').slice(0, 3000) } : {}),
        easyApply: /easy apply/.test(text),
        alreadyApplied: /\bapplied\b/.test(text),
      });
    }
    return [...out.values()];
  }

  function scrapeNaukri(includeEvidence = false) {
    const out = new Map();
    for (const a of document.querySelectorAll('a[href*="job-listings"]')) {
      const m = a.href.match(/-(\d{6,})(?:\?|$)/);
      const id = m ? m[1] : a.href.split('?')[0];
      if (out.has(id)) continue;
      const card = a.closest('.srp-jobtuple-wrapper, [class*="jobTuple"], [class*="job-tuple"], article') || a.parentElement;
      const pick = (sel) => ((card.querySelector(sel) || {}).innerText || '').trim();
      const lines = (card.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      out.set(id, {
        id,
        title: pick('a.title') || a.innerText.trim() || lines[0] || '',
        company: pick('[class*="comp-name"]') || lines[1] || '',
        location: pick('.loc-wrap, [class*="locWdth"], [class*="location"]'),
        experience: pick('.exp-wrap, [class*="expwdth" i]'),
        posted: pick('.job-post-day, [class*="job-post-day"], [class*="jobPosted"]') || lines.find(l => /ago$|^today$|^yesterday$/i.test(l)) || '',
        workMode: lines.find(l => /\b(remote|hybrid|on[ -]?site|work from (office|home))\b/i.test(l)) || '',
        url: a.href.split('?')[0],
        ...(includeEvidence ? { hiringText: lines.join(' ').slice(0, 3000) } : {}),
        easyApply: false,
        alreadyApplied: /\bapplied\b/i.test(card.innerText || ''),
      });
    }
    return [...out.values()];
  }

  // one scroll step; logged-in LinkedIn scrolls the left list, not the window
  function scrollList() {
    const list = document.querySelector('.jobs-search-results-list, .scaffold-layout__list > div, .scaffold-layout__list');
    if (list) list.scrollBy(0, 1200);
    window.scrollBy(0, 1200);
  }

  // ---------- filters ----------
  // Whole-word match, so excluding "java" doesn't drop "JavaScript Developer".
  function hasWord(text, word) {
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(text);
  }

  // "India" (or empty) accepts anything; a city accepts that city, remote, or an unknown location.
  function locationOk(jobLoc, searchLoc) {
    const l = String(jobLoc || '').toLowerCase();
    const s = String(searchLoc || '').toLowerCase();
    if (!l || !s || s === 'india') return true;
    if (isRemote(s)) return /remote|work from home|wfh|anywhere/.test(l);
    const aliases = { kolkata: ['kolkata', 'calcutta'], bengaluru: ['bengaluru', 'bangalore'], gurugram: ['gurugram', 'gurgaon'] };
    return (aliases[s] || [s]).some((a) => l.includes(a)) || /remote|work from home|anywhere/.test(l);
  }

  // Why a scraped job should NOT be queued (or null to queue it).
  function filterReason(cfg, job, location) {
    const t = String(job.title || '').toLowerCase();
    const c = String(job.company || '').toLowerCase();
    const exTitle = (cfg.exclude_title_words || []).map((w) => String(w).toLowerCase());
    const exCo = (cfg.exclude_companies || []).map((w) => String(w).toLowerCase());
    const inTitle = (cfg.include_title_words || []).map((w) => String(w).toLowerCase());
    if (job.alreadyApplied) return 'already applied';
    if (exTitle.find((w) => hasWord(t, w))) return 'title filter';
    if (exCo.find((w) => c.includes(w))) return 'company filter';
    if (inTitle.length && !inTitle.some((w) => t.includes(w))) return 'title not relevant';
    // Remote searches keep only cards that say remote: logged-out LinkedIn ignores its own
    // remote filter (f_WT=2), while logged-in cards read "India (Remote)".
    if (cfg.strict_location && !locationOk(job.location, location)) return 'other location';
    return null;
  }

  // Kolkata or remote -> kolkata_or_remote CTC, anything else -> other_state.
  function ctcForJob(job, unknown = 'other_state') {
    if (/kolkata|calcutta|remote|work from home|\bwfh\b/i.test([job?.location, job?.workMode].join(' '))) return 'kolkata_or_remote';
    if (job?.location && !/^(india|worldwide)$/i.test(job.location.trim())) return 'other_state';
    if (!job?.searchLocation || /^(india|worldwide)$/i.test(job.searchLocation)) return unknown;
    return /kolkata|calcutta|remote/i.test(job.searchLocation) ? 'kolkata_or_remote' : 'other_state';
  }

  return { isRemote, linkedinUrl, naukriUrl, scrapeLinkedin, scrapeNaukri, scrollList, hasWord, locationOk, filterReason, ctcForJob };
});
