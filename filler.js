// filler.js — launches Chrome with a persistent profile and waits for REPL commands
// (f r s n e a x l q — type anything else for help).
// It NEVER clicks Submit. The Easy Apply helper only clicks Next / Review inside LinkedIn's popup.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { scanFrame, markFrame } = require('./detect');
const { loadYaml, loadMappings, prepareProfile, getValue, isResumeField, decide, resumeFor } = require('./match');
const { fillField, fillFile } = require('./fill');
const { searchJobs, nextJob, setStatus, counts } = require('./jobs');
const { easyApply } = require('./easyapply');
const { installPanel } = require('./panel');

const UNMATCHED_FILE = path.resolve(__dirname, 'unmatched.json');

// Options:
//   ctc          'kolkata_or_remote' (REPL f) | 'other_state' (REPL fo) -> which job.expected_ctc to use
//   scope        CSS selector to restrict filling to (main frame only)
//   uploadResume false to keep a resume the site already has selected
//   jobTitle     used to choose resume.backend vs resume.default (defaults to the page title / h1)
async function runFill(page, { mode = 'f', ctc = 'kolkata_or_remote', profile, mappings, log = console.log, scope = null, uploadResume = true, jobTitle = null } = {}) {
  profile = prepareProfile(profile || loadYaml('profile.yaml'), { ctc });
  mappings = mappings || loadMappings();
  const url = page.url();
  const stats = { filled: 0, prefilled: 0, skipped: 0, unmatched: 0 };
  const rows = [];
  const unmatched = [];
  const title = jobTitle || (await page.evaluate(() => [document.title, document.querySelector('h1')?.innerText || ''].join(' ')).catch(() => ''));
  const resumePath = resumeFor(title, profile);

  const frames = scope ? [page.mainFrame()] : page.frames();
  for (const frame of frames) {
    const fields = await scanFrame(frame, scope);
    for (const f of fields) {
      const label = f.rawLabel.replace(/\s+/g, ' ').slice(0, 60);
      const d = decide(f, profile, mappings); // shared with the Chrome extension
      if (d.type === 'silent') continue;
      if (d.type === 'prefilled') { stats.prefilled++; continue; }
      if (d.type === 'resume') {
        if (!uploadResume) { stats.prefilled++; continue; }
        const r = await fillFile(frame, f, resumePath).catch(() => 'error');
        if (r === 'filled') { stats.filled++; rows.push(['filled', 'resume', `${label} <- ${resumePath}`]); }
        else { stats.skipped++; rows.push(['skipped', 'resume', r === 'noresume' ? `${resumePath} not found` : label]); }
        continue;
      }
      if (d.type === 'unmatched') {
        stats.unmatched++;
        const desc = (f.primary || f.secondary).slice(0, 200);
        unmatched.push({ descriptor: desc, kind: f.kind, url, ...(d.ambiguous ? { ambiguous: d.ambiguous } : {}), ...(d.note ? { note: d.note } : {}) });
        rows.push(['unmatched', d.note || (d.ambiguous ? 'ambiguous: ' + d.ambiguous.join('|') : f.kind), label || desc]);
        continue;
      }
      if (d.type === 'ignored') { stats.skipped++; rows.push(['skipped', 'ignored', label]); continue; }
      if (d.type === 'novalue') { stats.skipped++; rows.push(['skipped', d.key + ' (TODO/empty)', label]); continue; }

      let r;
      try {
        r = await fillField(frame, f, d.value, d.key, profile);
      } catch (e) {
        r = 'error';
      }
      if (r === 'filled') { stats.filled++; rows.push(['filled', d.key, label]); }
      else { stats.skipped++; rows.push(['skipped', `${d.key} (${r})`, label]); }
    }
  }

  // Re-scan to see what is actually filled now, then outline green / red.
  let leftEmpty = 0;
  let requiredEmpty = 0;
  for (const frame of frames) {
    const fields = await scanFrame(frame, scope);
    const marks = [];
    for (const f of fields) {
      if (f.kind === 'file' && !isResumeField(f)) continue;
      if (f.kind === 'checkbox' && !f.group && !f.required && !f.hasValue) continue;
      if (f.hasValue) marks.push({ jf: f.jf, kind: f.kind, state: 'filled' });
      else if (f.kind === 'file' && !uploadResume) continue; // resume already chosen on the site
      else { marks.push({ jf: f.jf, kind: f.kind, state: 'empty' }); leftEmpty++; if (f.required) requiredEmpty++; }
    }
    if (marks.length) await markFrame(frame, marks);
  }

  saveUnmatched(unmatched);
  const ctcVal = getValue(profile, 'job.expected_ctc');
  printSummary(log, url, mode, rows, stats, leftEmpty, `expected CTC: ${ctc} (${ctcVal ?? 'n/a'}) | resume: ${resumePath}`);
  return { stats, rows, leftEmpty, requiredEmpty };
}

