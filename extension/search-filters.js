// Shared by the toolbar popup and the search worker.
const JobFilters = (() => {
  const roles = {
    'Backend Developer': /\bback[\s-]*end\b/i,
    'Full Stack Developer': /\bfull[\s-]*stack\b/i,
    'Laravel Developer': /\blaravel\b/i,
    'PHP Developer': /\bphp\b/i,
    'Node.js Developer': /\bnode(?:[.\s-]?js)?\b/i,
    'React Developer': /\breact(?:[.\s-]?js)?\b/i,
    'Next.js Developer': /\bnext[.\s-]?js\b/i,
    'MERN Stack Developer': /\bmern\b/i,
  };
  const ranges = { 'Any experience': null, '0–2 years': [0, 2], '2–4 years': [2, 4], '4–6 years': [4, 6], '6+ years': [6, Infinity], Internship: null };
  const locations = ['Remote', 'Kolkata', 'Other Indian cities', 'International'];
  const modes = ['Any mode', 'On-site', 'Remote', 'Hybrid'];
  // Searched one at a time, in this order. Must match the keys of Platforms.names.
  const sites = ['linkedin', 'naukri', 'instahyre', 'wellfound', 'indeed', 'cutshort', 'hirist', 'uplers', 'google'];
  const defaults = { roles: ['Backend Developer', 'Full Stack Developer'], days: 3, years: 'Any experience', locations: locations.slice(0, 3), mode: modes[0], sites };
  function restore(saved = {}) {
    const legacy = { 'Entry level': '0–2 years', Associate: '2–4 years', Internship: 'Internship' };
    const savedRange = String(saved.years || '').trim().replace(/\s*[-–—]\s*/g, '–');
    const keepChoices = (values, allowed, fallback) => Array.isArray(values)
      ? values.filter(value => allowed.includes(value)) : fallback;
    return {
      roles: keepChoices(saved.roles, Object.keys(roles), defaults.roles),
      locations: keepChoices(saved.locations, locations, defaults.locations),
      days: [1, 3, 7].includes(Number(saved.days)) ? Number(saved.days) : defaults.days,
      years: Object.hasOwn(ranges, savedRange) ? savedRange : legacy[saved.level] || defaults.years,
      mode: modes.includes(saved.mode) ? saved.mode : defaults.mode,
      sites: keepChoices(saved.sites, sites, defaults.sites),
    };
  }
  function validate(f) {
    if (!f?.roles?.length || f.roles.some(r => !Object.hasOwn(roles, r))) throw Error('Select at least one role.');
    if (!f.locations?.length || f.locations.some(loc => !locations.includes(loc))) throw Error('Select at least one search location.');
    if (![1, 3, 7].includes(f.days)) throw Error('Select a posting window.');
    if (!Object.hasOwn(ranges, f.years)) throw Error('Select an experience range.');
    if (!modes.includes(f.mode)) throw Error('Select a work mode.');
    if (!f.sites?.length || f.sites.some(site => !sites.includes(site))) throw Error('Select at least one job site.');
    if (f.locations.every(loc => loc === 'Remote') && ['Hybrid','On-site'].includes(f.mode)) throw Error('For a remote-only search, choose Any mode or Remote.');
    return f;
  }
  function posted(value, now) {
    const label = String(value || '').trim().toLowerCase();
    if (/^\d{4}-\d\d-\d\d$/.test(label)) return new Date(label + 'T00:00:00').getTime();
    if (/^\d{4}-\d\d-\d\dT/i.test(label)) return Date.parse(label);
    if (/\b(today|just now|moments? ago)\b/.test(label)) return +now;
    if (/\byesterday\b/.test(label)) return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
    const m = label.match(/\b(\d+)\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?|[smhdw])\s+ago\b/);
    if (!m) return NaN;
    const units = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
    const unit = m[2];
    const duration = unit.startsWith('month') ? 30 * units.d : unit.startsWith('year') ? 365 * units.d : units[unit[0]];
    return +now - Number(m[1]) * duration;
  }
  function experience(text) {
    return String(text || '').match(/\b(?:at least\s+|minimum\s+(?:of\s+)?)?(\d+(?:\.\d+)?)\s*(?:[-–—]|\bto\b)?\s*(?:\d+(?:\.\d+)?)?\s*\+?\s*(?:years?|yrs?)\b/i);
  }
  function modeOf(job) {
    const text = [job.workMode, job.location].join(' ');
    if (/\bhybrid\b/i.test(text)) return 'Hybrid';
    if (/\b(remote|work from home|wfh|telecommute)\b/i.test(text)) return 'Remote';
    if (/\b(on[\s-]?site|in[\s-]office|work from office|wfo)\b/i.test(text)) return 'On-site';
    return '';
  }
  function includesCity(location, city) {
    const aliases = { Kolkata: ['Kolkata', 'Calcutta'], Bengaluru: ['Bengaluru', 'Bangalore'], Gurugram: ['Gurugram', 'Gurgaon'] };
    const words = location.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ');
    return (aliases[city] || [city]).some(name => (' ' + words + ' ').includes(' ' + name.toLowerCase() + ' '));
  }
  function international(job) {
    if (job.eligibleCountries?.length && !job.acceptsIndia) return false;
    const text = [job.location, job.workMode, job.hiringText].join(' ');
    const excludesIndia = /\b(?:except|excluding|outside)\s+India\b|\bnot (?:currently )?(?:hiring|available|accepting applicants) (?:in|from) India\b|\b(?:applicants|candidates) (?:based )?(?:in|from) India (?:are |will be )?(?:not (?:eligible|accepted|considered)|ineligible|excluded)\b/i;
    const limitedRegion = /\b(?:US|USA|UK|Europe|EU|Canada)[ -]only\b|\bmust (?:reside|be (?:based|located|resident)) in (?:the )?(?:US|USA|United States|UK|United Kingdom|EU|Europe|Canada)\b/i;
    if (excludesIndia.test(text) || limitedRegion.test(text)) return false;
    if (job.acceptsIndia && job.eligibleCountries?.some(name => !/^(IN|India)$/i.test(name))) return true;
    const worldwide = /\b(?:remote\s*[-(,:· ]*\s*(?:worldwide|globally)|worldwide\s*[-(,:· ]*\s*remote|(?:work|apply) from (?:anywhere in the world|any country)|(?:hiring|hire|recruiting) (?:worldwide|globally))\b/i;
    if (worldwide.test(text)) return true;
    const acceptsIndia = job.acceptsIndia || /\bIndia\b/i.test(job.location)
      || /\b(?:hiring (?:candidates )?(?:in|from)|open to (?:applicants|candidates)(?: based)? (?:in|from)|(?:applicants|candidates) (?:based )?(?:in|from))\s+India\b(?!\s+(?:are |will be )?(?:ineligible|excluded|not))/i.test(text);
    const foreignEmployer = /\b(?:international (?:role|company|employer)|(?:US|UK|Europe|Canada|Australia)[ -]based (?:company|team|employer))\b/i;
    const overseasLocation = /\b(?:United States|United Kingdom|Singapore|Germany|Canada|Australia|London|Dubai)\b/i;
    return Boolean(acceptsIndia && (job.foreignLocation || foreignEmployer.test(text) || overseasLocation.test(job.location)));
  }
  function rejection(job, f, part, cities, now = new Date()) {
    const title = job.title || '';
    if (!f.roles.some(role => roles[role].test(title)) || !/\b(develop\w*|engineer\w*|programmer|sde|intern|lead)\b/i.test(title)) return 'role';
    const stamp = posted(job.posted, now);
    const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - f.days + 1);
    if (!Number.isFinite(stamp)) return 'missing posting date';
    if (stamp < cutoff || stamp > +now) return 'posting window';
    const mode = modeOf(job);
    if (f.mode !== modes[0] && f.mode !== mode) return 'work mode';
    const loc = String(job.location || '');
    if (part.scope === 'International') {
      if (!international(job)) return 'location or eligibility';
    } else if (part.scope === 'Remote') {
      if (mode !== 'Remote' || !(/\bIndia\b/i.test(loc) || cities.some(city => includesCity(loc, city)))) return 'location or eligibility';
    } else if (!includesCity(loc, part.location)) return 'location or eligibility';
    if (f.years === 'Internship') return /\bintern(ship)?\b/i.test(title + ' ' + (job.level || '')) ? null : 'experience range';
    const band = ranges[f.years];
    if (!band) return null;
    const match = experience(job.experience || title) ||
      // LinkedIn listings often give only a seniority level; use it when no years are stated.
      { internship: [, '0'], 'entry level': [, '0'], associate: [, '2'] }[String(job.level || '').trim().toLowerCase()];
    if (!match) return 'missing experience';
    return +match[1] >= band[0] && +match[1] < band[1] ? null : 'experience range';
  }
  return { roles, ranges, locations, modes, sites, defaults, restore, validate, experience, rejection, matches: (...args) => !rejection(...args), international };
})();
