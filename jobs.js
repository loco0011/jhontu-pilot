// jobs.js — search LinkedIn / Naukri and keep a de-duplicated queue in jobs.json.
// It only READS search result pages. It never clicks Apply.
const fs = require('fs');
const path = require('path');
const { loadYaml } = require('./match');

const JOBS_FILE = path.resolve(__dirname, 'jobs.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (min, max) => sleep(min + Math.random() * (max - min)); // human-ish pacing

// ---------- queue store ----------
function loadJobs() {
  try { return JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8')); } catch { return []; }
}
function saveJobs(jobs) {
  fs.writeFileSync(JOBS_FILE, JSON.stringify(jobs, null, 2));
}
function setStatus(job, status) {
  const jobs = loadJobs();
  const j = jobs.find((x) => x.key === job.key);
  if (j) { j.status = status; j.updated = new Date().toISOString(); saveJobs(jobs); }
  job.status = status;
}
function nextJob() {
  return loadJobs().find((j) => j.status === 'new') || null;
}
function counts() {
  const c = {};
  for (const j of loadJobs()) c[j.status] = (c[j.status] || 0) + 1;
  return c;
}

// URLs, scrapers and filters are shared with the Chrome extension.
const { linkedinUrl, naukriUrl, scrapeLinkedin, scrapeNaukri, scrollList, locationOk, filterReason } = require('./extension/core/jobs-core');

async function scrollToLoad(page) {
  for (let i = 0; i < 6; i++) {
    await page.evaluate(scrollList);
    await jitter(500, 900);
  }
}

// ---------- main search ----------
async function searchJobs(context, { sites, log = console.log, cfg = loadYaml('search.yaml') } = {}) {
  const want = sites && sites.length ? sites : ['linkedin', 'naukri'].filter((s) => cfg[s]?.enabled !== false);
  const max = cfg.max_per_search || 25;

  const jobs = loadJobs();
  const known = new Set(jobs.map((j) => j.key));
  const page = await context.newPage();
  let added = 0;
  let skipped = 0;

  try {
    siteLoop: for (const site of want) {
      for (const keyword of cfg.keywords || []) {
        for (const location of cfg.locations || ['India']) {
          let found = [];
          let signInRequired = false;
          if (site === 'linkedin') {
            for (let start = 0; found.length < max && start < max * 2; start += 25) {
              await page.goto(linkedinUrl(cfg, keyword, location, start), { waitUntil: 'domcontentloaded', timeout: 45000 });
              await page.locator('a[href*="/jobs/view/"], a[href*="currentJobId="], [data-occludable-job-id], [data-job-id]').first().waitFor({ timeout: 15000 }).catch(() => {});
              await jitter(1500, 3000);
              if (/authwall|checkpoint|login/.test(new URL(page.url()).pathname)) {
                log('  LinkedIn requires sign-in. Skipping its remaining searches.');
                signInRequired = true;
                break;
              }
              await scrollToLoad(page);
              const batch = await page.evaluate(scrapeLinkedin);
              const before = found.length;
              for (const j of batch) if (!found.some((f) => f.id === j.id)) found.push(j);
              if (found.length === before) break;
            }
          } else {
            // up to 3 result pages (Naukri pads results with other cities, which strict_location drops)
            for (let pageNo = 1; pageNo <= 3 && found.filter((j) => !cfg.strict_location || locationOk(j.location, location)).length < max; pageNo++) {
              await page.goto(naukriUrl(cfg, keyword, location, pageNo), { waitUntil: 'domcontentloaded', timeout: 45000 });
              await page.locator('a[href*="job-listings"]').first().waitFor({ timeout: 20000 }).catch(() => {});
              await jitter(2000, 3500);
              await scrollToLoad(page);
              const batch = await page.evaluate(scrapeNaukri);
              const before = found.length;
              for (const j of batch) if (!found.some((f) => f.id === j.id)) found.push(j);
              if (found.length === before) break;
            }
            if (!found.length) log(`  naukri: no results (or blocked) — open ${page.url()} to check`);
          }

          let n = 0;
          for (const j of found) {
            const key = site + ':' + j.id;
            if (known.has(key)) continue;
            known.add(key);
            const reason = filterReason(cfg, j, location);
            jobs.push({
              key, site, ...j, keyword, searchLocation: location,
              status: reason ? 'filtered' : 'new', filterReason: reason || undefined,
              found: new Date().toISOString(),
            });
            if (reason) skipped++; else { added++; n++; }
          }
          log(`  ${site.padEnd(8)} "${keyword}" @ ${location}: ${found.length} seen, ${n} new`);
          saveJobs(jobs);
          if (signInRequired) continue siteLoop;
          await jitter(2500, 5000);
        }
      }
    }
  } finally {
    await page.close().catch(() => {});
  }
  return { added, skipped };
}

module.exports = { searchJobs, nextJob, setStatus, counts, loadJobs };
