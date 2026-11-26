// match-core.js — shared by the Node tool (require) and the Chrome extension (window.JFMatch).
// Descriptor -> profile key, value -> best option, and decide() = what to do with one field.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JFMatch = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const norm = (s) =>
    String(s ?? '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9+]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  // mappings.yaml (already parsed) -> { rules, ignore }
  function buildMappings(raw) {
    raw = { ...(raw || {}) };
    const ignore = (raw._ignore || []).map(norm);
    delete raw._ignore;
    const rules = [];
    for (const [key, kws] of Object.entries(raw)) for (const kw of kws || []) rules.push({ key, kw: norm(kw) });
    return { rules, ignore };
  }

  const hasPhrase = (text, phrase) => phrase && (' ' + text + ' ').includes(' ' + phrase + ' ');

  // Returns { key } | { ambiguous: [k1,k2] } | null
  function matchText(text, mappings) {
    if (!text) return null;
    let best = 0;
    let keys = new Set();
    for (const { key, kw } of mappings.rules) {
      if (!hasPhrase(text, kw)) continue;
      if (kw.length > best) {
        best = kw.length;
        keys = new Set([key]);
      } else if (kw.length === best) keys.add(key);
    }
    if (!keys.size) return null;
    if (keys.size > 1) return { ambiguous: [...keys] };
    return { key: [...keys][0] };
  }

  // Label/aria text is trusted first; name/id/placeholder only if the label says nothing useful.
  function matchField(field, mappings) {
    const all = (field.primary + ' ' + field.secondary).trim();
    if (mappings.ignore.some((w) => hasPhrase(all, w))) return { ignored: true };
    const m = matchText(field.primary, mappings) || matchText(field.secondary, mappings);
    // _skip phrases compete like normal keys; when one wins, the field is left for you.
    if (m && m.key === '_skip') return { ignored: true };
    return m;
  }

  // ---------- "how many years of experience with <skill>" ----------
  const SKILL_ALIASES = {
    'node js': ['node', 'nodejs'],
    postgresql: ['postgres'],
    'generative ai': ['genai', 'gen ai'],
    'ci cd': ['cicd'],
    javascript: ['js'],
    'rest apis': ['rest api', 'restful apis', 'restful api', 'api development'],
    aws: ['amazon web services'],
    'next js': ['nextjs'],
    freelancing: ['freelance'],
    startup: ['startups'],
  };
  function skillAliases(skill) {
    const out = new Set();
    for (const part of String(skill).split('/')) {
      const n = norm(part);
      if (!n) continue;
      out.add(n);
      if (n.includes(' ')) out.add(n.replace(/ /g, ''));
      for (const a of SKILL_ALIASES[n] || []) out.add(a);
    }
    return [...out];
  }
  const GENERIC_EXP = /\b(total|overall|professional|relevant|industry|it|software|development|web|full stack|backend|work|similar role|this role|the field)\b/;

  // { key, value } for a skill in skills.years, { unknownSkill } for an unlisted skill, or null.
  function matchSkillYears(field, profile) {
    const text = field.primary || field.secondary;
    if (!/\b(years?|yrs|experience|exp)\b/.test(text)) return null;
    const years = (profile.skills && profile.skills.years) || {};
    let best = null;
    let bestLen = 0;
    for (const [skill, val] of Object.entries(years)) {
      for (const a of skillAliases(skill)) {
        if (a.length > bestLen && hasPhrase(text, a)) { best = { key: 'skills.years.' + skill, value: val }; bestLen = a.length; }
      }
    }
    if (best) return best;
    const m = text.match(/\b(?:experience|worked|exp)\b.*?\b(?:with|in|using|on)\s+(.+)$/);
    if (m && !GENERIC_EXP.test(m[1])) return { unknownSkill: m[1].slice(0, 40) };
    return null;
  }

  // The profile as used for one fill: computed personal.location + the chosen expected-CTC variant.
  function prepareProfile(raw, { ctc = 'kolkata_or_remote' } = {}) {
    const p = JSON.parse(JSON.stringify(raw || {}));
    p.personal = p.personal || {};
    if (!p.personal.location) {
      p.personal.location = [p.personal.city, p.personal.state, p.personal.country].filter((x) => x && !isTodo(x)).join(', ');
    }
    const e = p.job && p.job.expected_ctc;
    if (e && typeof e === 'object') p.job.expected_ctc = ctc === null ? null : (e[ctc] ?? e.kolkata_or_remote ?? null);
    return p;
  }

  // ---------- profile values ----------
  const isTodo = (v) => v === undefined || v === null || v === '' || (typeof v === 'string' && /\bTODO\b/i.test(v));

  function getValue(profile, key) {
    const v = key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), profile);
    if (isTodo(v)) return null;
    if (Array.isArray(v)) return v.join(', ');
    return v;
  }

  // Booleans and "yes"/"no" strings become Yes/No for choice controls.
  function asYesNo(v) {
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    // "Yes (Claude Code, ChatGPT)" still counts as Yes for a radio/select
    if (/^(y|yes|true)(\b|$)/i.test(String(v).trim())) return 'Yes';
    if (/^(n|no|false)(\b|$)/i.test(String(v).trim())) return 'No';
    return null;
  }

  // ---------- option matching ----------
  function bigrams(s) {
    const out = [];
    for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out;
  }
  function similarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const A = bigrams(a);
    const B = bigrams(b);
    if (!A.length || !B.length) return 0;
    const counts = new Map();
    for (const g of A) counts.set(g, (counts.get(g) || 0) + 1);
    let hit = 0;
    for (const g of B) if (counts.get(g) > 0) { hit++; counts.set(g, counts.get(g) - 1); }
    return (2 * hit) / (A.length + B.length);
  }

  const PLACEHOLDER = /^(select|choose|please select|pick|none selected|--|-)\b|^$/;

  // Pick the best option for `value` from [{text, ...}]. Returns the option or null.
  function bestOption(options, value) {
    const yn = asYesNo(value);
    const v = norm(yn || value);
    if (!v) return null;
    const cands = options.filter((o) => !PLACEHOLDER.test(norm(o.text)));

    // yes/no questions: option must START with yes/no ("Yes, I am authorised…")
    if (yn) {
      const want = yn.toLowerCase();
      return cands.find((o) => norm(o.text) === want) || cands.find((o) => norm(o.text).startsWith(want + ' ')) || null;
    }

    // numeric value against range options ("0-1 years", "3-5", "5+")
    const num = typeof value === 'number' ? value : /^\s*\d+(\.\d+)?\s*$/.test(String(value)) ? parseFloat(value) : null;
    if (num !== null) {
      for (const o of cands) {
        const t = o.text;
        const range = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/);
        if (range && num >= +range[1] && num < +range[2]) return o;
        const plus = t.match(/(\d+(?:\.\d+)?)\s*\+|more than\s*(\d+)|over\s*(\d+)/i);
        if (plus && num >= +(plus[1] || plus[2] || plus[3])) return o;
      }
      const inclusive = cands.find((o) => {
        const r = o.text.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/);
        return r && num >= +r[1] && num <= +r[2];
      });
      if (inclusive) return inclusive;
      // "Do you have experience with Laravel?" Yes/No, answered from a years number
      const yes = cands.find((o) => /^yes\b/.test(norm(o.text)));
      const no = cands.find((o) => /^no\b/.test(norm(o.text)));
      if (yes && no) return num > 0 ? yes : no;
    }

    let best = null;
    let bestScore = 0;
    for (const o of cands) {
      const t = norm(o.text);
      let score;
      if (t === v) score = 2;
      else if (hasPhrase(t, v) || hasPhrase(v, t)) score = 1 + Math.min(t.length, v.length) / Math.max(t.length, v.length);
      else score = similarity(t, v);
      if (score > bestScore) { bestScore = score; best = o; }
    }
    return bestScore >= 0.8 ? best : null; // strict: a wrong pick is worse than none
  }

  const isResumeField = (f) => /\b(resume|cv|curriculum vitae)\b/.test(f.primary + ' ' + f.secondary) && !/cover/.test(f.primary);


  // ---------- per-field decision (shared by Playwright and extension fillers) ----------
  const BACKEND_JOB = /\b(backend|back[\s-]end|laravel|php|node(\.?js)?)\b/i;
  const GENERIC_YEARS_KEYS = ['job.total_experience_years', 'job.relevant_experience_years'];

  // resume.backend when the job title mentions backend/laravel/php/node, else resume.default
  function resumeFor(title, profile) {
    const r = (profile && profile.resume) || {};
    return BACKEND_JOB.test(title || '') && r.backend ? r.backend : r.default;
  }

  // CTC fields asking for lakhs or a monthly figure get the rupee value converted.
  function adjustCtc(key, value, f) {
    if (!['job.current_ctc', 'job.expected_ctc'].includes(key) || typeof value !== 'number' || value < 10000) return value;
    const text = f.primary + ' ' + f.secondary;
    if (/\b(lpa|lakh|lakhs|lac|lacs|in l)\b/.test(text)) return +(value / 100000).toFixed(2);
    if (/\b(per month|monthly|pm)\b/.test(text)) return Math.round(value / 12);
    return value;
  }

  // What to do with one detected field. Returns one of:
  //   {type:'silent'} {type:'prefilled'} {type:'resume'} {type:'ignored'}
  //   {type:'unmatched', note?, ambiguous?} {type:'novalue', key} {type:'fill', key, value}
  function decide(f, profile, mappings) {
    if (f.kind === 'file') {
      if (!isResumeField(f)) return { type: 'silent' }; // other uploads are ignored
      return f.hasValue ? { type: 'prefilled' } : { type: 'resume' };
    }
    if (f.hasValue) return { type: 'prefilled' }; // never overwrite

    const sk = matchSkillYears(f, profile);
    let m = matchField(f, mappings);
    let value;
    if (sk && sk.key && !(m && m.ignored)) {
      m = { key: sk.key };
      value = sk.value;
    } else if (sk && sk.unknownSkill && (!m || GENERIC_YEARS_KEYS.includes(m.key))) {
      return { type: 'unmatched', note: 'skill not in skills.years' }; // never answer with total experience
    }
    if (!m || m.ambiguous) {
      if (f.kind === 'checkbox' && !f.group && !f.required) return { type: 'silent' }; // newsletters, consents
      return { type: 'unmatched', ambiguous: m && m.ambiguous };
    }
    if (m.ignored) return { type: 'ignored' };

    if (value === undefined) value = getValue(profile, m.key);
    // number box but the value is words ("Immediate") -> try key_days / key_years
    if (value !== null && f.inputType === 'number' && !/\d/.test(String(value))) {
      value = getValue(profile, m.key + '_days') ?? getValue(profile, m.key + '_years');
    }
    if (value === null) return { type: 'novalue', key: m.key };
    return { type: 'fill', key: m.key, value: adjustCtc(m.key, value, f) };
  }

  return {
    norm, buildMappings, matchField, matchSkillYears, prepareProfile, getValue, asYesNo, bestOption,
    isResumeField, isTodo, decide, resumeFor, adjustCtc,
  };
});
