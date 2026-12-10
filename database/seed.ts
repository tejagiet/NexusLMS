import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { academicDate } from '../src/server/core';
import { Db } from '../src/server/db';
import type { Category, Role } from '../src/server/types';

const people = [
  ['student', 'Demo Asha Rao', 'STUDENT'],
  ['student2', 'Demo Kiran Shah', 'STUDENT'],
  ['lecturer', 'Demo Mira Sen', 'LECTURER'],
  ['lab', 'Demo Arun Menon', 'LAB_TECHNICIAN'],
  ['hod', 'Demo Kavya Iyer', 'HOD'],
  ['viceprincipal', 'Demo Dev Patel', 'VICE_PRINCIPAL'],
  ['principal', 'Demo Nila Das', 'PRINCIPAL'],
  ['admin', 'Demo Rohan Mehta', 'ADMIN']
] as const;

const catalog: [string, string, Category][] = [
  ['PY101', 'Python Programming', 'MANDATORY'],
  ['AI301', 'Artificial Intelligence', 'ADDITIONAL'],
  ['JV201', 'Java Programming', 'ELECTIVE'],
  ['DB202', 'Database Management Systems', 'MANDATORY'],
  ['IT203', 'Internet of Things', 'ADDITIONAL'],
  ['OS204', 'Operating Systems', 'ELECTIVE'],
  ['CN205', 'Computer Networks', 'ELECTIVE']
];

export async function seed(db: Db) {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo seeding is disabled in production');
  const password = process.env.DEMO_PASSWORD;
  if (!password || password.length < 8) throw new Error('Set DEMO_PASSWORD to a unique development password of at least 8 characters');
  const hashed = await hash(password);

  await db.execute(
    `INSERT INTO "Department" ("id", "code", "name") VALUES ($1, 'DEMO-CSE', 'Demo Computer Science')
     ON CONFLICT ("code") DO NOTHING`,
    [randomUUID()]
  );
  const department = await db.queryOne<{ id: string }>(`SELECT "id" FROM "Department" WHERE "code" = 'DEMO-CSE'`);
  if (!department) throw new Error('Unable to load seeded department');

  const users: { id: string }[] = [];
  for (const [index, [handle, name, role]] of people.entries()) {
    const email = handle + '@demo.nexus.invalid';
    const pin = role === 'STUDENT' ? 'DEMO-PIN-' + (index + 1) : null;
    const employeeId = role === 'STUDENT' ? null : 'DEMO-EMP-' + (index + 1);
    const deptId = role === 'ADMIN' ? null : department.id;
    const existing = pin
      ? await db.queryOne<{ id: string }>(`SELECT "id" FROM "User" WHERE "pin" = $1`, [pin])
      : await db.queryOne<{ id: string }>(`SELECT "id" FROM "User" WHERE "employeeId" = $1`, [employeeId]);

    if (existing) {
      users.push(existing);
    } else {
      const inserted = await db.queryOne<{ id: string }>(
        `INSERT INTO "User" ("id", "email", "name", "roles", "password", "departmentId", "pin", "employeeId")
         VALUES ($1, $2, $3, ARRAY[$4::"Role"], $5, $6, $7, $8)
         RETURNING "id"`,
        [randomUUID(), email, name, role as Role, hashed, deptId, pin, employeeId]
      );
      if (!inserted) throw new Error('Unable to seed user ' + email);
      users.push(inserted);
    }
  }

  for (const [index, [subjectCode, title, category]] of catalog.entries()) {
    const id = '9c2c9616-c7af-4d02-9a22-' + String(index + 1).padStart(12, '0');
    const existingCourse = await db.queryOne<{ id: string }>(`SELECT "id" FROM "Course" WHERE "id" = $1`, [id]);
    if (!existingCourse) {
      await db.execute(
        `INSERT INTO "Course" ("id", "title", "subjectCode", "category", "status", "ownerId", "departmentId", "description", "semester", "branch")
         VALUES ($1, $2, $3, $4::"Category", 'PUBLISHED'::"CourseStatus", $5, $6, $7, $8, 'Computer Science')`,
        [
          id,
          title,
          subjectCode,
          category,
          users[index === 4 ? 3 : 2].id,
          department.id,
          'Fictional demonstration course for the diploma curriculum. Explore the foundations of ' + title.toLowerCase() + ' and practice with introductory exercises.',
          index === 0 ? 'First Year (Semesters 1 and 2)' : 'Semester 3'
        ]
      );
      await db.execute(
        `INSERT INTO "Lesson" ("id", "courseId", "title", "unit", "chapter", "duration", "position")
         VALUES ($1, $2, $3, 'Unit 1', 'Getting started', 60, 1)`,
        [randomUUID(), id, 'Introduction to ' + title]
      );
    }
    if (category === 'MANDATORY' || index === 1) {
      await db.execute(
        `INSERT INTO "Enrollment" ("id", "courseId", "userId") VALUES ($1, $2, $3)
         ON CONFLICT ("courseId", "userId") DO NOTHING`,
        [randomUUID(), id, users[0].id]
      );
    }
  }

  const noticeId = '9c2c9616-c7af-4d02-9a22-000000000100';
  await db.execute(
    `INSERT INTO "Notice" ("id", "authorId", "departmentId", "title", "body", "published")
     VALUES ($1, $2, $3, 'Welcome to the demo workspace', $4, TRUE)
     ON CONFLICT ("id") DO NOTHING`,
    [
      noticeId,
      users[2].id,
      department.id,
      'These accounts and courses are fictional. For the full learning workflow, publish a new course after attaching a demo MP4.'
    ]
  );
  console.log('Fictional demo accounts and courses seeded. Academic date: ' + academicDate());
}

if (require.main === module) {
  const db = new Db();
  void seed(db)
    .catch(error => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    })
    .finally(() => db.onModuleDestroy());
}
