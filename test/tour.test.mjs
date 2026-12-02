import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const tourCode = fs.readFileSync(new URL('../tour.js', import.meta.url), 'utf8');

const dom = new JSDOM(html, { url: 'https://math.test/', runScripts: 'outside-only' });
const { window } = dom;
window.requestAnimationFrame = cb => cb();
window.eval(tourCode);

assert.ok(window.document.getElementById('btnStartTour'), '#btnStartTour must exist in built index.html');
assert.ok(window.VMOGuideTour, 'VMOGuideTour must be exposed on window');

window.VMOGuideTour.start();
assert.equal(window.VMOGuideTour.isActive(), true);
const card = window.document.getElementById('tourTooltipCard');
assert.ok(card, 'Tour tooltip card must be rendered');
assert.ok(card.textContent.includes('1 /'), 'Step 1 counter must be visible');

// Step 1 is welcome (no action required) -> click Next -> Step 2 (education-level, action-gated)
window.document.getElementById('tourNextBtn').click();
assert.ok(card.textContent.includes('2 /'), 'Advanced to step 2');
assert.equal(window.document.getElementById('tourNextBtn').disabled, true, 'Next button must be disabled until user clicks education level');

// Clicking an education level button completes step 2 and advances to step 3
const levelBtn = window.document.querySelector('.education-level-button:not([hidden])');
assert.ok(levelBtn);
levelBtn.click();
await new Promise(r => setTimeout(r, 450));
assert.ok(card.textContent.includes('3 /'), 'Auto-advanced to step 3 after completing step 2');

window.VMOGuideTour.stop();
assert.equal(window.VMOGuideTour.isActive(), false);
assert.equal(window.document.getElementById('tourTooltipCard'), null);
dom.window.close();

console.log('Interactive user guide tour: OK');
