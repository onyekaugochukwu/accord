// Uses the built app the way a student and a teacher would, in a real browser.
// Run with `npm run test:ui`. Set CHROME_BIN if Chrome is not in a usual place, and SHOTS to a
// folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const chrome = [
  process.env.CHROME_BIN,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].find((path) => path && existsSync(path));

const password = 'a-good-password';
const phone = { width: 390, height: 844, isMobile: true, hasTouch: true };
const laptop = { width: 1366, height: 768 };

/** A one-page PDF containing `text`. */
function makePdf(text) {
  const stream = `BT /F1 18 Tf 60 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const start = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${pdf}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
}

describe('screens', { skip: chrome ? false : 'Chrome was not found; set CHROME_BIN' }, () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'accord-ui-test-'));
  const problems = [];
  let origin, server, runner, browser, teacherCookie, invite, teacher;
  let shot = 0;

  async function api(cookie, method, path, body) {
    const res = await fetch(`${origin}/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie, connection: 'close' },
      body: body && JSON.stringify(body),
    });
    const json = await res.json();
    assert.ok(res.ok, `${method} ${path}: ${JSON.stringify(json)}`);
    return { ...json, cookie: res.headers.getSetCookie()[0]?.split(';')[0] };
  }
  async function open(viewport, path = '/', cookie = '') {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('dialog', (dialog) => void dialog.accept());
    await page.setViewport(viewport);
    if (cookie) {
      const [name, value] = cookie.split('=');
      await context.setCookie({ name, value, domain: '127.0.0.1', path: '/' });
    }
    await page.goto(origin + path);
    return page;
  }
  const press = (page, text, within = 'button') => page.locator(`${within} ::-p-text(${text})`).click();
  const see = (page, text) => page.locator(`::-p-text(${text})`).wait();
  const type = (page, selector, text) => page.locator(selector).fill(text);
  async function look(page, name) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `${name} scrolls sideways by ${overflow}px`);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${++shot}-${name}.png`) });
  }
  async function send(page, text) {
    await page.locator('.composer-input').click();
    await page.keyboard.type(text);
    await page.locator('.send-btn').click();
  }

  before(async () => {
    const port = await new Promise((resolve) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const { port: free } = probe.address();
        probe.close(() => resolve(free));
      });
    });
    origin = `http://127.0.0.1:${port}`;
    // A stand-in for pycode's runner mode (same messages), so PairPal can be tested offline.
    runner = createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<!doctype html><script>
        let parent0 = null;
        addEventListener('message', (e) => {
          const m = e.data; if (!m || m.pp !== 1) return;
          parent0 ??= e.origin;
          const post = (x) => parent.postMessage({ pp: 1, ...x }, parent0);
          if (m.type === 'hello') post({ type: 'ready', app: 'fake', lang: 'python', version: 'Python 3.test', features: { input: true } });
          if (m.type === 'run') {
            post({ type: 'stream', id: m.id, name: 'stdout', text: 'ran: ' + m.code.trim() + '\\n' });
            post({ type: 'display', id: m.id, data: { 'text/html': '<table class=dataframe><tr><th>n</th></tr><tr><td>42</td></tr></table><img src=x onerror=alert(1)>' } });
            post({ type: 'done', id: m.id, ok: true, ms: 1 });
          }
        });
      </script>`);
    });
    await new Promise((resolve) => runner.listen(0, '127.0.0.1', resolve));
    server = spawn(process.execPath, ['server/dist/index.js'], {
      cwd: repo,
      env: {
        ...process.env, NODE_ENV: 'production', PORT: String(port), DATA_DIR: dataDir, ACCORD_SECRET: 'test-only', APP_ORIGIN: origin,
        PAIR_PYTHON_URL: `http://127.0.0.1:${runner.address().port}/`, PAIR_R_URL: '', PAIR_SQL_URL: '',
      },
    });
    let log = '';
    server.stdout.on('data', (data) => (log += data));
    server.stderr.on('data', (data) => (log += data));
    for (const end = Date.now() + 15_000; ; ) {
      if (await fetch(`${origin}/api/health`).then((res) => res.ok, () => false)) break;
      assert.ok(Date.now() < end && server.exitCode === null, `The server did not start:\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const setup = await api('', 'POST', '/setup', { workspaceName: 'Test School', name: 'Tess Teacher', email: 'tess@example.test', password });
    teacherCookie = setup.cookie;
    invite = setup.workspace.inviteCode;
    for (const kind of ['chat', 'embedding']) await api(teacherCookie, 'PUT', `/admin/providers/${kind}`, { provider: 'mock', model: `mock-${kind}` });
    browser = await puppeteer.launch({ executablePath: chrome, headless: true });
    teacher = await open(laptop, '/', teacherCookie);
  });

  afterEach(async () => {
    if (process.env.SHOTS) {
      for (const context of browser.browserContexts()) {
        for (const page of await context.pages()) {
          if (page.url().startsWith(origin)) await page.screenshot({ path: join(process.env.SHOTS, `${++shot}-end.png`) });
        }
      }
    }
    assert.deepEqual(problems.splice(0), []);
  });

  after(async () => {
    await browser?.close();
    server?.kill();
    runner?.close();
  });

  test('a student joins by link, asks without tagging anyone, and gets the approved answer', async () => {
    const page = await open(phone, `/join#code=${invite}`);
    await type(page, 'input[autocomplete=name]', 'Ada Student');
    await type(page, 'input[type=email]', 'ada@example.test');
    await type(page, 'input[type=password]', password);
    await look(page, 'phone-join');
    await page.locator('form .btn-primary').click();
    await see(page, 'Welcome to Test School');
    await look(page, 'phone-welcome');
    assert.doesNotMatch(page.url(), /join|code=/, 'the code is gone from the address');
    assert.equal(await page.$eval('.chan-title', (node) => node.textContent.trim()), 'general');
    for (const hidden of ['.sidebar', '.skip-link']) {
      assert.equal(await page.$eval(hidden, (node) => getComputedStyle(node).boxShadow), 'none', `${hidden} casts a shadow`);
    }

    await press(page, 'Ask a question');
    await page.locator('.chan-title ::-p-text(questions)').wait();
    await send(page, 'When is the module deadline?');

    await see(page, 'Waiting for staff to check');
    await look(page, 'phone-waiting');
    await teacher.locator('.rail-btn .rail-dot').wait();
    await teacher.locator('.rail-btn[title="AI triage"]').click();
    await press(teacher, 'Claim & open');
    await teacher.locator('.draft-actions').wait();
    await look(teacher, 'laptop-draft');
    await press(teacher, 'Accept AI response');
    await teacher.waitForFunction(() => !document.querySelector('.draft-card'));
    await page.locator('.msg-citations, ::-p-text(1 reply)').wait();
    await look(page, 'phone-answered');

    await see(page, 'Answered');
    await page.locator('.composer-input').click();
    await page.keyboard.type('when is the module deadline');
    await page.locator('.similar-answers summary').click();
    await see(page, 'Open the conversation');
    await look(page, 'phone-similar-answer');
    await page.locator('.anonymous-toggle input').click();

    await page.reload();
    await page.locator('.composer-input').wait();
    assert.equal(await page.$('.modal'), null, 'the welcome appears once');
    assert.equal(await page.$eval('.composer-input', (node) => node.value), 'when is the module deadline');
    assert.equal(await page.$eval('.anonymous-toggle input', (node) => node.checked), true, 'still anonymous');
  });

  test('someone with a temporary password chooses their own first', async () => {
    await api(teacherCookie, 'POST', '/admin/users', { name: 'Sam One', email: 'sam1@example.test', password });
    const page = await open(phone);
    await type(page, 'input[type=email]', 'sam1@example.test');
    await type(page, 'input[type=password]', password);
    await page.locator('form .btn-primary').click();
    await see(page, 'Choose your own password');
    await look(page, 'phone-temporary-password');
    const fields = await page.$$('input[type=password]');
    for (const field of fields) await field.type('sam-chose-this');
    await page.locator('form .btn-primary').click();
    await see(page, 'Welcome to Test School');
  });

  test('mentions use unique usernames and grouped messages line up', async () => {
    const { cookie } = await api('', 'POST', '/register', { inviteCode: invite, name: 'Sam Two', email: 'sam2@example.test', password });
    const page = await open(laptop, '/', cookie);
    await press(page, 'Look around first');
    await page.locator('.composer-input').click();
    await page.keyboard.type('Hello @Sam');
    await press(page, 'Sam One', '.mention-option');
    assert.equal(await page.$eval('.composer-input', (node) => node.value), 'Hello @sam ');
    await page.locator('.send-btn').click();
    await page.locator('.msg .mention ::-p-text(@sam)').wait();
    await send(page, 'A second message');
    await page.locator('.msg.cont').wait();
    const lefts = await page.$$eval('.msg .msg-text', (nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().left)));
    assert.equal(new Set(lefts).size, 1, `messages start at ${lefts}`);
    assert.ok(await page.$eval('.rail-notif svg', (node) => node.childElementCount > 0), 'the bell is drawn');
    await look(page, 'laptop-mention');

    const join = await open(phone, `/join#code=${invite}`);
    await type(join, 'input[autocomplete=name]', 'Sam Three');
    await type(join, 'input[autocapitalize=none]', 'sam');
    await type(join, 'input[type=email]', 'sam3@example.test');
    await type(join, 'input[type=password]', password);
    await join.locator('form .btn-primary').click();
    await see(join, '@sam.three is free');
    await look(join, 'phone-username-taken');
  });

  test('an admin sees and removes access to a private channel', async () => {
    const { channel } = await api(teacherCookie, 'POST', '/channels', { name: 'staff-room-for-planning', isPrivate: true });
    const { users } = await api(teacherCookie, 'GET', '/users');
    const ada = users.find((user) => user.name === 'Ada Student');
    await api(teacherCookie, 'POST', `/channels/${channel.id}/members`, { userIds: [ada.id] });

    const small = await open(phone, `/#c=${channel.id}`, teacherCookie);
    await small.locator('.private-badge').wait();
    await look(small, 'phone-private-channel');

    await press(teacher, 'staff-room', '.ch');
    await teacher.locator('.chan-title ::-p-text(staff-room)').wait();
    await teacher.locator('.head-right button[title*="ptions"]').click();
    await teacher.locator('.access-row ::-p-text(Ada Student)').wait();
    await look(teacher, 'laptop-access');
    await press(teacher, 'Remove', '.access-row button');
    await teacher.waitForFunction(() => !document.querySelector('.access-list')?.textContent.includes('Ada Student'));
    await teacher.keyboard.press('Escape');
  });

  test('an admin copies the join link, imports students, and deletes an account', async () => {
    await teacher.locator('button.side-head-name').click();
    await press(teacher, 'Workspace', '.settings-nav button');
    const link = await teacher.locator('.invite-link').waitHandle();
    assert.equal(await link.evaluate((node) => node.value), `${origin}/join#code=${invite}`);
    await look(teacher, 'laptop-join-link');

    await press(teacher, 'Members', '.settings-nav button');
    const csv = await teacher.waitForSelector('.modal textarea');
    await csv.type('name,email,role,groups\nIvy Import,ivy@example.test,member,\nJon Import,jon@example.test,member,Nowhere');
    await press(teacher, 'Import users', '.modal button');
    await see(teacher, 'there is no such group');
    await look(teacher, 'laptop-import');

    await type(teacher, '.member-search input', 'ivy');
    await teacher.waitForFunction(() => document.querySelectorAll('.member-admin-row').length === 1);
    await teacher.locator('.member-admin-row .msg-menu-wrap > button').click();
    await look(teacher, 'laptop-member-menu');
    await teacher.keyboard.press('Escape');
    await teacher.waitForFunction(() => !document.querySelector('.modal .msg-menu') && document.querySelector('.member-search'));
    await teacher.locator('.member-admin-row .msg-menu-wrap > button').click();
    await press(teacher, 'Delete account', '.msg-menu button');
    await type(teacher, '.danger-zone .field input', 'Ivy Import');
    await look(teacher, 'laptop-delete');
    await press(teacher, 'Delete account', '.danger-zone button');
    await teacher.waitForFunction(() => !document.querySelector('.danger-zone input'));
    const { users } = await api(teacherCookie, 'GET', '/admin/users');
    assert.deepEqual(users.filter((user) => /Import/.test(user.name)).map((user) => user.name), ['Jon Import']);
    await teacher.keyboard.press('Escape');
  });

  test('an admin raises the AI rate limit, then removes it', async () => {
    const limit = async () => (await api(teacherCookie, 'GET', '/admin/workspace')).settings.rateLimitCount;
    const input = () => teacher.evaluateHandle(() =>
      [...document.querySelectorAll('.field')].find((node) => node.textContent.startsWith('AI triggers per user')).querySelector('input'));
    const save = async () => {
      const saved = teacher.waitForResponse((res) => res.url().endsWith('/admin/settings') && res.ok());
      await press(teacher, 'Save AI rules');
      await saved;
    };
    await teacher.locator('button.side-head-name').click();
    await press(teacher, 'AI rules', '.settings-nav button');
    await see(teacher, 'AI triggers per user');
    await (await input()).click({ count: 3 });
    await teacher.keyboard.type('500');
    await save();
    assert.equal(await limit(), 500);

    await (await input()).click({ count: 3 });
    await teacher.keyboard.press('Backspace');
    assert.equal(await (await input()).evaluate((node) => node.validity.valid), false, 'an emptied field cannot be saved');

    await press(teacher, 'Unlimited', '.check-row strong');
    assert.equal(await (await input()).evaluate((node) => node.disabled), true);
    await look(teacher, 'laptop-unlimited');
    await save();
    assert.equal(await limit(), 0);

    await press(teacher, 'Unlimited', '.check-row strong');
    await save();
    assert.equal(await limit(), 5);
    await teacher.keyboard.press('Escape');
  });

  test('a new student turns on notifications, and sees course passages while waiting', async () => {
    const smtp = { host: '127.0.0.1', port: 9, secure: false, username: '', fromName: 'School', fromEmail: 'school@example.test' };
    await api(teacherCookie, 'PUT', '/admin/email', { ...smtp, enabled: true });
    await api(teacherCookie, 'POST', '/kb/documents', {
      title: 'Week 4 reader', sourceType: 'text', text: 'Osmosis moves water across a membrane towards the higher concentration of solute.',
    });
    const nia = await api('', 'POST', '/register', { name: 'Nia Night', email: 'nia@example.test', password, inviteCode: invite });
    const page = await open(phone, '/', nia.cookie);
    // A headless browser has no push service, so stand in for it and for the permission question.
    const fakePush = () => {
      let current = null;
      const subscription = {
        endpoint: 'https://push.example.test/1', unsubscribe: async () => true,
        toJSON: () => ({ keys: { p256dh: 'key', auth: 'auth' } }),
      };
      let permission = 'default';
      Object.defineProperty(Notification, 'permission', { get: () => permission });
      Notification.requestPermission = async () => (permission = 'granted');
      PushManager.prototype.getSubscription = async () => current;
      PushManager.prototype.subscribe = async () => (current = subscription);
    };
    await page.evaluateOnNewDocument(fakePush);
    await page.reload();
    const saved = async () => (await api(nia.cookie, 'GET', '/me/notification-preferences')).preferences;
    await press(page, 'Email me');
    await see(page, 'Email is on');
    assert.deepEqual([(await saved()).emailAnswers, (await saved()).pushAnswers], [true, false]);
    await press(page, 'Notify me on this device');
    await see(page, 'On for this device');
    assert.deepEqual([(await saved()).emailAnswers, (await saved()).pushAnswers], [true, true]);
    await look(page, 'phone-notifications-on');

    // In the profile, allowing notifications must also choose what to be told about.
    const off = Object.fromEntries(Object.entries(await saved()).filter(([key]) => key !== 'lastDigestAt').map(([key]) => [key, false]));
    await api(nia.cookie, 'PUT', '/me/notification-preferences', off);
    const profile = await open(laptop, '/', nia.cookie);
    await profile.evaluateOnNewDocument(fakePush);
    await profile.reload();
    await press(profile, 'Look around first');
    await profile.locator('button.side-head-name').click();
    await press(profile, 'Enable browser notifications');
    await press(profile, 'Disable browser notifications');
    assert.deepEqual([(await saved()).emailAnswers, (await saved()).pushAnswers], [false, true]);

    await press(page, 'Ask a question');
    await page.locator('.chan-title ::-p-text(questions)').wait();
    await page.locator('.anonymous-toggle input').click();
    await send(page, 'How does osmosis move water through a membrane?');
    await page.locator('.course-passages ::-p-text(Not yet reviewed)').wait();
    await page.waitForFunction(() => {
      const box = document.querySelector('.course-passages').getBoundingClientRect();
      return box.bottom <= document.querySelector('.composer-zone').getBoundingClientRect().top + 1;
    });
    assert.match(await page.$eval('.course-passages blockquote', (node) => node.textContent), /higher concentration/);
    await look(page, 'phone-passages');
    await api(teacherCookie, 'PUT', '/admin/email', { ...smtp, enabled: false });
  });

  test('a PDF is read in the browser and becomes searchable', async () => {
    const file = join(dataDir, 'handbook.pdf');
    writeFileSync(file, makePdf('Photosynthesis happens in the chloroplast.'));
    await teacher.locator('.rail-btn[title="Knowledge base"]').click();
    await press(teacher, 'PDF', '.kb-mode-tabs button');
    const input = await teacher.waitForSelector('.kb-file-zone input[type=file]');
    await input.uploadFile(file);
    await teacher.locator('.kb-extract-preview ::-p-text(chloroplast)').wait();
    await press(teacher, 'Add to knowledge base');
    await teacher.waitForFunction(() => !document.querySelector('.kb-extract-preview'));
    await look(teacher, 'laptop-library');
    await teacher.keyboard.press('Escape');
  });

  test('an admin sees what the AI could not answer', async () => {
    await teacher.locator('button.side-head-name').click();
    await press(teacher, 'Quality', '.settings-nav button');
    await teacher.locator('.gaps-head').wait();
    await look(teacher, 'laptop-gaps');
    await teacher.keyboard.press('Escape');
  });

  test('the second sign-in step opens after single sign-on', async () => {
    const page = await open(phone, '/#mfa=token');
    await page.locator('input[autocomplete=one-time-code]').wait();
  });

  test('the app shell is available offline', () => {
    const worker = readFileSync(join(repo, 'web/dist/sw.js'), 'utf8');
    assert.match(worker, /index\.html/);
    assert.match(worker, /assets\/index-[\w-]+\.js/);
  });

  test('a teacher publishes a course pack, a student studies it, and an update keeps their place', async () => {
    const { writeZip } = await import('../../server/dist/study/zip.js');
    const lessons = (edited) => [
      { id: 'mean', title: 'Sharing equally', text: `${edited ? 'Better words.' : 'Five friends share sweets.'}\n\n---\n\n\`\`\`math\n\\bar{x} = \\frac{20}{5}\n\`\`\`\n\n| Data | Mean |\n| --- | --- |\n| 1, 7 | 4 |` },
      { id: 'median', title: 'Finding the middle', text: edited ? 'New middle.' : 'Old middle.\n\n---\n\nStill the old middle.', requires: ['mean'] },
    ];
    const pack = (name, list) => {
      const path = join(dataDir, name);
      const manifest = {
        format: 1,
        course: { id: 'stats', title: 'Statistics' },
        module: { id: 'one', number: 1, title: 'Describing data' },
        lessons: list.map(({ id, title, requires = [] }) => ({ id, title, requires, file: `${id}.md`, minutes: 2 })),
      };
      if (list[1]) manifest.quiz = 'quiz.json';
      const quiz = ['Two', 'Four'].map((answer, at) => ({ id: `q${at}`, question: `Question ${at + 1}?`, answer, wrong: ['Seven', 'Nine'], why: `It is ${answer}.`, lesson: list[at]?.id ?? 'mean' }));
      const files = [['pack.json', JSON.stringify(manifest)], ...(list[1] ? [['quiz.json', JSON.stringify(quiz)]] : []), ...list.map(({ id, text }) => [`${id}.md`, text])];
      writeFileSync(path, writeZip(files.map(([file, text]) => [file, Buffer.from(text)])));
      return path;
    };
    const upload = async (path) => {
      const [chooser] = await Promise.all([teacher.waitForFileChooser(), press(teacher, 'Upload a course pack')]);
      await chooser.accept([path]);
    };

    await press(teacher, 'Study', '.side-study');
    await press(teacher, 'Course packs', '.chan-head button');
    await upload(pack('bad.zip', [{ ...lessons()[0], requires: ['ghost'] }]));
    await see(teacher, 'bad.zip was not saved');
    await see(teacher, 'which is not in this pack');
    await upload(pack('good.zip', lessons()));
    await see(teacher, 'Describing data, version 1');
    await press(teacher, 'Finding the middle', '.pack-lessons button');
    await see(teacher, 'Old middle.');
    await press(teacher, 'Next');
    await press(teacher, 'Finish');
    await press(teacher, 'Publish', '.pack-actions button');
    await see(teacher, 'Version 1 is live');

    const { cookie } = await api('', 'POST', '/register', { inviteCode: invite, name: 'Sol Student', email: 'sol@example.test', password });
    const page = await open(phone, '/', cookie);
    await see(page, 'How long have you got?');
    await press(page, 'Look around first');
    await page.locator('.study-times button').click();
    await see(page, 'Your next 4 minutes');
    await look(page, 'phone-study');
    await press(page, 'Start');
    await see(page, 'Five friends share sweets.');
    assert.equal(await page.$eval('.sidebar', (node) => getComputedStyle(node).display), 'none', 'nothing else is on the screen');
    await look(page, 'phone-reading');
    await press(page, 'Next');
    await page.locator('.katex').wait();
    await look(page, 'phone-math');
    await press(page, 'Next lesson');
    await see(page, 'Old middle.');
    await press(page, 'Next');
    await see(page, 'Still the old middle.');
    await page.locator('.reader-head .icon-btn').click();
    await see(page, '1 of 2 done');

    await press(page, '2 practice questions (optional)', '.study-practice');
    await see(page, 'Question 1?');
    await press(page, 'Seven', '.practice-options button');
    await see(page, 'It is Two.');
    await look(page, 'phone-practice');
    await press(page, 'Next');
    await press(page, 'Skip');
    await see(page, '0 of 2 right');
    await see(page, 'You skipped 1.');
    await look(page, 'phone-practice-result');
    await press(page, 'Back to Study');
    await see(page, 'Best: 0 of 2');
    await see(page, '1 of 2 done');

    await upload(pack('better.zip', lessons(true)));
    await see(teacher, 'What changes compared with version 1');
    await teacher.locator('.pack-changes li input').click();
    await look(teacher, 'laptop-pack-changes');
    await press(teacher, 'Publish', '.pack-actions button');
    await see(teacher, 'Version 2 is live');

    await page.reload();
    await see(page, 'Updated');
    await press(page, 'Continue');
    await see(page, 'Still the old middle.');
    await press(page, 'I’m lost');
    await page.locator('.chan-title ::-p-text(questions)').wait();
    assert.match(await page.$eval('.composer-input', (node) => node.value ?? node.textContent), /stuck on the lesson “Finding the middle”/);

    await press(teacher, 'Undo: back to version 1');
    await see(teacher, 'Version 1 is live');
    await page.goto(`${origin}/#study`);
    await page.reload();
    await see(page, '1 of 2 done');
    assert.equal(await page.$('.study-mark.updated'), null, 'the update was taken back');
  });
  test('two people code together in PairPal, and output from the runner is shown safely', async () => {
    const joined = await api('', 'POST', '/register', { inviteCode: invite, name: 'Pat Pair', email: 'pat@example.test', password });
    const host = await open(laptop, '/', teacherCookie);
    const guest = await open(laptop, '/', joined.cookie);
    for (const page of [host, guest]) {
      await page.locator('.chan-title').wait();
      const welcome = await page.$('::-p-text(Look around first)');
      if (welcome) await welcome.click();
    }
    await host.locator('.sidebar ::-p-text(general)').click();
    await guest.locator('.sidebar ::-p-text(general)').click();
    await host.waitForSelector('button[title="Code together (PairPal)"]');
    await host.$eval('button[title="Code together (PairPal)"]', (b) => b.click());
    await host.waitForSelector('.pair-panel .monaco-editor');
    await host.waitForFunction(() => /runs in your browser/.test(document.querySelector('.pair-status')?.textContent ?? ''));
    await guest.waitForSelector('.huddle-chip.pair');
    await guest.$eval('.huddle-chip.pair', (b) => b.click());
    await guest.waitForSelector('.pair-panel .monaco-editor');
    await host.locator('.pair-panel .monaco-editor .view-lines').click();
    await host.keyboard.type('print(6 * 7)');
    await guest.waitForFunction(() => document.querySelector('.pair-panel .view-lines')?.textContent.replace(/\u00a0/g, ' ').includes('print(6 * 7)'));
    await guest.$eval('.pair-toolbar .btn-primary', (b) => b.click());
    await host.waitForFunction(() => /ran: print\(6 \* 7\)/.test(document.querySelector('.pair-output-list')?.textContent ?? ''));
    await guest.waitForFunction(() => document.querySelector('.pair-html table td')?.textContent === '42');
    assert.equal(await guest.$('.pair-html img'), null, 'markup that could run code is removed');
    await look(guest, 'laptop-pairpal');
    await host.$eval('.pair-head .btn-danger-ghost', (b) => b.click());
    await guest.$eval('.pair-head .btn-danger-ghost', (b) => b.click());
    await host.waitForFunction(() => !document.querySelector('.pair-panel'));
    await host.browserContext().close();
    await guest.browserContext().close();
  });

  test('an admin imports the retrieval test set, checks it, and sets a channel’s web search rules', async () => {
    const page = await open(laptop, '/', teacherCookie);
    await page.locator('.chan-title').wait();
    // Course material the questions should be answered from.
    await api(teacherCookie, 'POST', '/kb/documents', {
      title: '9. Hypothesis-testing.pdf',
      sourceType: 'pdf',
      chunks: [{ text: 'A p-value is the probability of results at least this extreme if the null hypothesis is true.', page: 12 }],
    });
    const file = join(dataDir, 'tests.json');
    writeFileSync(file, JSON.stringify({
      format: 'accord-retrieval-tests@1',
      questions: [
        { question: 'what does a p-value mean', expect: [{ document: ['hypothesis testing'], pages: [10, 18] }], module: 7, lesson: 'p-value' },
        { question: 'how do I make a pivot table', expect: [{ document: ['pivot table'] }], module: 2, lesson: 'pivots' },
      ],
    }));
    await page.locator('button.side-head-name').click();
    await press(page, 'Evals', '.settings-nav button');
    await see(page, 'Retrieval check');
    const input = await page.$('.eval-summary input[type=file]');
    await input.uploadFile(file);
    await see(page, 'Added 2 questions');
    await press(page, 'Check all');
    await page.waitForFunction(() => document.querySelectorAll('.eval-meter').length === 4);
    assert.equal(await page.$eval('.eval-meter strong', (n) => n.textContent), '50%');
    await see(page, 'Found · #1');
    await see(page, 'Not found in the top 8');
    await look(page, 'laptop-evals');
    await press(page, 'Not found (1)');
    await page.waitForFunction(() => document.querySelectorAll('.eval-row').length === 1);
    await page.keyboard.press('Escape');

    // A search service that is off for the workspace, turned on for one channel and kept to one site.
    await api(teacherCookie, 'PUT', '/admin/providers/search', { provider: 'searxng', baseUrl: 'http://127.0.0.1:9', extra: { enabled: false } });
    await page.locator('.sidebar ::-p-text(questions)').click();
    await page.locator(`button[title="Channel settings"]`).click();
    await see(page, 'Web search for AI answers');
    await see(page, 'Workspace default (off)');
    await page.select('.web-rules select', 'on');
    await type(page, '.web-rules textarea', 'https://www.openstax.org/books');
    await type(page, '.web-cap input', '20');
    await look(page, 'laptop-channel-web-search');
    await press(page, 'Save changes');
    await page.waitForFunction(() => !document.querySelector('.web-rules'));
    const channel = (await api(teacherCookie, 'GET', '/channels')).channels.find((c) => c.name === 'questions');
    assert.deepEqual([channel.webSearch, channel.webDomains, channel.webDailyLimit], ['on', ['openstax.org'], 20]);
    await api(teacherCookie, 'PATCH', `/channels/${channel.id}`, { webSearch: 'default', webDomains: [], webDailyLimit: 0 });
    await page.browserContext().close();
  });
});
