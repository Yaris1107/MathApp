import assert from 'node:assert/strict';
import { createHarness } from './ai-guide-editor.test.mjs';

const chatRequests = [];
const { window, panel, problemId } = await createHarness({
  persisted: true,
  fetchImpl: async body => {
    chatRequests.push(body);
    if (body.mode === 'explain_chat') {
      return {
        ok: true,
        json: async () => ({
          success: true,
          source: 'gemini_explain_chat',
          data: {
            answer: 'Ta đặt ẩn phụ $t = x^2 \\ge 0$ để đưa về biểu thức bậc nhất theo $t$.',
            suggestedFollowUps: ['Vì sao $t \\ge 0$?', 'Dấu bằng xảy ra khi nào?']
          }
        })
      };
    }
    return { ok: true, json: async () => ({ success: true, data: {} }) };
  }
});

assert.ok(panel, 'AI guide panel should render');
assert.ok(panel.querySelector('.btn-ai-guide-explain-chat'), 'Header should include Explain Chat button');
assert.ok(panel.querySelector('.ai-explain-chat-cta'), 'Body should include Explain Chat CTA after the solution');

const chatHost = panel.querySelector('[data-explain-chat-panel]');
assert.equal(chatHost.hidden, true, 'Explain chat panel starts collapsed');

const opened = window.openExplainChat(problemId);
assert.equal(opened, true);
assert.equal(chatHost.hidden, false, 'Explain chat panel opens on demand');
assert.ok(chatHost.querySelectorAll('.ai-explain-chip').length >= 3, 'Quick starter prompts should render');

const sent = await window.sendExplainChatMessage(problemId, 'Tại sao lại làm như vậy?');
assert.equal(sent, true);
assert.equal(chatRequests.length, 1);
assert.equal(chatRequests[0].mode, 'explain_chat');
assert.equal(chatRequests[0].question, 'Tại sao lại làm như vậy?');
assert.ok(chatRequests[0].solution.includes('Lời giải gốc'), 'Request carries the generated solution');

const messages = chatHost.querySelectorAll('.ai-explain-msg');
assert.equal(messages.length, 2, 'Both user question and AI answer should render');
assert.ok(messages[1].textContent.includes('t = x^2'), 'AI explanation preserves LaTeX math');
assert.equal(chatHost.querySelectorAll('.ai-explain-followup-chip').length, 2, 'Follow-up prompt chips should render');

// Follow-up turn sends prior conversation history
await window.sendExplainChatMessage(problemId, 'Dấu bằng xảy ra khi nào?');
assert.equal(chatRequests.length, 2);
assert.equal(chatRequests[1].messages.length, 2, 'Second turn includes prior user and assistant messages');

window.clearExplainChat(problemId);
assert.equal(chatHost.querySelectorAll('.ai-explain-msg').length, 0, 'Clearing chat resets history');
window.closeExplainChat(problemId);
assert.equal(chatHost.hidden, true, 'Closing chat hides panel');

window.close();
console.log('AI Solution Explainer Chat: OK');
