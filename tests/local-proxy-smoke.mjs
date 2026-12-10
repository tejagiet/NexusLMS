const base = 'http://localhost:5173/api';
const password = process.env.DEMO_PASSWORD;
if (!password) throw new Error('DEMO_PASSWORD is required');

for (const role of ['principal', 'student']) {
  const login = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: role + '@demo.nexus.invalid', password })
  });
  if (!login.ok) throw new Error(`${role} sign-in returned ${login.status}`);
  const { token } = await login.json();
  const paths = role === 'principal'
    ? ['/auth/me', '/courses', '/students', '/students/analytics', '/students/departments', '/academics/tree', '/monitoring/executive', '/admin/academic-structure']
    : ['/auth/me', '/courses', '/rankings', '/auth/student-profile'];
  for (const path of paths) {
    const response = await fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
    const expected = path === '/admin/academic-structure' ? 403 : 200;
    if (response.status !== expected) {
      const body = await response.text();
      throw new Error(`${role} ${path} returned ${response.status}: ${body.slice(0, 300)}`);
    }
    console.log(`${role} ${path}: ${response.status}`);
  }
}
