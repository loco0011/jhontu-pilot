// fill-dom.js — fill one detected control from inside the page (extension content script).
// Same behaviour as the Playwright filler (fill.js) but with DOM APIs. Never clicks submit buttons.
(function (root) {
  const { bestOption, asYesNo } = root.JFMatch;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const byJf = (jf) => document.querySelector(`[data-jf="${jf}"]`);

  // Set .value through the native setter so React/Vue notice the change on the next input event.
  function setNativeValue(el, v) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
  }
  function fire(el, ...types) {
    for (const t of types) {
      const ev = t === 'input' ? new InputEvent('input', { bubbles: true, inputType: 'insertText' })
        : t === 'blur' ? new FocusEvent('blur') : t === 'focusout' ? new FocusEvent('focusout', { bubbles: true })
        : new Event(t, { bubbles: true });
      el.dispatchEvent(ev);
    }
  }
  function realClick(el) {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
  }
  function key(el, k, type) {
    el.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));
  }
  async function typeInto(input, text) {
    input.focus();
    setNativeValue(input, '');
    fire(input, 'input');
    let cur = '';
    for (const ch of text) {
      key(input, ch, 'keydown');
      cur += ch;
      setNativeValue(input, cur);
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' }));
      key(input, ch, 'keyup');
      await sleep(25);
    }
  }

  // ---- value massaging (mirrors fill.js) ----
  function parseDate(v) {
    let m;
    const p2 = (x) => String(x).padStart(2, '0');
    if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return { y: m[1], mo: p2(m[2]), d: p2(m[3]) };
    if ((m = v.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/))) return { y: m[3], mo: p2(m[2]), d: p2(m[1]) };
    if ((m = v.match(/^(\d{1,2})[\/.-](\d{4})$/))) return { y: m[2], mo: p2(m[1]), d: null };
    if ((m = v.match(/^(\d{4})-(\d{1,2})$/))) return { y: m[1], mo: p2(m[2]), d: null };
    return null;
  }
  function valueForInput(field, value, k, profile) {
    let v = String(value).trim();
    if (field.inputType === 'number') {
      const m = v.match(/\d+(\.\d+)?/);
      return m ? m[0] : null;
    }
    const date = parseDate(v);
    if (field.inputType === 'date') return date && date.d ? `${date.y}-${date.mo}-${date.d}` : null;
    if (field.inputType === 'month') return date ? `${date.y}-${date.mo}` : null;
    if (date) {
      const hint = field.secondary || '';
      if (date.d && /\bmm dd yyyy\b/.test(hint)) v = `${date.mo}/${date.d}/${date.y}`;
      else if (date.d && /\byyyy mm dd\b/.test(hint)) v = `${date.y}-${date.mo}-${date.d}`;
      else if (date.d && /\bdd mm yyyy\b/.test(hint)) v = `${date.d}/${date.mo}/${date.y}`;
    }
    const local = profile.personal && profile.personal.phone_local;
    if (k === 'personal.phone' && local && (field.dialCodeNearby || (field.maxLength && v.length > field.maxLength))) v = String(local);
    if (field.maxLength && v.length > field.maxLength) return null;
    return v;
  }

  // ---- per control ----
  async function fillText(field, value, k, profile) {
    const el = byJf(field.jf);
    const v = valueForInput(field, value, k, profile);
    if (!el || v === null) return 'skipped';
    el.focus();
    setNativeValue(el, v);
    fire(el, 'input', 'change', 'blur', 'focusout');
    return 'filled';
  }

  function fillSelect(field, value) {
    const el = byJf(field.jf);
    const opt = bestOption(field.options, value);
    if (!el || !opt) return 'nooption';
    el.selectedIndex = opt.index;
    fire(el, 'input', 'change');
    return 'filled';
  }

  function check(el) {
    if (el.checked) return;
    el.click();
    if (!el.checked && el.labels && el.labels[0]) el.labels[0].click();
    if (!el.checked) { el.checked = true; fire(el, 'input', 'change'); }
  }

  function fillChoiceGroup(field, value) {
    const opt = bestOption(field.options, value);
    if (!opt) return 'nooption';
    const el = byJf(opt.jf);
    if (!el) return 'skipped';
    check(el);
    return 'filled';
  }

  function fillCheckbox(field, value) {
    const yn = asYesNo(value);
    if (yn !== 'Yes') return yn === 'No' ? 'filled' : 'skipped'; // "No" == leave unticked
    const el = byJf(field.jf);
    if (!el) return 'skipped';
    check(el);
    return 'filled';
  }

  // bytes: Uint8Array of the resume, name: file name shown to the employer
  function fillFile(field, bytes, name) {
    const el = byJf(field.jf);
    if (!el || !bytes) return 'noresume';
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: 'application/pdf' }));
    el.files = dt.files;
    fire(el, 'input', 'change');
    return 'filled';
  }

  function looksLikeSubmit(el) {
    if (el.tagName !== 'BUTTON') return false;
    const t = (el.innerText || el.getAttribute('aria-label') || '').toLowerCase();
    return el.type === 'submit' || /\b(submit|apply|next|continue|save|review)\b/.test(t);
  }

  const OPTION_SEL = '[role=option], [data-automation-id="promptOption"], [class*="select__option"], [class*="-option"], li[id*="option"], .dropdown-location, .dropdown-results > *';
  function visibleOptions() {
    return [...document.querySelectorAll(OPTION_SEL)]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
      .slice(0, 80)
      .map((e) => ({ el: e, text: (e.innerText || e.textContent || '').trim() }));
  }

  // react-select / Workday / Greenhouse / Lever autocompletes: open, type, click the best option.
  async function fillCombobox(field, value, k, profile) {
    const el = byJf(field.jf);
    if (!el || looksLikeSubmit(el)) return 'skipped';
    const yn = asYesNo(value);
    const full = yn || String(value);
    const city = profile.personal && profile.personal.city;
    const attempts = [...new Set([k === 'personal.location' && city ? String(city) : full, full, full.split(/[,/]/)[0].trim()])];

    for (const text of attempts) {
      realClick(el);
      await sleep(150);
      const input = el.tagName === 'INPUT' ? el : document.activeElement && document.activeElement.tagName === 'INPUT' ? document.activeElement : null;
      if (input) await typeInto(input, text);
      let options = [];
      for (let i = 0; i < 12 && !options.length; i++) { await sleep(250); options = visibleOptions(); }
      const opt = yn ? bestOption(options, yn) : bestOption(options, full) || bestOption(options, text);
      if (opt) {
        realClick(opt.el);
        await sleep(200);
        return 'filled';
      }
      const target = input || el;
      key(target, 'Escape', 'keydown');
      if (input) { setNativeValue(input, ''); fire(input, 'input'); }
      target.blur();
      await sleep(100);
    }
    return 'nooption';
  }

  async function fillOne(field, value, k, profile) {
    switch (field.kind) {
      case 'text':
      case 'textarea': return fillText(field, value, k, profile);
      case 'select': return fillSelect(field, value);
      case 'radio': return fillChoiceGroup(field, value);
      case 'checkbox': return field.group ? fillChoiceGroup(field, value) : fillCheckbox(field, value);
      case 'combobox': return fillCombobox(field, value, k, profile);
      default: return 'skipped';
    }
  }

  // Try the profile value, then option_aliases for dropdowns/radios.
  async function fillField(field, value, k, profile) {
    const choice = ['select', 'radio', 'combobox'].includes(field.kind) || (field.kind === 'checkbox' && field.group);
    const aliases = choice ? [].concat((profile.option_aliases || {})[k] || []) : [];
    let r = await fillOne(field, value, k, profile);
    for (const alt of aliases) {
      if (r === 'filled') break;
      r = await fillOne(field, alt, k, profile);
    }
    return r;
  }

  root.JFFill = { fillField, fillFile, realClick, sleep };
})(self);
