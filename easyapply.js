// easyapply.js — step through LinkedIn's Easy Apply popup: fill each step, click Next/Review,
// and STOP before "Submit application". The submit click is always yours.
const MODAL = '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], div[role=dialog][aria-labelledby*="easy-apply" i]';
const ERRORS = '.artdeco-inline-feedback--error, [data-test-form-element-error-messages], .fb-dash-form-element-error';

// Only these buttons may ever be clicked by the helper.
const SAFE_BUTTON = /^(next|continue|continue to next step|review|review your application)$/i;
const FORBIDDEN = /submit|send|apply now|done/i;

async function modalOpen(page) {
  return page.locator(MODAL).first().isVisible().catch(() => false);
}

async function openEasyApply(page) {
  if (await modalOpen(page)) return true;
  const btn = page
    .locator('button.jobs-apply-button, button[aria-label^="Easy Apply" i], a[aria-label^="Easy Apply" i], button:has-text("Easy Apply")')
    .filter({ visible: true })
    .first();
  if (!(await btn.count())) return false;
  const label = ((await btn.getAttribute('aria-label')) || (await btn.innerText())).trim();
  if (!/easy apply/i.test(label)) return false; // a plain "Apply" goes to the company site
  await btn.click();
  await page.locator(MODAL).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  return modalOpen(page);
}

// Describe the modal's buttons so we can decide what (if anything) to click.
async function footerButtons(page) {
  return page.locator(MODAL).first().locator('button').evaluateAll((bs) =>
    bs
      .filter((b) => b.offsetParent !== null && !b.disabled)
      .map((b, i) => {
        b.dataset.jfBtn = String(i);
        return { i, label: (b.getAttribute('aria-label') || b.innerText || '').replace(/\s+/g, ' ').trim(), text: (b.innerText || '').trim() };
      })
  );
}

async function stepSignature(page) {
  return page.locator(MODAL).first().evaluate((m) => {
    const bar = m.querySelector('[role=progressbar]');
    const h = m.querySelector('h3, h2');
    return [bar && bar.getAttribute('aria-valuenow'), h && h.innerText, m.querySelectorAll('input,select,textarea').length].join('|');
  }).catch(() => '');
}

async function hasResumeSelected(page) {
  return page.locator(MODAL).first().evaluate((m) =>
    !!m.querySelector('[class*="document-upload"] [class*="--selected"], [class*="document-upload"] input[type=radio]:checked, [class*="resume"] input[type=radio]:checked')
  ).catch(() => false);
}

// runFill is passed in to avoid a circular require with filler.js
// fillOpts are passed through to runFill (ctc variant, jobTitle for the resume choice)
async function easyApply(page, runFill, { log = console.log, maxSteps = 12, fillOpts = {} } = {}) {
  if (!(await openEasyApply(page))) {
    log('  No Easy Apply button here (external "Apply", or already applied). Click Apply yourself, then type f on the form.');
    return 'no-easy-apply';
  }

  for (let step = 1; step <= maxSteps; step++) {
    await page.waitForTimeout(700 + Math.random() * 600);
    const res = await runFill(page, {
      ...fillOpts,
      scope: MODAL,
      uploadResume: !(await hasResumeSelected(page)),
      log: () => {}, // keep the per-step output short
    });
    const s = res.stats;
    log(`  step ${step}: filled ${s.filled}, already set ${s.prefilled}, unmatched ${s.unmatched}, required still empty ${res.requiredEmpty}`);
    for (const [st, key, label] of res.rows) if (st !== 'filled') log(`     - ${st}: ${label} (${key})`);

    const buttons = await footerButtons(page);
    if (buttons.some((b) => /submit application/i.test(b.label) || /^submit/i.test(b.text))) {
      log('  >>> Reached the final step. Review everything, then click "Submit application" yourself. Type a when done.');
      return 'ready-to-submit';
    }
    if (res.requiredEmpty > 0) {
      log('  Stopped: required fields outlined red need your input. Fill them, then type e to continue.');
      return 'needs-input';
    }
    const next = buttons.find((b) => (SAFE_BUTTON.test(b.label) || SAFE_BUTTON.test(b.text)) && !FORBIDDEN.test(b.label + ' ' + b.text));
    if (!next) {
      log('  Stopped: no Next/Review button found. Finish this step by hand, then type e.');
      return 'needs-input';
    }

    const before = await stepSignature(page);
    await page.locator(MODAL).first().locator(`button[data-jf-btn="${next.i}"]`).click();
    await page.waitForTimeout(1200 + Math.random() * 800);

    const errs = await page.locator(MODAL).first().locator(ERRORS).filter({ visible: true }).allInnerTexts().catch(() => []);
    if (errs.length) {
      log('  Stopped: LinkedIn flagged these — fix them, then type e:');
      for (const e of errs) log('     ! ' + e.replace(/\s+/g, ' ').trim());
      return 'needs-input';
    }
    if (!(await modalOpen(page))) {
      log('  The popup closed. Check the page.');
      return 'closed';
    }
    if ((await stepSignature(page)) === before) {
      log('  Stopped: the step did not advance. Check the popup, then type e.');
      return 'needs-input';
    }
  }
  log('  Stopped after too many steps. Check the popup.');
  return 'needs-input';
}

module.exports = { easyApply, MODAL };
