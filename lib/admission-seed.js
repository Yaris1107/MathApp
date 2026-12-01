import fs from 'node:fs';
import { specializedSchool } from './specialized-schools.js';

let cachedSeedPromise = null;
let seededInProcess = false;

function slugKey(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
}

export function loadAdmissionSeedExams() {
  const raw = fs.readFileSync(new URL('../data/admission-exams-2018-2026.json', import.meta.url), 'utf8');
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed?.exams) ? parsed.exams : [];
}

export async function ensureAdmissionSeedData(db) {
  if (seededInProcess || !db) return { seeded: 0, skipped: true };
  if (cachedSeedPromise) return cachedSeedPromise;

  cachedSeedPromise = (async () => {
    const exams = loadAdmissionSeedExams();
    if (!exams.length) {
      seededInProcess = true;
      return { seeded: 0 };
    }

    const existingRows = await db.collection('exams')
      .find({ category: 'specialized-admission', status: { $ne: 'deleted' } }, { projection: { _id: 0, examKey: 1 } })
      .toArray();
    const existingKeys = new Set(existingRows.map(r => r.examKey).filter(Boolean));

    const now = new Date();
    let seededCount = 0;

    for (const item of exams) {
      const school = specializedSchool(item.schoolId);
      if (!school) continue;
      const yearSlug = slugKey(item.year);
      const dayNumber = 1;
      const targetAnchor = `admission-${school.id}-${yearSlug}`;
      const examKey = `specialized_admission:${school.id}:${yearSlug}:day-${dayNumber}`;
      const setKey = `specialized_admission:${targetAnchor}:day-${dayNumber}`;

      if (existingKeys.has(examKey)) continue;

      const schoolMetadata = {
        schoolId: school.id,
        schoolName: school.name,
        schoolAuthority: school.authority,
        provinceId: school.provinceId
      };

      const examDoc = {
        ...schoolMetadata,
        examKey,
        setKey,
        title: item.title,
        category: 'specialized-admission',
        year: item.year,
        day: 'Ngày 1',
        dayNumber,
        province: school.province,
        region: school.region,
        provinceOrder: 0,
        duration: 150,
        examDate: '',
        description: `Đề thi tuyển sinh vào lớp 10 Chuyên Toán (${item.year}) — ${school.name}`,
        targetAnchor,
        sourceImageCount: 0,
        hasImages: false,
        origin: 'seed-2018-2026',
        ocrConfidence: 'verified',
        status: 'published',
        updatedBy: 'system-seed',
        updatedAt: now
      };

      const setDoc = {
        ...schoolMetadata,
        key: setKey,
        contentType: 'specialized_admission_exam',
        title: item.title,
        group: 'specialized_admission',
        origin: 'seed-2018-2026',
        year: item.year,
        province: school.province,
        region: school.region,
        order: 0,
        status: 'published',
        updatedBy: 'system-seed',
        updatedAt: now
      };

      const [savedExam, savedSet] = await Promise.all([
        db.collection('exams').findOneAndUpdate(
          { examKey },
          { $set: examDoc, $setOnInsert: { createdBy: 'system-seed', createdAt: now } },
          { upsert: true, returnDocument: 'after' }
        ),
        db.collection('content_sets').findOneAndUpdate(
          { key: setKey },
          { $set: setDoc, $setOnInsert: { createdAt: now } },
          { upsert: true, returnDocument: 'after' }
        )
      ]);

      if (!savedExam?._id || !savedSet?._id) continue;

      const operations = (item.questions || []).map(q => {
        const questionNumber = Number(q.questionNumber) || 1;
        const contentKey = `${setKey}:question-${questionNumber}`;
        return {
          updateOne: {
            filter: { contentKey },
            update: {
              $set: {
                ...schoolMetadata,
                contentKey,
                setId: savedSet._id,
                setKey,
                setTitle: item.title,
                examId: String(savedExam._id),
                examKey,
                sourceType: 'specialized_admission_question',
                sourceGroup: 'specialized_admission',
                origin: 'seed-2018-2026',
                title: q.shortLabel || `Câu ${questionNumber}`,
                shortLabel: q.shortLabel || `Câu ${questionNumber}`,
                questionNumber,
                day: 'Ngày 1',
                dayNumber,
                order: 100 + questionNumber,
                orderNumber: questionNumber,
                maxScore: 0,
                topic: q.topic || 'Toán chuyên THCS',
                content: q.content,
                referenceSolution: '',
                contentFormat: 'html-latex',
                frontendAnchor: targetAnchor,
                legacyIds: [`${targetAnchor}-day-1-Cau_${questionNumber}`],
                allowSubmission: true,
                allowAiEvaluation: true,
                status: 'published',
                version: 1,
                updatedBy: 'system-seed',
                updatedAt: now
              },
              $setOnInsert: { createdBy: 'system-seed', createdAt: now }
            },
            upsert: true
          }
        };
      });

      if (operations.length) {
        await db.collection('problems').bulkWrite(operations);
      }
      seededCount++;
    }

    seededInProcess = true;
    return { seeded: seededCount };
  })().finally(() => {
    cachedSeedPromise = null;
  });

  return cachedSeedPromise;
}
