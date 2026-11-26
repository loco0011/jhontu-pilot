// detect.js — Node/Playwright wrapper around the shared in-page detector (extension/core/detect-core.js).
const { collectFields, markFields } = require('./extension/core/detect-core');

async function scanFrame(frame, scope = null) {
  try {
    return await frame.evaluate(collectFields, scope);
  } catch {
    return []; // detached / about:blank / cross-process frame that went away
  }
}

async function markFrame(frame, marks) {
  try {
    await frame.evaluate(markFields, marks);
  } catch {}
}

module.exports = { scanFrame, markFrame };