function saveUnmatched(items) {
  if (!items.length) return;
  let existing = [];
  try { existing = JSON.parse(fs.readFileSync(UNMATCHED_FILE, 'utf8')); } catch {}
  const key = (i) => i.descriptor + '|' + i.url;
  const seen = new Set(existing.map(key));
  for (const i of items) if (!seen.has(key(i))) { seen.add(key(i)); existing.push({ ...i, seen: new Date().toISOString() }); }
  fs.writeFileSync(UNMATCHED_FILE, JSON.stringify(existing, null, 2));
}

function printSummary(log, url, mode, rows, stats, leftEmpty, info) {
  log(`\n${mode === 'r' ? 'Re-scan' : 'Fill'}: ${url}`);
  log(`  ${info}`);
  if (rows.length) {
    const w = [9, 34];
    for (const [a, b, c] of rows) log(`  ${a.padEnd(w[0])} ${String(b).slice(0, w[1]).padEnd(w[1])} ${c}`);
  }
  log(`  ── filled ${stats.filled} | already had value ${stats.prefilled} | skipped ${stats.skipped} | unmatched ${stats.unmatched} | still empty (red) ${leftEmpty}`);
  if (stats.unmatched) log(`Unmatched descriptors appended to unmatched.json`);
  log('Nothing was submitted — review the page and submit manually.\n');
}

