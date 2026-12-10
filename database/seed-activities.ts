import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { academicDate } from '../src/server/core';
import { Db } from '../src/server/db';

async function addActivities(db: Db) {
  const samples = [
    ['000000000001', 'Python variables', 'Trace a variable assignment and explain the resulting value.'],
    ['000000000002', 'AI classification', 'Describe a classification task and identify its input and label.'],
    ['000000000004', 'Relational keys', 'Compare a primary key with a foreign key using a course enrollment example.']
  ];
  const date = academicDate();
  const deadline = new Date(date + 'T23:59:00+05:30');
  await db.transaction(async tx => {
    for (const [suffix, topic, objectives] of samples) {
      const courseId = '9c2c9616-c7af-4d02-9a22-' + suffix;
      await tx.execute(
        `INSERT INTO "Requirement" ("id", "courseId", "date", "deadline", "unit", "topic", "objectives", "required_activities")
         VALUES ($1, $2, $3, $4, 'Unit 1', $5, $6, $7)
         ON CONFLICT ("courseId", "date") DO NOTHING`,
        [
          randomUUID(),
          courseId,
          date,
          deadline,
          'Demo practice: ' + topic,
          objectives + ' Prepare handwritten notes in your physical notebook and submit to faculty.',
          objectives
        ]
      );
      await tx.execute(
        `INSERT INTO "Assignment" ("id", "courseId", "title", "instructions", "deadline")
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("id") DO NOTHING`,
        ['49be965e-ac75-4c1f-807a-' + suffix, courseId, 'Demo exercise: ' + topic, objectives, deadline]
      );
    }
  });
  console.log('Demo practice activities and assignments are available for ' + date);
}

const db = new Db();
addActivities(db)
  .catch(error => {
    console.error('Activity seed failed', error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => db.onModuleDestroy());
