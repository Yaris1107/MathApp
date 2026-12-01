import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { loadAdmissionSeedExams, ensureAdmissionSeedData } from '../lib/admission-seed.js';
import { specializedSchool } from '../lib/specialized-schools.js';

const exams = loadAdmissionSeedExams();
assert.equal(exams.length, 75, 'Must contain all 75 exams from 2018-2026');

const anchors = new Set();
for (const exam of exams) {
  const school = specializedSchool(exam.schoolId);
  assert.ok(school, `Valid specialized school for ${exam.schoolId}`);
  assert.match(exam.year, /^20\d{2}-20\d{2}$/);
  assert.ok(exam.questions.length >= 4 && exam.questions.length <= 6, `Exam #${exam.index} question count`);
  assert.ok(!anchors.has(exam.targetAnchor), `Unique targetAnchor ${exam.targetAnchor}`);
  anchors.add(exam.targetAnchor);

  for (const q of exam.questions) {
    assert.equal(((q.content.match(/(?<!\\)\$/g) || []).length) % 2, 0, `Balanced $ in #${exam.index} Q${q.questionNumber}`);
    assert.ok(!/[√∠⊥∥≡⋅]/.test(q.content), `No raw unicode math symbol in #${exam.index} Q${q.questionNumber}`);
  }
}

// Verify idempotent seeding into isolated mock DB
const stores = new Map([['exams', []], ['content_sets', []], ['problems', []]]);
const matches = (doc, query) => Object.entries(query).every(([k, v]) => {
  if (v && typeof v === 'object' && '$ne' in v) return doc[k] !== v.$ne;
  return String(doc[k]) === String(v);
});
const mockDb = {
  collection(name) {
    const rows = stores.get(name);
    return {
      async countDocuments(q) { return rows.filter(r => matches(r, q)).length; },
      find(q) { return { async toArray() { return rows.filter(r => matches(r, q)); } }; },
      async findOneAndUpdate(q, u) {
        let row = rows.find(r => matches(r, q));
        if (!row) { row = { _id: new ObjectId(), ...u.$setOnInsert, ...q }; rows.push(row); }
        Object.assign(row, u.$set);
        return row;
      },
      async bulkWrite(ops) {
        for (const { updateOne } of ops) {
          let row = rows.find(r => matches(r, updateOne.filter));
          if (!row) { row = { _id: new ObjectId(), ...updateOne.update.$setOnInsert, ...updateOne.filter }; rows.push(row); }
          Object.assign(row, updateOne.update.$set);
        }
        return { ok: 1 };
      }
    };
  }
};

const first = await ensureAdmissionSeedData(mockDb);
assert.equal(first.seeded, 75);
assert.equal(stores.get('exams').length, 75);
assert.equal(stores.get('problems').length, 366);

const second = await ensureAdmissionSeedData(mockDb);
assert.equal(second.seeded, 0, 'Subsequent calls skip re-seeding');

console.log('Admission seed (75 exams / 366 questions, LaTeX & idempotency): OK');