// ---------------- browser + REPL ----------------
// opts are for tests: headless run, throwaway profile dir, no terminal REPL
async function main({ headless = false, profileDir = 'browser-profile', repl = true } = {}) {
  const { chromium } = require('playwright');
  const context = await chromium.launchPersistentContext(path.resolve(__dirname, profileDir), {
    headless,
    channel: 'chrome',
    viewport: null,
    args: ['--start-maximized'],
    bypassCSP: true, // lets the panel and the green/red outline styles load on sites with strict CSP (LinkedIn)
  });

  // Track the most recently focused tab.
  let lastPage = context.pages()[0] || null;
  await context.exposeBinding('__jfFocused', ({ page }) => { lastPage = page; });
  await context.addInitScript(() => {
    if (window.top !== window) return;
    const ping = () => { if (document.visibilityState === 'visible') window.__jfFocused().catch(() => {}); };
    window.addEventListener('focus', ping);
    document.addEventListener('visibilitychange', ping);
    window.addEventListener('pointerdown', ping, true);
  });
  context.on('page', (p) => { lastPage = p; });

  async function activePage() {
    const pages = context.pages().filter((p) => !p.isClosed());
    // the visible tab of the window is the one the user is looking at
    const visible = [];
    for (const p of pages) {
      const st = await p.evaluate(() => [document.visibilityState, document.hasFocus()]).catch(() => null);
      if (st && st[0] === 'visible') visible.push({ p, focus: st[1] });
    }
    const focused = visible.find((v) => v.focus);
    if (focused) return focused.p;
    if (lastPage && !lastPage.isClosed() && visible.some((v) => v.p === lastPage)) return lastPage;
    if (visible.length) return visible[0].p;
    return lastPage && !lastPage.isClosed() ? lastPage : pages[pages.length - 1];
  }

  // ---- shared log: terminal + panel ----
  const logLines = [];
  let seq = 0;
  let busy = null; // name of the running command, or null
  const out = (...args) => {
    const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    console.log(line);
    for (const l of line.split('\n')) if (l.trim()) logLines.push(l.replace(/\s+$/, ''));
    while (logLines.length > 60) logLines.shift();
    seq++;
  };

  // ---- job queue state ----
  let jobPage = null; // the tab jobs are opened in
  let current = null; // the job currently open
  let lastCtc = 'kolkata_or_remote'; // f -> kolkata_or_remote, fo -> other_state; r reuses the last one

  // Queue jobs pick the CTC from their location: Kolkata or remote -> kolkata_or_remote, else other_state.
  const ctcForJob = (job) =>
    /kolkata|calcutta|remote|work from home/i.test(job.location || job.searchLocation || '') ? 'kolkata_or_remote' : 'other_state';

  async function detectApplied(page) {
    const t = await page.evaluate(() => document.body.innerText.slice(0, 20000)).catch(() => '');
    return /application (sent|submitted)|applied \d+ (second|minute|hour)s? ago|already applied|\bapplied successfully\b/i.test(t);
  }

  async function openNext() {
    if (current && current.status === 'opened' && jobPage && !jobPage.isClosed() && (await detectApplied(jobPage))) {
      setStatus(current, 'applied');
      out(`Marked as applied: ${current.title} @ ${current.company}`);
    }
    const job = nextJob();
    if (!job) { out('Queue is empty. Search for jobs first (s).'); return; }
    if (!jobPage || jobPage.isClosed()) jobPage = await context.newPage();
    await jobPage.bringToFront();
    current = job;
    setStatus(job, 'opened');
    out(`\n[${job.site}] ${job.title} — ${job.company} (${job.location || job.searchLocation})\n  ${job.url}`);
    await jobPage.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await jobPage.waitForTimeout(2500 + Math.random() * 1500);
    lastCtc = ctcForJob(job);
    out(`  expected CTC: ${lastCtc} (from job location)`);
    if (job.site === 'linkedin') await easyApply(jobPage, runFill, { log: out, fillOpts: { ctc: lastCtc, jobTitle: job.title, log: out } });
    else out('  Naukri: read the job, then click Apply yourself (it applies instantly with your Naukri profile).\n  If it asks questions, press Fill. Then Applied or Skip.');
  }

  const HELP = [
    'Commands (or use the panel in the browser):',
    '  f            fill the form on the active tab (expected CTC = kolkata_or_remote)',
    '  fo           same, but expected CTC = other_state',
    '  r            re-scan and fill only empty fields (same CTC as the last f / fo)',
    '  s [site]     search jobs (all enabled sites, or: s linkedin / s naukri) -> jobs.json',
    '  n            open the next job in the queue (LinkedIn: steps through Easy Apply, stops before Submit)',
    '  e            continue Easy Apply on the current tab after you fixed red fields',
    '  a            mark the current job as applied',
    '  x            skip the current job',
    '  l            show queue counts',
    '  q            quit',
  ].join('\n');

  // One entry point for both the terminal and the panel. `sourcePage` = the tab whose panel was clicked.
  async function runCommand(cmd, arg, sourcePage) {
    if (busy) { out(`(busy with "${busy}" — wait for it to finish)`); return; }
    busy = cmd;
    seq++;
    try {
      const pageFor = async () => (sourcePage && !sourcePage.isClosed() ? sourcePage : activePage());
      if (cmd === 'f' || cmd === 'fo' || cmd === 'r') {
        if (cmd !== 'r') lastCtc = cmd === 'fo' ? 'other_state' : 'kolkata_or_remote';
        const page = await pageFor();
        if (!page) out('No open tab.');
        // reloads profile/mappings each time, so edits apply live
        else await runFill(page, { mode: cmd, ctc: lastCtc, log: out, jobTitle: current && page === jobPage ? current.title : null });
      } else if (cmd === 's') {
        out('Searching… (slow on purpose, to look human)');
        const { added, skipped } = await searchJobs(context, { sites: arg ? [arg] : null, log: out });
        out(`Added ${added} new jobs (${skipped} filtered out). Queue: ${JSON.stringify(counts())}. Next job (n) to start.`);
      } else if (cmd === 'n') {
        await openNext();
      } else if (cmd === 'e') {
        const page = await pageFor();
        if (page) await easyApply(page, runFill, { log: out, fillOpts: { ctc: lastCtc, log: out, jobTitle: current && page === jobPage ? current.title : null } });
      } else if (cmd === 'a' || cmd === 'x') {
        if (!current) out('No current job.');
        else { setStatus(current, cmd === 'a' ? 'applied' : 'skipped'); out(`${cmd === 'a' ? 'Applied' : 'Skipped'}: ${current.title} @ ${current.company}. Next job (n) when ready.`); current = null; }
      } else if (cmd === 'l') {
        out('Queue: ' + JSON.stringify(counts()));
      } else if (cmd) out(HELP);
    } catch (e) {
      out('Error: ' + e.message.split('\n')[0]);
    }
    busy = null;
    seq++;
  }

  let rl = null;
  await installPanel(context, {
    onCommand: (cmd, page) => {
      if (!['f', 'fo', 'r', 's', 'n', 'e', 'a', 'x', 'l'].includes(cmd)) return;
      console.log(`\n[panel] ${cmd}`);
      runCommand(cmd, null, page).then(() => rl && rl.prompt());
    },
    getState: () => ({
      seq,
      busy,
      ctc: lastCtc,
      counts: counts(),
      job: current ? { title: current.title, company: current.company, location: current.location, site: current.site } : null,
      log: logLines.slice(-40),
    }),
  });

  if (!repl) return { context, runCommand, getCurrent: () => current };
  rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  out('Browser ready. Use the Jhontu-pilot panel (bottom-right of every page) or type commands here.');
  out('First time: log in to LinkedIn / Naukri in this window (it is remembered).');
  console.log(HELP);
  rl.setPrompt('> ');
  rl.prompt();
  rl.on('line', async (line) => {
    const [cmd, arg] = line.trim().toLowerCase().split(/\s+/);
    if (cmd === 'q') { rl.close(); return; }
    await runCommand(cmd, arg, null);
    rl.prompt();
  });
  rl.on('close', async () => { await context.close().catch(() => {}); process.exit(0); });
  context.on('close', () => process.exit(0));
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });

module.exports = { runFill, main };
