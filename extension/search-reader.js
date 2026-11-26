(async () => {
  const step = await chrome.runtime.sendMessage({ type: 'searchStep' }).catch(() => null);
  if (!step?.token) return;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const { site, token } = step;
  const blocked = () => /\/(?:authwall|checkpoint|login|uas\/login|signup|signin|sign-in|sorry)\b/i.test(location.pathname)
    || location.hostname === 'consent.google.com'
    || /access denied|security verification|just a moment|verify you are human|additional verification|captcha/i.test(document.title);
  const indexSearch = site === 'google';
  const scrape = site === 'linkedin' ? JFJobs.scrapeLinkedin : site === 'naukri' ? JFJobs.scrapeNaukri : () => readBoard(site, indexSearch);
  const found = new Map();
  for (let i = 0; i < 24 && !blocked(); i++) {
    for (const job of scrape(true)) found.set(job.id, job);
    if (found.size) {
      JFJobs.scrollList();
      if (i >= 6) break;
    }
    await pause(800);
  }
  // Logged-in LinkedIn renders only the cards near the viewport (and few or none in a
  // background tab). Keep the IDs of unrendered cards and read their public details instead.
  if (site === 'linkedin') for (const el of document.querySelectorAll('[data-occludable-job-id], [data-job-id]')) {
    const id = el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id');
    if (/^\d+$/.test(id) && !found.has(id)) found.set(id, { id, title: '', url: 'https://www.linkedin.com/jobs/view/' + id + '/', hiringText: '' });
  }
  const items = [...found.values()];
  for (const job of items) if (job.posting) {
    applyPosting(job, job.posting, null);
    delete job.posting;
  }
  const numeric = Boolean(JobFilters.ranges[step.years]);
  const candidates = items.filter(job => {
    job.experience ||= JobFilters.experience(job.title)?.[0] || requirement(job.hiringText);
    return indexSearch || !job.posted || !job.location || !step.roles.some(role => JobFilters.roles[role].test(job.title)) || (numeric && !job.experience) || step.international;
  }).sort((a, b) => Number(step.roles.some(r => JobFilters.roles[r].test(b.title))) -
    Number(step.roles.some(r => JobFilters.roles[r].test(a.title)))).slice(0, site === 'linkedin' ? 30 : 25);
  // Listing pages may publish eligibility and years only in the description or JobPosting data.
  async function readDetail(job) {
    try {
      const url = new URL(job.url);
      let html;
      if (indexSearch) {
        html = (await chrome.runtime.sendMessage({ type: 'listingHtml', token, url: job.url }))?.html;
      } else if (site === 'linkedin') {
        // The logged-in /jobs/view page is built by script, so its HTML carries no job details.
        // LinkedIn's public job card has the title, location, posting age, level and description.
        const response = await fetch(location.origin + '/jobs-guest/jobs/api/jobPosting/' + job.id, { credentials: 'omit', signal: AbortSignal.timeout(4500) });
        if (!response.ok) return;
        html = await response.text();
      } else {
        if (url.origin !== location.origin) return;
        const response = await fetch(url, { signal: AbortSignal.timeout(4500) });
        if (!response.ok) return;
        html = await response.text();
      }
      if (!html) return;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const postings = listingNodes(doc).filter(n => [n['@type']].flat().includes('JobPosting'));
      const data = postings.length === 1 ? postings[0] : postings.find(n => Platforms.listing(site, n.url) === job.url);
      if (!data && (indexSearch || !doc.querySelector('.top-card-layout, .jobs-unified-top-card, #jobDescriptionText, .show-more-less-html__markup, [class*="job-desc"]'))) return;
      applyPosting(job, data, doc);
    } catch { /* Use the visible card when detail metadata is unavailable. */ }
  }
  function applyPosting(job, data, doc) {
    const until = data?.validThrough;
    if (until && Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(until) ? until + 'T23:59:59.999' : until) < Date.now()) { job.closed = true; return; }
    job.title = data?.title || doc?.querySelector('.top-card-layout__title, h1')?.textContent.trim() || job.title;
    job.company = data?.hiringOrganization?.name || doc?.querySelector('.topcard__org-name-link')?.textContent.trim() || job.company;
    // Card locations such as "India (Remote)" carry the work mode; keep it when the detail replaces the location.
    job.workMode ||= String(job.location || '').match(/\b(?:remote|hybrid|on[ -]?site)\b/i)?.[0] || '';
    const seniority = [...(doc?.querySelectorAll('.description__job-criteria-item') || [])]
      .find(item => /seniority level/i.test(item.querySelector('h3')?.textContent || ''));
    const level = seniority?.querySelector('.description__job-criteria-text')?.textContent.trim();
    if (level && !/not applicable/i.test(level)) job.level = level;
    const header = doc?.querySelector('.top-card-layout, .jobs-unified-top-card, .job-details-jobs-unified-top-card__primary-description-container');
    const posted = doc?.querySelector('[itemprop="datePosted"]');
    job.posted = data?.datePosted || posted?.getAttribute('content') || posted?.getAttribute('datetime') ||
      header?.querySelector('time[datetime]')?.getAttribute('datetime') ||
      header?.textContent.match(/\b(?:\d+\s*(?:minutes?|hours?|days?|weeks?|months?)\s+ago|today|yesterday|just now)\b/i)?.[0] || job.posted;
    job.location = header?.querySelector('.topcard__flavor.topcard__flavor--bullet')?.textContent.trim() ||
      doc?.querySelector('[data-testid="inlineHeader-companyLocation"], [data-testid="job-location"]')?.textContent.trim() || job.location;
    const addresses = [data?.jobLocation || []].flat().map(place => {
      const addr = place?.address;
      const country = addr?.addressCountry?.name || addr?.addressCountry;
      return [addr?.addressLocality, addr?.addressRegion, /^(IN|IND)$/i.test(country) ? 'India' : country].filter(Boolean).join(', ');
    }).filter(Boolean);
    if (addresses.length) job.location = addresses.join(' / ');
    const description = data?.description
      ? new DOMParser().parseFromString(data.description, 'text/html').body.textContent
      : doc?.querySelector('.show-more-less-html__markup, .jobs-description__content, #jobDescriptionText, .styles_JDC__dang-inner-html__h0K4t, [class*="job-desc"]')?.textContent;
    if (description) job.hiringText += ' ' + description.replace(/\s+/g, ' ').slice(0, 15000);
    const months = data?.experienceRequirements?.monthsOfExperience;
    const structured = data?.experienceRequirements;
    const years = typeof structured === 'string' ? JobFilters.experience(structured)?.[0] : '';
    if (months != null && /^\d+(?:\.\d+)?$/.test(String(months))) job.experience = (Number(months) / 12) + ' years';
    else job.experience = years || job.experience || requirement(description);
    const asList = v => Array.isArray(v) ? v : v ? [v] : [];
    const eligible = asList(data?.applicantLocationRequirements).map(x => x.name || x.addressCountry || x);
    if (eligible.length) {
      job.eligibleCountries = eligible.filter(x => typeof x === 'string');
      job.acceptsIndia = eligible.some(v => /^(IN|India)$/i.test(v));
    }
    if (data?.jobLocation) job.foreignLocation = asList(data?.jobLocation).some(v => {
      const country = v.address?.addressCountry;
      const name = typeof country === 'string' ? country : country?.name;
      return name && !/^(IN|IND|India)$/i.test(name);
    });
    if (data?.jobLocationType === 'TELECOMMUTE') {
      job.workMode = 'Remote';
      if (job.acceptsIndia && !job.location?.includes('India')) job.location = [job.location, 'Remote from India'].filter(Boolean).join(' · ');
    }
  }
  function requirement(text) {
    const labelled = String(text || '').match(/\bexperience(?: required)?\s*[:–-]\s*(\d+(?:\.\d+)?\s*(?:(?:[-–—]|to)\s*\d+(?:\.\d+)?)?\+?\s*(?:years?|yrs?))\b/i);
    if (labelled) return labelled[1];
    const phrase = String(text || '').match(/\b\d+(?:\.\d+)?\s*(?:(?:[-–—]|to)\s*\d+(?:\.\d+)?)?\s*\+?\s*(?:years?|yrs?)\s+(?:(?:of|relevant|professional|commercial|development|work|industry|software)\s+){0,5}experience\b/i);
    return phrase?.[0] || '';
  }
  for (let i = 0; i < candidates.length; i += 4) await Promise.all(candidates.slice(i, i + 4).map(readDetail));
  // LinkedIn already applied the work-mode filter in the search URL; use it when a listing states none.
  if (site === 'linkedin' && step.mode) for (const job of items)
    if (!/\b(?:remote|hybrid|on[ -]?site|work from home)\b/i.test([job.workMode, job.location].join(' '))) job.workMode = step.mode;
  const readable = items.filter(j => !j.closed && j.posted && j.title && (j.location || j.workMode || step.international));
  let issue;
  if (!items.length && !/no (?:matching )?(?:jobs|results)|0 results|did not match any documents/i.test(document.body.innerText)) {
    issue = Platforms.names[site] + ' returned no readable listings.';
  } else if (items.length && !readable.length) {
    issue = Platforms.names[site] + ' returned no listings with verifiable posting details.';
  }
  await chrome.runtime.sendMessage({ type: 'searchResult', token, items: items.filter(j => !j.closed), issue, blocked: blocked() });
})().catch(() => {});
