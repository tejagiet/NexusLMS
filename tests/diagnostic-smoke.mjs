const base = 'http://localhost:5173/api';
const password = process.env.DEMO_PASSWORD;
if (!password) throw new Error('DEMO_PASSWORD is required');
const routes = [
  '/auth/me', '/auth/student-profile', '/courses', '/courses/counts',
  '/students', '/students/analytics', '/students/departments',
  '/admin/academic-structure', '/admin/users', '/storage/usage',
  '/academic-notices', '/daily-learning/today', '/daily-learning/notifications',
  '/monitoring/faculty', '/monitoring/department', '/monitoring/institution',
  '/monitoring/summary', '/rankings'
];
let failures = 0;
for (const role of ['student', 'lecturer', 'hod', 'viceprincipal', 'principal', 'admin']) {
  const response = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: role + '@demo.nexus.invalid', password }) });
  console.log(role, 'login', response.status);
  if (!response.ok) continue;
  const { token } = await response.json();
  for (const route of routes) {
    const result = await fetch(base + route, { headers: { Authorization: 'Bearer ' + token } });
    if (result.status >= 500) { failures++; console.log(role, route, result.status, (await result.text()).slice(0, 200)); }
  }
  const courses = await fetch(base + '/courses', { headers: { Authorization: 'Bearer ' + token } }).then(r => r.json());
  for (const course of Array.isArray(courses) ? courses.slice(0, 5) : []) {
    for (const route of [`/courses/${course.id}`, `/courses/${course.id}/assignments`, `/courses/${course.id}/practicals`, `/courses/${course.id}/audience`]) {
      const result = await fetch(base + route, { headers: { Authorization: 'Bearer ' + token } });
      if (result.status >= 500) { failures++; console.log(role, route, result.status, (await result.text()).slice(0, 200)); }
    }
  }
}
if (failures) process.exitCode = 1;
else console.log('No 5xx responses across available role/page combinations.');
