// fill.js — fill one detected control. Never clicks submit/apply/next buttons.
const fs = require('fs');
const path = require('path');
const { bestOption, asYesNo } = require('./match');

const SAFE_TIMEOUT = 3000;
const sel = (jf) => `[data-jf="${jf}"]`;

// Tell React/Vue/etc. the value changed, then blur.
async function fireEvents(loc) {
  await loc.evaluate((el) => {
    for (const t of ['input', 'change']) el.dispatchEvent(new Event(t, { bubbles: true }));
    el.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}

// Profile dates may be dd/mm/yyyy, yyyy-mm-dd, mm/yyyy or yyyy-mm.
function parseDate(v) {
  let m;
  const p2 = (x) => String(x).padStart(2, '0');
  if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return { y: m[1], mo: p2(m[2]), d: p2(m[3]) };
  if ((m = v.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/))) return { y: m[3], mo: p2(m[2]), d: p2(m[1]) };
  if ((m = v.match(/^(\d{1,2})[\/.-](\d{4})$/))) return { y: m[2], mo: p2(m[1]), d: null };
  if ((m = v.match(/^(\d{4})-(\d{1,2})$/))) return { y: m[1], mo: p2(m[2]), d: null };
  return null;
}

// Massage the profile value for the specific input type.
function valueForInput(field, value, key, profile) {
  let v = String(value).trim();
  if (field.inputType === 'number') {
    const m = v.match(/\d+(\.\d+)?/);
    return m ? m[0] : null;
  }
  const date = parseDate(v);
  if (field.inputType === 'date') return date && date.d ? `${date.y}-${date.mo}-${date.d}` : null;
  if (field.inputType === 'month') return date ? `${date.y}-${date.mo}` : null;
  if (date) {
    // text box with a format hint in its placeholder
    const hint = field.secondary || '';
    if (date.d && /\bmm dd yyyy\b/.test(hint)) v = `${date.mo}/${date.d}/${date.y}`;
    else if (date.d && /\byyyy mm dd\b/.test(hint)) v = `${date.y}-${date.mo}-${date.d}`;
    else if (date.d && /\bdd mm yyyy\b/.test(hint)) v = `${date.d}/${date.mo}/${date.y}`;
  }
  // a country-code picker already supplies +91, or the box is too short for it
  const local = profile.personal && profile.personal.phone_local;
  if (key === 'personal.phone' && local && (field.dialCodeNearby || (field.maxLength && v.length > field.maxLength))) {
    v = String(local);
  }
  if (field.maxLength && v.length > field.maxLength) return null;
  return v;
}

// A safety net: refuse to click anything that looks like a submit/next control.
async function looksLikeSubmit(loc) {
  return loc.evaluate((el) => {
    const t = (el.innerText || el.value || el.getAttribute('aria-label') || '').toLowerCase();
    if (el.tagName !== 'BUTTON') return false;
    return el.type === 'submit' || /\b(submit|apply|next|continue|save|review)\b/.test(t);
  });
}

async function fillText(frame, field, value, key, profile) {
  const v = valueForInput(field, value, key, profile);
  if (v === null) return 'skipped';
  const loc = frame.locator(sel(field.jf));
  await loc.fill(v, { timeout: SAFE_TIMEOUT });
  await fireEvents(loc);
  return 'filled';
}

async function fillSelect(frame, field, value) {
  const opt = bestOption(field.options, value);
  if (!opt) return 'nooption';
  const loc = frame.locator(sel(field.jf));
  await loc.selectOption({ index: opt.index }, { timeout: SAFE_TIMEOUT });
  await fireEvents(loc);
  return 'filled';
}

async function fillChoiceGroup(frame, field, value) {
  const opt = bestOption(field.options, value);
  if (!opt) return 'nooption';
  const loc = frame.locator(sel(opt.jf));
  // custom-styled radios hide the input; force-check, falling back to clicking its label
  try {
    await loc.check({ timeout: SAFE_TIMEOUT, force: true });
  } catch {
    await loc.evaluate((el) => (el.labels && el.labels[0] ? el.labels[0].click() : el.click()));
  }
  await fireEvents(loc);
  return 'filled';
}

async function fillCheckbox(frame, field, value) {
  const yn = asYesNo(value);
  if (yn !== 'Yes') return yn === 'No' ? 'filled' : 'skipped'; // "No" == leave unticked
  const loc = frame.locator(sel(field.jf));
  try {
    await loc.check({ timeout: SAFE_TIMEOUT, force: true });
  } catch {
    await loc.evaluate((el) => el.click());
  }
  return 'filled';
}

async function fillFile(frame, field, resumePath) {
  const p = path.resolve(__dirname, String(resumePath || './resume.pdf'));
  if (!fs.existsSync(p)) return 'noresume';
  await frame.locator(sel(field.jf)).setInputFiles(p, { timeout: SAFE_TIMEOUT });
  return 'filled';
}

// react-select / Workday / Greenhouse comboboxes: open, type, click best visible option.
async function fillCombobox(frame, field, value, key, profile) {
  const page = frame.page();
  const loc = frame.locator(sel(field.jf));
  if (await looksLikeSubmit(loc)) return 'skipped';

  const yn = asYesNo(value);
  const full = yn || String(value);
  // try the full value, then the first comma-chunk (e.g. "Kolkata" for a location autocomplete)
  const city = profile.personal && profile.personal.city;
  const attempts = [...new Set([key === 'personal.location' && city ? String(city) : full, full, full.split(/[,/]/)[0].trim()])];
  const optionSel =
    '[role=option], [data-automation-id="promptOption"], [class*="select__option"], [class*="-option"], li[id*="option"], .dropdown-location, .dropdown-results > *';

  const isInput = await loc.evaluate((el) => el.tagName === 'INPUT');
  for (const text of attempts) {
    try {
      await loc.click({ timeout: SAFE_TIMEOUT });
      if (isInput) {
        // real key presses: some autocompletes only react to keydown/keyup, not fill()
        await loc.fill('', { timeout: SAFE_TIMEOUT });
        await loc.pressSequentially(text, { delay: 30, timeout: SAFE_TIMEOUT * 3 });
      }
      else await page.keyboard.type(text, { delay: 20 });
      // wait for an option list (async autocompletes take a moment)
      let options = [];
      for (let i = 0; i < 10 && !options.length; i++) {
        await page.waitForTimeout(250);
        options = await frame.locator(optionSel).evaluateAll((els) =>
          els
            .filter((e) => {
              const r = e.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            })
            .slice(0, 80)
            .map((e, i) => {
              e.dataset.jfOpt = String(i);
              return { idx: i, text: (e.innerText || e.textContent || '').trim() };
            })
        );
      }
      // prefer the option closest to the full value ("Kolkata, West Bengal, India"), then the typed text
      const opt = yn ? bestOption(options, yn) : bestOption(options, full) || bestOption(options, text);
      if (opt) {
        await frame.locator(`[data-jf-opt="${opt.idx}"]`).first().click({ timeout: SAFE_TIMEOUT });
        await page.waitForTimeout(150);
        return 'filled';
      }
    } catch {
      /* try next attempt */
    }
    await page.keyboard.press('Escape').catch(() => {});
    if (isInput) await loc.fill('').catch(() => {});
    await loc.evaluate((el) => el.blur()).catch(() => {});
  }
  return 'nooption';
}

// For dropdowns/radios, try the profile value, then any option_aliases for that key
// (e.g. degree "B.Tech CSE" -> "Bachelor's Degree").
async function fillField(frame, field, value, key, profile) {
  const choice = ['select', 'radio', 'combobox'].includes(field.kind) || (field.kind === 'checkbox' && field.group);
  const aliases = choice ? [].concat((profile.option_aliases || {})[key] || []) : [];
  let r = await fillOne(frame, field, value, key, profile);
  for (const alt of aliases) {
    if (r === 'filled') break;
    r = await fillOne(frame, field, alt, key, profile);
  }
  return r;
}

async function fillOne(frame, field, value, key, profile) {
  switch (field.kind) {
    case 'text':
    case 'textarea':
      return fillText(frame, field, value, key, profile);
    case 'select':
      return fillSelect(frame, field, value);
    case 'radio':
      return fillChoiceGroup(frame, field, value);
    case 'checkbox':
      return field.group ? fillChoiceGroup(frame, field, value) : fillCheckbox(frame, field, value);
    case 'combobox':
      return fillCombobox(frame, field, value, key, profile);
    default:
      return 'skipped';
  }
}

module.exports = { fillField, fillFile };
