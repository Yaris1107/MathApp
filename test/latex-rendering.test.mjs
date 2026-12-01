import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

// 1. Test safeRenderMathJaxToElement & formatMathMarkdown in vmo_db_ui.js
{
  const dom = new JSDOM(`<!doctype html><html><body><div id="box"></div></body></html>`, {
    runScripts: 'outside-only',
    url: 'https://example.test/'
  });
  const { window } = dom;
  window.MathJax = { typesetPromise: async () => {}, typesetClear: () => {} };
  window.VMOAuth = { getSession: () => ({ role: 'student', username: 'u' }) };
  window.eval(fs.readFileSync(new URL('../vmo_db_ui.js', import.meta.url), 'utf8'));

  const box = window.document.getElementById('box');

  // Case A: ^ followed by prose must NOT swallow the rest of the sentence into math
  window.safeRenderMathJaxToElement(box, 'Xét biểu thức x^2 cộng với hằng số và chứng minh bất đẳng thức.');
  assert.ok(box.innerHTML.includes('$x^2$ cộng với hằng số'), 'Should wrap x^2 cleanly and leave prose outside math');

  // Case B: \frac{x_n}{2} must NOT get double-wrapped as \frac{$x_n$}{2}
  window.safeRenderMathJaxToElement(box, 'Ta có \\frac{x_n}{2} và x_{n+1} = x_n + 1.');
  assert.ok(!box.innerHTML.includes('$x_n$}{2}'), 'Must not nest $ inside \\frac');
  assert.ok(box.innerHTML.includes('$\\frac{x_n}{2}$'), 'Should wrap \\frac{x_n}{2} cleanly');

  // Case C: < and > inside math must be HTML-escaped so browser does not parse them as tags
  window.safeRenderMathJaxToElement(box, 'Với $0 < a < b$ và $x_\\frac{1}{2}$ ta có $a_i_j$.');
  assert.ok(box.innerHTML.includes('0 &lt; a &lt; b'), 'Inequalities in math must be HTML-escaped');
  assert.ok(box.innerHTML.includes('_{\\frac{1}{2}}'), 'Missing open brace on _\\frac should be repaired');
  assert.ok(box.innerHTML.includes('a_{i_j}'), 'Double subscript should be repaired');

  // Case D: Unpaired single $ alongside valid $$...$$ should balance cleanly
  window.safeRenderMathJaxToElement(box, '$$x^2 + 1 = 0$$ và $y = 2');
  const textContent = box.textContent || '';
  assert.ok(textContent.includes('$$x^2 + 1 = 0$$'), 'Display math block preserved');
  assert.ok(textContent.includes('$y = 2 $'), 'Unpaired single $ balanced');

  window.close();
}

// 2. Test ai_decomposer.js escaping < and > inside math and repairing control chars
{
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="problem-item" id="q1"><div class="problem-id">Câu 1</div><div class="problem-content">Cho $x > 0$.</div></div>
  </body></html>`, { runScripts: 'outside-only', url: 'https://example.test/' });
  const { window } = dom;
  window.MathJax = { typesetPromise: async () => {} };
  window.fetch = async () => ({
    ok: true,
    json: async () => ({
      success: true,
      data: {
        decomposer: {
          title: 'Bài 1',
          summary: 'Chứng minh $0 < x_n < y_n$ với $\\frac{1}{2}$ và \frac{a}{b}.',
          steps: [
            { id: 's1', label: 'Bước 1', hint: 'Xét $x_{n+1} = x_n + 1/x_n$ khi $x < y$.', keyIdea: 'Đánh giá $x_\\frac{1}{2}$' }
          ]
        }
      }
    })
  });
  window.eval(fs.readFileSync(new URL('../ai_decomposer.js', import.meta.url), 'utf8'));
  const trigger = window.document.getElementById('q1');
  await window.openProblemDecomposer(trigger);
  const panelHtml = trigger.querySelector('.decomposer-container, .ai-decomposer-panel, [data-decomposer-panel]')?.innerHTML || trigger.innerHTML;
  assert.ok(panelHtml.includes('0 &lt; x_n &lt; y_n') || panelHtml.includes('0 < x_n < y_n'), 'Math with < must not be eaten as HTML tag');
  assert.ok(!panelHtml.includes('\f'), 'Form-feed control char must be repaired to \\frac');
  window.close();
}

console.log('LaTeX rendering & normalization across modules: OK');
