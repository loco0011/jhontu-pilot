(function () {
  if (self.__jfLoaded) return;
  self.__jfLoaded = true;

  const { JFMatch, JFDetect, JFFill } = self;
  const CFG = self.JF_CONFIG || {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);
  const cleanLabel = (s) => String(s || '').replace(/\s*[*✱]\s*$/, '').replace(/\s+/g, ' ').trim();

  // =====================================================================
  // Fill (every frame)
  // =====================================================================
  let mappingsCache = null;

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // opts: { ctc, jobTitle, scope, uploadResume }
  async function fillFrame(opts = {}) {
    const profile = JFMatch.prepareProfile(CFG.profile, { ctc: opts.ctc ?? null });
    const mappings = (mappingsCache = mappingsCache || JFMatch.buildMappings(CFG.mappings));
    const scope = opts.scope || null;
    const fields = JFDetect.collectFields(scope);
    if (!fields.length) return null;

    const stats = { filled: 0, prefilled: 0, skipped: 0, unmatched: 0 };
    const rows = [];
    const unmatched = [];
    const title = opts.jobTitle || [document.title, (document.querySelector('h1') || {}).innerText || ''].join(' ');
    const resumeName = JFMatch.resumeFor(title, profile);

    for (const f of fields) {
      const label = cleanLabel(f.rawLabel).slice(0, 70);
      const d = JFMatch.decide(f, profile, mappings);
      if (d.type === 'silent') continue;
      if (d.type === 'prefilled') { stats.prefilled++; continue; }
      if (d.type === 'resume') {
        if (opts.uploadResume === false) { stats.prefilled++; continue; }
        const res = await send({ type: 'resume', name: resumeName });
        const r = res && res.b64 ? JFFill.fillFile(f, b64ToBytes(res.b64), res.name) : 'noresume';
        if (r === 'filled') { stats.filled++; rows.push(['filled', 'resume', label]); }
        else { stats.skipped++; rows.push(['skipped', 'resume missing — run npm run ext', label]); }
        continue;
      }
      if (d.type === 'unmatched') {
        stats.unmatched++;
        const desc = (f.primary || f.secondary).slice(0, 200);
        unmatched.push({ descriptor: desc, kind: f.kind, url: location.href, ...(d.ambiguous ? { ambiguous: d.ambiguous } : {}), ...(d.note ? { note: d.note } : {}) });
        rows.push(['unmatched', d.note || 'no answer in your profile', label || desc]);
        continue;
      }
      if (d.type === 'ignored') { stats.skipped++; rows.push(['skipped', 'you answer this one', label]); continue; }
      if (d.type === 'novalue') { stats.skipped++; rows.push(['skipped', d.key === 'job.expected_ctc' && !opts.ctc ? 'job location unknown' : d.key + ' is TODO in profile.yaml', label]); continue; }
      let r;
      try { r = await JFFill.fillField(f, d.value, d.key, profile); } catch (e) { r = 'error'; }
      if (r === 'filled') { stats.filled++; rows.push(['filled', d.key, label]); }
      else { stats.skipped++; rows.push(['skipped', `${d.key}: no matching option`, label]); }
    }

    // re-scan, then outline green / red
    await sleep(150);
    let leftEmpty = 0;
    let requiredEmpty = 0;
    const emptyLabels = [];
    const marks = [];
    for (const f of JFDetect.collectFields(scope)) {
      if (f.kind === 'file' && !JFMatch.isResumeField(f)) continue;
      if (f.kind === 'checkbox' && !f.group && !f.required && !f.hasValue) continue;
      if (f.hasValue) marks.push({ jf: f.jf, kind: f.kind, state: 'filled' });
      else if (f.kind === 'file' && opts.uploadResume === false) continue;
      else {
        marks.push({ jf: f.jf, kind: f.kind, state: 'empty' });
        leftEmpty++;
        if (f.required) requiredEmpty++;
        emptyLabels.push((f.required ? '' : '(optional) ') + cleanLabel(f.rawLabel || f.secondary).slice(0, 70));
      }
    }
    if (marks.length) JFDetect.markFields(marks);
    // required ones first
    emptyLabels.sort((a, b) => a.startsWith('(optional)') - b.startsWith('(optional)'));
    return { url: location.href, stats, rows, leftEmpty, requiredEmpty, emptyLabels, unmatched, resume: resumeName };
  }
  self.__jfFill = fillFrame;

})();
