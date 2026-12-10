const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const web = process.env.NEXUS_DEMO_WEB || 'http://127.0.0.1:5173';
const screenshotDirectory = process.env.NEXUS_SCREENSHOT_DIR || join('docs', 'screenshots');
const screenshot = name => join(screenshotDirectory, name + '.png');

async function main() {
  const env = await fs.readFile('.env', 'utf8');
  const password = process.env.DEMO_PASSWORD || env.match(/^DEMO_PASSWORD=(.+)$/m)?.[1].trim();
  assert.ok(password, 'Configure the fictional demo account password');
  await fs.mkdir(screenshotDirectory, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_BROWSER });
  try {
    async function portal(handle, title, image) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, timezoneId: 'Asia/Kolkata' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(web);
      await page.getByRole('link', { name: 'Sign in' }).click();
      const submit = page.getByRole('button', { name: 'Sign in' });
      await page.getByLabel('Email, student PIN or employee ID').fill(handle + '@demo.nexus.invalid');
      await page.getByLabel('Password', { exact: true }).fill(password);
      await submit.click();
      await page.getByRole('heading', { name: title }).waitFor({ timeout: 15000 }).catch(async error => { throw new Error(await page.locator('body').innerText(), { cause: error }); });
      await page.getByText('Welcome to the demo workspace').waitFor();
      if (image) await page.screenshot({ path: screenshot(image) });
      assert.deepEqual(errors, []);
      return { page, context };
    }
    const student = await portal('student', 'Welcome, Asha Rao', 'student-dashboard');
    await student.page.getByRole('link', { name: 'Course catalog' }).click();
    await student.page.getByRole('heading', { name: 'Course catalog' }).waitFor();
    await student.page.getByRole('heading', { name: 'Java Programming' }).waitFor();
    await student.page.screenshot({ path: screenshot('student-catalog') });
    await student.page.getByRole('link', { name: 'Daily learning' }).click();
    await student.page.getByRole('heading', { name: 'Daily learning & physical notes' }).waitFor();
    await student.page.getByText('No daily learning assigned for this date').waitFor();
    await student.page.screenshot({ path: screenshot('daily-learning') });
    await student.page.setViewportSize({ width: 390, height: 844 });
    await student.page.getByRole('button', { name: 'Open navigation' }).click();
    await student.page.getByRole('link', { name: 'Dashboard' }).click();
    await student.page.getByRole('heading', { name: 'Welcome, Asha Rao' }).waitFor();
    await student.page.screenshot({ path: screenshot('student-mobile') });
    await student.context.close();

    const lecturer = await portal('lecturer', 'Welcome, Mira Sen', 'lecturer-dashboard');
    await lecturer.page.getByRole('link', { name: 'New course' }).click();
    await lecturer.page.getByRole('heading', { name: 'Create a course' }).waitFor();
    await lecturer.page.screenshot({ path: screenshot('course-editor') });
    await lecturer.context.close();

    for (const role of [
      ['lab', 'Welcome, Arun Menon', 'laboratory-dashboard'],
      ['hod', 'Welcome, Kavya Iyer', 'hod-dashboard'],
      ['viceprincipal', 'Welcome, Dev Patel', 'vice-principal-dashboard'],
      ['principal', 'Welcome, Nila Das', 'principal-dashboard'],
      ['admin', 'Welcome, Rohan Mehta', 'administration-dashboard']
    ]) {
      const opened = await portal(...role);
      if (role[0] === 'admin') {
        await opened.page.getByRole('link', { name: 'Administration', exact: true }).click();
        for (const name of ['Add department', 'Add branch', 'Add section']) await opened.page.getByRole('button', { name }).waitFor();
        await opened.page.getByRole('link', { name: 'Accounts', exact: true }).click();
        await opened.page.getByRole('heading', { name: 'Institutional accounts' }).waitFor();
        await opened.page.getByRole('link', { name: 'Students', exact: true }).click();
        await opened.page.getByRole('button', { name: 'Bulk CSV registration' }).click();
        await opened.page.getByRole('button', { name: 'Download CSV template' }).waitFor();
      }
      await opened.context.close();
    }
    const service = await browser.newContext();
    const request = service.request;
    async function call(method, path, token, data) {
      const response = await request.fetch(web + '/api' + path, { method, data, headers: token ? { Authorization: 'Bearer ' + token } : {} });
      assert.ok(response.ok(), method + ' ' + path + ' returned ' + response.status() + ': ' + await response.text());
      return response.json();
    }
    const auth = async name => call('POST', '/auth/login', '', { identifier: name + '@demo.nexus.invalid', password });
    const owner = await auth('lecturer');
    const reviewer = await auth('hod');
    const learner = await auth('student');
    const course = await call('POST', '/courses', owner.token, { title: 'Python variables practice', description: 'Original 12-second demo lesson', subjectCode: 'PYD12', branch: 'CSE', semester: 'Semester 3', category: 'MANDATORY' });
    const coursePath = '/courses/' + course.id;
    const lesson = await call('POST', coursePath + '/lessons', owner.token, { title: 'Introduction to variables', unit: 'Unit 1', chapter: 'Chapter 1', position: 1, duration: 12 });
    const bytes = await fs.readFile('docs/learning/NEXUS_Python_Demo.mp4');
    const media = await call('POST', '/media/upload-url', owner.token, { courseId: course.id, lessonId: lesson.id, name: 'variables.mp4', mime: 'video/mp4', bytes: bytes.length });
    const upload = await request.put(media.url, { data: bytes, headers: { 'Content-Type': 'video/mp4' } });
    assert.ok(upload.ok(), 'MP4 upload failed: ' + upload.status());
    await call('POST', '/media/complete-upload', owner.token, { id: media.id });
    await call('POST', coursePath + '/submit-review', owner.token);
    await call('POST', coursePath + '/approve', reviewer.token);
    await call('POST', coursePath + '/publish', reviewer.token);
    await call('POST', coursePath + '/enroll', owner.token, { studentId: learner.user.id });

    const player = await portal('student', 'Welcome, Asha Rao');
    await player.page.getByRole('link', { name: 'My courses' }).click();
    await player.page.getByRole('article').filter({ hasText: 'Python variables practice' }).getByRole('link', { name: 'Open course' }).click();
    const video = player.page.locator('video');
    await player.page.waitForFunction(() => document.querySelector('video')?.readyState >= 1);
    assert.equal(Math.floor(await video.evaluate(element => element.duration)), 12);
    await player.page.screenshot({ path: screenshot('video-player') });
    const saved = player.page.waitForResponse(response => response.url().endsWith('/learning/progress') && response.ok());
    await video.evaluate(element => { element.currentTime = 5; });
    await saved;
    const progress = await call('GET', coursePath, learner.token);
    assert.equal(progress.lessons[0].progress[0].position, 5);
    await player.page.getByRole('link', { name: 'My courses' }).click();
    await player.page.getByRole('article').filter({ hasText: 'Python variables practice' }).getByRole('link', { name: 'Open course' }).click();
    await player.page.waitForFunction(() => Math.floor(document.querySelector('video')?.currentTime) === 5);
    await video.evaluate(async element => { element.muted = true; await element.play(); });
    await player.page.waitForFunction(() => document.querySelector('video')?.currentTime > 5.1);
    await video.evaluate(element => element.pause());
    await player.page.screenshot({ path: screenshot('video-player') });
    await player.context.close();
    await service.close();
    console.log('Browser smoke test passed for all seven portals and the mobile student drawer.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
