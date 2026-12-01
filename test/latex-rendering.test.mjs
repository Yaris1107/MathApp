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

// 3. Test AI Red Team & Math DNA LaTeX rendering in ai_guide_engine.js
{
  const dom = new JSDOM(`<!doctype html><html><body><div class="tab-pane active">
    <article class="exam-card"><h3 class="exam-title">Đề</h3>
      <div class="problem-item" id="q-rt"><div class="problem-header"><div class="problem-id"><span>Câu 1</span></div><span class="badge-topic">Dãy số</span></div>
      <div class="problem-content">Cho dãy $x_{n+1}$.</div></div>
    </article>
  </div></body></html>`, { runScripts: 'outside-only', url: 'https://example.test/' });
  const { window } = dom;
  let typesetCount = 0;
  window.VMOAuth = { getSession: () => ({ role: 'student', username: 'u' }) };
  window.MathJax = { typesetPromise: async () => { typesetCount++; }, typesetClear: () => {} };
  window.showVMOToast = () => {};
  window.VMODataService = {
    getLatestAiGuide: async () => ({
      _id: '507f1f77bcf86cd799439011',
      aiGuide: {
        branch: 'Dãy số',
        knowledge: 'Dãy số.',
        intuition: 'Ý tưởng.',
        solution: 'Lời giải đủ dài để kiểm tra phản biện độc lập với tổng quát x_{n+1} = sum_{i=1}^n sqrt(1+x_i) / n và các bước chi tiết tiếp theo trong chứng minh.',
        pitfalls: 'Lưu ý.'
      }
    })
  };
  window.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.mode === 'redteam') {
      return {
        ok: true,
        json: async () => ({
          success: true,
          data: {
            redTeam: {
              verdict: 'concerns',
              summary: 'Cần kiểm tra lại x_{n+1} = sum_{i=1}^n sqrt(1+x_i) / n khi $n \\ge 1$.',
              confirmedObjections: [{
                severity: 'major',
                type: 'edge_case',
                step: 1,
                reason: 'Chưa xét $0 < x_1 < 1$ trong x_{n+1} = sum_{i=1}^n sqrt(1+x_i) / n.',
                proposedFix: 'Bổ sung đánh giá với \\frac{x_1}{n}.',
                counterexample: ''
              }]
            }
          }
        })
      };
    }
    if (body.mode === 'dna') {
      return {
        ok: true,
        json: async () => ({
          success: true,
          data: {
            dna: {
              primaryTechnique: { id: 'induction', label: 'Quy nạp' },
              techniqueTags: [{ id: 'induction', label: 'Quy nạp' }],
              insight: 'Dùng bất đẳng thức cho x_{n+1} = sum_{i=1}^n sqrt(1+x_i) / n.',
              hypothesisDependencies: [{ hypothesis: '$x_1 > 0$', used: true, consequenceIfRemoved: 'Căn thức $\\sqrt{1+x_i}$ không xác định.' }],
              prerequisites: [{ concept: 'BĐT Cauchy–Schwarz', whyNeeded: 'Đánh giá $\\sum_{i=1}^n \\sqrt{1+x_i}$.' }],
              difficulty: 4
            }
          }
        })
      };
    }
    return { ok: true, json: async () => ({ success: true, data: {} }) };
  };
  window.eval(fs.readFileSync(new URL('../geometry_diagram.js', import.meta.url), 'utf8'));
  window.eval(fs.readFileSync(new URL('../ai_guide_engine.js', import.meta.url), 'utf8'));
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await window.openAIGuide(window.document.querySelector('.btn-ai-guide'));
  const panel = window.document.querySelector('.ai-guide-panel');
  const problemId = panel.id.replace('ai-panel-', '');

  await window.openRedTeam(problemId);
  const rtHtml = panel.querySelector('[data-redteam-panel]').innerHTML;
  assert.ok(rtHtml.includes('\\sum_{i=1}^n') && rtHtml.includes('\\sqrt{1+x_i}'), 'Red Team must convert bare sum/sqrt into valid LaTeX');
  assert.ok(rtHtml.includes('0 &lt; x_1 &lt; 1'), 'Red Team must escape < in math HTML');

  await window.openMathDna(problemId);
  const dnaHtml = panel.querySelector('[data-dna-panel]').innerHTML;
  assert.ok(dnaHtml.includes('\\sum_{i=1}^n') && dnaHtml.includes('\\sqrt{1+x_i}'), 'Math DNA must convert bare sum/sqrt into valid LaTeX');
  assert.ok(typesetCount >= 2, 'MathJax.typesetPromise must be called for Red Team and Math DNA panels');

  window.close();
}

// 4. Test MathAppLatex Self-Healing MathJax Interceptor in math_sanitizer.js
{
  const dom = new JSDOM(`<!doctype html><html><body><div id="healer-box"><span>$x_\\frac{1}{2}$</span></div></body></html>`, {
    runScripts: 'outside-only',
    url: 'https://example.test/'
  });
  const { window } = dom;
  window.eval(fs.readFileSync(new URL('../math_sanitizer.js', import.meta.url), 'utf8'));

  let pass = 0;
  const mockMathJax = {
    typesetPromise: async els => {
      pass++;
      for (const el of els) {
        if (pass === 1) {
          el.innerHTML = `<mjx-container><mjx-merror>Missing open brace for subscript</mjx-merror><mjx-assistive-mml><math><semantics><annotation encoding="application/x-tex">x_\\frac{1}{2} + \\tg x</annotation></semantics></math></mjx-assistive-mml></mjx-container>`;
        } else {
          el.innerHTML = `<mjx-container class="healed-ok">${el.textContent}</mjx-container>`;
        }
      }
    }
  };

  window.MathAppLatex.installMathJaxSelfHealer(mockMathJax);
  const box = window.document.getElementById('healer-box');
  await mockMathJax.typesetPromise([box]);

  assert.equal(pass, 2, 'Self-healer must automatically detect mjx-merror and re-typeset repaired TeX');
  assert.equal(box.querySelectorAll('mjx-merror').length, 0, 'No mjx-merror should remain after self-healing');
  assert.ok(box.textContent.includes('_{\\frac{1}{2}}'), 'Missing open brace must be healed');
  assert.ok(box.textContent.includes('\\tan x'), 'Vietnamese \\tg macro must be healed to \\tan');
  window.close();
}

console.log('LaTeX rendering & normalization across modules: OK');
