// detect-core.js — collectFields() / markFields() run INSIDE a page frame.
// Shared: the Node tool passes them to frame.evaluate(); the extension's content script calls them directly.
// They must stay self-contained (no outside variables) for frame.evaluate to serialise them.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JFDetect = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // scope: optional CSS selector — only look inside that element (e.g. the Easy Apply modal)
  function collectFields(scope) {
    const root = scope ? document.querySelector(scope) : document;
    if (!root) return [];
    const norm = (s) =>
      (s || '')
        .toLowerCase()
        .replace(/[^a-z0-9+]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    // name/id attributes: split camelCase + snake_case ("firstName" -> "first name")
    const attr = (s) => norm((s || '').replace(/([a-z])([A-Z])/g, '$1 $2'));
    const clip = (s, n = 200) => (s.length > n ? s.slice(0, n) : s);
    const textOf = (el) => (el ? (el.innerText || el.textContent || '').trim() : '');

    const isVisible = (el) => {
      if (!el || !el.getBoundingClientRect) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity || '1') > 0.05;
    };

    let counter = window.__jfCounter || 0;
    const tag = (el) => {
      if (!el.dataset.jf) el.dataset.jf = 'jf' + ++counter;
      return el.dataset.jf;
    };

    // label text without the text of nested controls / options
    const labelText = (lab) => {
      // only visible text nodes: skips hidden helper/error text ("No location found…")
      const parts = [];
      const w = document.createTreeWalker(lab, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const p = w.currentNode.parentElement;
        if (!p || p.closest('select,textarea,option,button,[role=listbox]')) continue;
        if (p.checkVisibility && !p.checkVisibility()) continue;
        parts.push(w.currentNode.textContent);
      }
      const t = parts.join(' ').replace(/\s+/g, ' ').trim();
      return t || (lab.textContent || '').trim(); // label itself hidden (custom radios) -> raw text
    };

    const byIds = (ids) =>
      (ids || '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .map(textOf)
        .join(' ');

    // nearest preceding text: previous siblings of the element and its ancestors
    const nearbyText = (el) => {
      let node = el;
      for (let depth = 0; depth < 5 && node && node !== document.body; depth++) {
        let sib = node.previousElementSibling;
        let hops = 0;
        while (sib && hops < 3) {
          const hasControls = sib.matches('input,select,textarea') || sib.querySelector('input:not([type=hidden]),select,textarea');
          const t = textOf(sib);
          if (t && !hasControls) return clip(t);
          if (hasControls) break;
          sib = sib.previousElementSibling;
          hops++;
        }
        node = node.parentElement;
      }
      return '';
    };

    const rawLabels = (el) => {
      const parts = [];
      if (el.labels) for (const l of el.labels) parts.push(labelText(l));
      if (!parts.length && el.id) {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) parts.push(labelText(l));
      }
      const lb = byIds(el.getAttribute('aria-labelledby'));
      if (lb) parts.push(lb);
      const al = el.getAttribute('aria-label');
      if (al) parts.push(al);
      const ad = byIds(el.getAttribute('aria-describedby'));
      const uniq = [];
      for (const p of parts.map((x) => x.trim()).filter(Boolean)) if (!uniq.some((u) => norm(u).includes(norm(p)))) uniq.push(p);
      return { label: uniq.join(' '), describedBy: ad };
    };

    // phone inputs with a country-code dropdown next to them (Greenhouse, intl-tel-input)
    const hasDialCodePicker = (el) => {
      let n = el.parentElement;
      for (let i = 0; i < 4 && n; i++, n = n.parentElement) {
        for (const c of n.querySelectorAll('select,[role=combobox],button,[class*="flag"],[class*="country"]')) {
          if (c === el) continue;
          const t = ((c.getAttribute('aria-label') || '') + ' ' + (c.className && c.className.baseVal === undefined ? c.className : '') + ' ' + textOf(c)).toLowerCase();
          if (/country|dial|flag|\+\d{1,3}/.test(t)) return true;
        }
      }
      return false;
    };

    const isRequired = (el, label) =>
      !!(el.required || el.getAttribute('aria-required') === 'true' || /\*/.test(label || ''));

    // first visible element at or above el — used for outlining
    const highlightTarget = (el) => {
      let n = el;
      for (let i = 0; i < 6 && n; i++, n = n.parentElement) if (isVisible(n)) return n;
      return null;
    };

    const out = [];
    const seenGroups = new Set();
    const controls = root.querySelectorAll(
      'input, textarea, select, [role=combobox], button[aria-haspopup=listbox]'
    );

    for (const el of controls) {
      const tagName = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || (tagName === 'input' ? 'text' : tagName)).toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'image', 'search', 'password'].includes(type) && tagName === 'input') continue;
      if (el.disabled || el.readOnly && el.getAttribute('role') !== 'combobox') continue;
      // react-select etc. render a role=combobox wrapper AND an inner input; keep the input.
      if (tagName !== 'input' && tagName !== 'button' && el.getAttribute('role') === 'combobox' && el.querySelector('input')) continue;

      let kind;
      if (tagName === 'select') kind = 'select';
      else if (tagName === 'textarea') kind = 'textarea';
      else if (type === 'radio') kind = 'radio';
      else if (type === 'checkbox') kind = 'checkbox';
      else if (type === 'file') kind = 'file';
      else if (el.getAttribute('role') === 'combobox' || tagName === 'button' || el.getAttribute('aria-autocomplete') === 'list') kind = 'combobox';
      // plain text input with an autocomplete dropdown next to it (Lever location, etc.)
      else if (tagName === 'input' && type === 'text' && el.parentElement &&
        el.parentElement.querySelector(':scope > [class*="dropdown"], :scope > [class*="autocomplete"], :scope > [class*="suggest"]')) kind = 'combobox';
      else if (tagName === 'input') kind = 'text';
      else kind = 'combobox';

      const hl = highlightTarget(el);
      // radios/checkboxes/files are often visually hidden behind custom UI — use their wrapper.
      // radios/checkboxes/files are often visually hidden behind custom UI: accept them when the input
      // itself is rendered (e.g. opacity 0) or its direct parent is visible — but never inside a
      // display:none ancestor (hidden steps of multi-step popups).
      const rendered = (n) => !!n && (n.checkVisibility ? n.checkVisibility() : n.offsetParent !== null);
      const visible = kind === 'file' || kind === 'radio' || kind === 'checkbox'
        ? !!hl && (rendered(el) || (rendered(el.parentElement) && isVisible(el.parentElement)))
        : isVisible(el);
      if (!visible && kind !== 'file') continue;

      const nameAttr = el.getAttribute('name') || '';
      const idAttr = el.id || '';

      // ---- radio / checkbox groups (same name, >1 member) ----
      if ((kind === 'radio' || kind === 'checkbox') && nameAttr) {
        const members = [...document.querySelectorAll(`input[type=${kind}][name="${CSS.escape(nameAttr)}"]`)];
        if (members.length > 1 || kind === 'radio') {
          if (seenGroups.has(kind + nameAttr)) continue;
          seenGroups.add(kind + nameAttr);
          // common ancestor of the group
          let container = members[0].parentElement;
          while (container && !members.every((m) => container.contains(m))) container = container.parentElement;
          const fieldset = members[0].closest('fieldset');
          const legend = fieldset && fieldset.querySelector('legend');
          const rg = members[0].closest('[role=radiogroup],[role=group]');
          let groupLabel = '';
          if (legend) groupLabel = textOf(legend);
          if (!groupLabel && rg) groupLabel = byIds(rg.getAttribute('aria-labelledby')) || rg.getAttribute('aria-label') || '';
          if (!groupLabel && container) groupLabel = nearbyText(container);
          const options = members.map((m) => ({
            jf: tag(m),
            text: rawLabels(m).label || m.value || '',
            value: m.value,
            checked: m.checked,
          }));
          out.push({
            jf: tag(members[0]),
            kind,
            group: true,
            inputType: type,
            primary: norm(groupLabel),
            secondary: attr(nameAttr + ' ' + idAttr),
            rawLabel: clip(groupLabel),
            required: members.some((m) => m.required) || /\*/.test(groupLabel),
            hasValue: members.some((m) => m.checked),
            options,
            visible: true,
          });
          continue;
        }
      }

      const { label, describedBy } = rawLabels(el);
      const placeholder = el.getAttribute('placeholder') || '';
      const nearby = label ? '' : nearbyText(el);
      let primary = label || nearby;
      // for file inputs Greenhouse/Lever put the "Resume/CV" text on a wrapper, not a <label>
      if (kind === 'file' && !primary) primary = nearbyText(el.parentElement || el);

      let hasValue = false;
      let options;
      if (kind === 'select') {
        options = [...el.options].map((o, i) => ({ index: i, text: o.text.trim(), value: o.value }));
        const sel = el.options[el.selectedIndex];
        hasValue = !!(sel && sel.value && !/^(select|choose|please|--|none)/i.test(sel.text.trim()));
      } else if (kind === 'checkbox') {
        hasValue = el.checked;
      } else if (kind === 'file') {
        hasValue = !!(el.files && el.files.length);
      } else if (kind === 'combobox') {
        // react-select shows the chosen value in a sibling; Workday shows it as button text
        const box = el.closest('[class*="container"],[class*="control"],[data-automation-id]') || el.parentElement;
        const shown = box && box.querySelector('[class*="single-value"],[class*="singleValue"],[class*="multi-value"],[class*="multiValue"]');
        const btnText = tagName === 'button' ? textOf(el) : '';
        hasValue = !!((el.value || '').trim() || (shown && textOf(shown)) || (btnText && !/^(select|choose)/i.test(btnText)));
      } else {
        hasValue = !!(el.value || '').trim();
      }

      out.push({
        jf: tag(el),
        kind,
        group: false,
        inputType: type,
        primary: norm(primary), // aria-describedby (help text) is deliberately NOT matched
        secondary: (norm(placeholder) + ' ' + attr([nameAttr, idAttr, el.getAttribute('autocomplete') || ''].join(' '))).trim(),
        dialCodeNearby: kind === 'text' && hasDialCodePicker(el),
        rawLabel: clip(primary || placeholder || nameAttr || idAttr),
        required: isRequired(el, label),
        hasValue,
        options,
        maxLength: el.maxLength > 0 ? el.maxLength : 0,
        visible,
      });
    }
    window.__jfCounter = counter;
    return out;
  }

  // Mark fields in the page: state = 'filled' | 'empty'. Runs inside the page.
  function markFields(marks) {
    if (!document.getElementById('__jf_style')) {
      const s = document.createElement('style');
      s.id = '__jf_style';
      s.textContent = `
        [data-jf-state="filled"]{outline:2px solid #16a34a !important;outline-offset:2px !important}
        [data-jf-state="empty"]{outline:3px solid #dc2626 !important;outline-offset:2px !important}`;
      (document.head || document.documentElement).appendChild(s);
    }
    document.querySelectorAll('[data-jf-state]').forEach((n) => n.removeAttribute('data-jf-state'));
    const isVisible = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width >= 2 && r.height >= 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity || '1') > 0.05;
    };
    for (const { jf, state, kind } of marks) {
      let el = document.querySelector(`[data-jf="${jf}"]`);
      if (!el) continue;
      // outline the whole group/wrapper for radios, checkboxes, files and custom dropdowns
      if (kind === 'radio' || kind === 'checkbox') {
        el = el.closest('fieldset,[role=radiogroup],[role=group],ul,.application-field') || el.parentElement || el;
      } else if (kind === 'combobox') {
        el = el.closest('[class*="control"]') || el;
      } else if (kind === 'file') {
        let n = el;
        for (let i = 0; i < 6 && n && !isVisible(n); i++) n = n.parentElement;
        el = n || el;
      }
      el.setAttribute('data-jf-state', state);
    }
  }

  return { collectFields, markFields };
});
