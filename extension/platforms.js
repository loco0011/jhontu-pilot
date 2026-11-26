// Search destinations and the individual listing URLs each source can contribute.
const Platforms = (() => {
  const names = { linkedin: 'LinkedIn', naukri: 'Naukri', instahyre: 'Instahyre', wellfound: 'Wellfound', indeed: 'Indeed', cutshort: 'Cutshort', hirist: 'Hirist', uplers: 'Uplers', google: 'Google Search' };
  const listingPaths = {
    instahyre: ['instahyre.com', /^\/job-\d+-/],
    wellfound: ['wellfound.com', /^\/(?:company\/[^/]+\/)?jobs\/\d+/],
    cutshort: ['cutshort.io', /^\/job\/[^/]+/],
    hirist: ['hirist.tech', /^\/j\/[^/]+/],
    uplers: ['uplers.com', /^\/(?:talent\/(?:all-)?opportunities\/HR[\w-]+|j\/[^/]+|jobs\/[^/]*\d+[^/]*)\/?$/i],
  };
  const careerHosts = {
    'jobs.lever.co': /^\/[^/]+\/[\da-f-]{30,}\/?$/i,
    'jobs.ashbyhq.com': /^\/[^/]+\/[\da-f-]{30,}\/?$/i,
    'boards.greenhouse.io': /^\/[^/]+\/jobs\/\d+\/?$/,
    'job-boards.greenhouse.io': /^\/[^/]+\/jobs\/\d+\/?$/,
    'jobs.smartrecruiters.com': /^\/[^/]+\/\d+[^/]*\/?$/,
    'apply.workable.com': /^\/[^/]+\/j\/[A-Z0-9]+\/?$/i,
  };
  function listing(site, href) {
    let url;
    try { url = new URL(href); } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (site === 'indeed') {
      const key = url.searchParams.get('jk') || url.searchParams.get('vjk');
      return /^(?:in\.|www\.)?indeed\.com$/.test(url.hostname) && /^[a-z0-9]+$/i.test(key || '') ? 'https://in.indeed.com/viewjob?jk=' + key : null;
    }
    if (site === 'google') {
      const boardDomains = ['linkedin.com', 'naukri.com', 'indeed.com', ...Object.values(listingPaths).map(([host]) => host)];
      if (boardDomains.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return null;
      if (Object.hasOwn(careerHosts, url.hostname)) {
        if (!careerHosts[url.hostname].test(url.pathname)) return null;
      } else {
        // Follow public HTTPS careers links only. Preserve job IDs used in query strings.
        if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /\.(?:local|localhost|internal|lan|test|home|corp|invalid)$/i.test(url.hostname)) return null;
        if (!/\/(?:jobs?|careers?|positions?|vacancies|openings?)\/[^/]+/i.test(url.pathname) &&
            !(/[?&](?:jobid|job_id|requisitionid|gh_jid)=/i.test(url.search) && /job|career|recruit/i.test(url.pathname + url.hostname))) return null;
        for (const name of [...url.searchParams.keys()]) if (/^(?:utm_|gclid$|fbclid$)/i.test(name)) url.searchParams.delete(name);
        url.hash = '';
        return url.href;
      }
    } else {
      const pattern = listingPaths[site];
      if (!pattern || !(url.hostname === pattern[0] || url.hostname.endsWith('.' + pattern[0])) || !pattern[1].test(url.pathname)) return null;
    }
    return url.origin + url.pathname.replace(/\/$/, '');
  }
  function urlFor(part, page, filters, settings) {
    const { site, keyword, location, scope } = part;
    const international = scope === 'International';
    const where = international ? 'India worldwide' : scope === 'Remote' ? 'remote India' : location;
    const slug = s => s.toLowerCase().replace(/\./g, '').replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
    const role = slug(keyword);
    const skill = keyword.replace(/ Developer$/, '');
    const query = international ? keyword + ' international' : keyword;
    const params = obj => new URLSearchParams(obj).toString();
    switch (site) {
      case 'linkedin': return JFJobs.linkedinUrl(settings, international ? keyword + ' AND ("India" OR "worldwide" OR "work from anywhere")' : keyword, location, 25 * (page - 1));
      case 'naukri': return JFJobs.naukriUrl(settings, query, location, page);
      case 'instahyre': return 'https://www.instahyre.com/search-jobs/?' + params({ skills: skill, ...(scope === 'Remote' || international ? {} : { locations: location }) });
      case 'wellfound': {
        const category = { 'backend-developer': 'backend-engineer', 'mern-stack-developer': 'full-stack-developer', 'laravel-developer': 'php-developer', 'nextjs-developer': 'react-developer' }[role] || role;
        return 'https://wellfound.com/role/l/' + category + '/' + (international || scope === 'Remote' ? 'india' : slug(location)) + '?page=' + page;
      }
      case 'indeed': return 'https://in.indeed.com/jobs?' + params({ q: query, l: international ? 'Remote' : location, fromage: filters.days, sort: 'date', start: 10 * (page - 1) });
      case 'cutshort': {
        const category = { 'php-developer': 'php', 'laravel-developer': 'laravel', 'full-stack-developer': 'fullstack-developer', 'nodejs-developer': 'nodejs', 'nextjs-developer': 'nextjs' }[role] || role;
        const city = location === 'Bengaluru' ? 'bangalore-bengaluru' : slug(location);
        return 'https://cutshort.io/jobs/' + category + '-jobs' + (international || scope === 'Remote' ? '' : '-in-' + city);
      }
      case 'hirist': {
        const category = { 'full-stack-developer': 'k/full-stack', 'mern-stack-developer': 'k/mern-stack', 'nodejs-developer': 'k/nodejs', 'react-developer': 'k/reactjs', 'nextjs-developer': 'c/frontend-development', 'php-developer': 'k/php', 'laravel-developer': 'k/laravel' }[role] || 'c/backend-development';
        return 'https://www.hirist.tech/' + category + '-jobs';
      }
      case 'uplers': return 'https://platform.uplers.com/talent/all-opportunities';
      case 'google': {
        const hosts = '(site:jobs.lever.co OR site:jobs.ashbyhq.com OR site:boards.greenhouse.io OR site:job-boards.greenhouse.io OR site:apply.workable.com OR site:jobs.smartrecruiters.com';
        // International: remote roles open worldwide (or to India) on company career pages, from any country's index.
        const q = international
          ? '"' + keyword + '" remote ("worldwide" OR "work from anywhere" OR "anywhere in the world" OR "India") ' + hosts + ')'
          : keyword + ' ' + where + ' jobs ' + hosts + ' OR inurl:careers OR inurl:jobs)';
        return 'https://www.google.com/search?' + params({ q, ...(international ? {} : { gl: 'in' }), hl: 'en', tbs: 'qdr:d' + filters.days, start: 10 * (page - 1) });
      }
      default: throw Error('Unknown search platform.');
    }
  }
  return { names, listing, urlFor };
})();
