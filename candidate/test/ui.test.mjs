// Real-browser scenario. Needs an operator-provided `playwright` module (e.g. via NODE_PATH)
// and a Chromium/Chrome (bundled, or CHROME_PATH). Missing either prints NOT_RUN and exits 2.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { makeStoreDir, removeStoreDir, startServer, client } from './harness.mjs';

function notRun(reason) {
  console.log('NOT_RUN: ' + reason);
  process.exit(2);
}

let chromium;
try {
  ({ chromium } = createRequire(path.join(process.cwd(), 'noop.js'))('playwright'));
} catch {
  notRun('playwright module not available');
}

let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
} catch (err) {
  notRun('browser could not be launched: ' + err.message.split('\n')[0]);
}

const videoDir = process.env.RECORD_VIDEO_DIR;
const viewport = { width: 900, height: 700 };
const storeDir = await makeStoreDir();
let srv = await startServer(storeDir);
let exitCode = 0;

async function context(user) {
  return browser.newContext({
    extraHTTPHeaders: { 'x-synthetic-user': user },
    viewport,
    ...(videoDir ? { recordVideo: { dir: path.join(videoDir, user), size: viewport } } : {}),
  });
}

const card = (page, id) => page.locator(`[data-task-id="${id}"]`);

async function expectCard(page, id, title, status) {
  await page.waitForFunction(([id, title, status]) => {
    const c = document.querySelector(`[data-task-id="${id}"]`);
    return c && c.querySelector('[data-testid="task-title"]').textContent === title &&
      c.querySelector('[data-testid="task-status"]').textContent === status;
  }, [id, title, status], { timeout: 5000 }).catch(() => {});
  const c = card(page, id);
  assert.equal(await c.locator('[data-testid="task-title"]').textContent(), title);
  assert.equal(await c.locator('[data-testid="task-status"]').textContent(), status);
}

async function messageState(page) {
  return page.locator('[data-testid="message"]').evaluate((m) => ({
    kind: m.dataset.messageKind, action: m.dataset.messageAction,
    revision: Number(m.dataset.messageRevision), text: m.textContent.trim(),
  }));
}

async function expectFreshError(page, beforeMsg, action) {
  await page.waitForFunction(([rev, act]) => {
    const m = document.querySelector('[data-testid="message"]');
    return Number(m.dataset.messageRevision) > rev && m.dataset.messageAction === act && m.dataset.messageKind === 'error';
  }, [beforeMsg.revision, action], { timeout: 5000 });
  const after = await messageState(page);
  assert.ok(after.text.length > 0);
  assert.ok(await page.locator('[data-testid="message"]').isVisible());
  assert.match(String(after.revision), /^\d{1,15}$/);
}

async function apiRows(user) {
  const c = client(srv.url, user);
  const list = (await c('GET', '/api/tasks')).json.tasks;
  for (const t of list) assert.deepEqual((await c('GET', `/api/tasks/${t.id}`)).json.task, t);
  return list.map((t) => [t.id, t.title, t.status]);
}

async function createViaUi(page, title) {
  await page.getByTestId('new-title').fill(title);
  await page.getByTestId('create').click();
  const c = page.locator('[data-task-id]').filter({ has: page.locator('[data-testid="task-title"]', { hasText: title }) });
  await c.waitFor({ timeout: 5000 });
  return c.getAttribute('data-task-id');
}

try {
  let ctxA = await context('A');
  let ctxB = await context('B');
  let pageA = await ctxA.newPage();
  let pageB = await ctxB.newPage();
  await pageA.goto(srv.url + '/');
  await pageB.goto(srv.url + '/');

  const a1 = await createViaUi(pageA, 'Buy milk');
  await expectCard(pageA, a1, 'Buy milk', 'OPEN');
  const editA = card(pageA, a1).getByTestId('edit-title');
  await editA.fill('Buy oat milk');
  await card(pageA, a1).getByTestId('save').click();
  await expectCard(pageA, a1, 'Buy oat milk', 'OPEN');
  await card(pageA, a1).getByTestId('complete').click();
  await expectCard(pageA, a1, 'Buy oat milk', 'DONE');
  await card(pageA, a1).getByTestId('reopen').click();
  await expectCard(pageA, a1, 'Buy oat milk', 'OPEN');
  assert.deepEqual(await apiRows('A'), [[a1, 'Buy oat milk', 'OPEN']]);

  // Reverse direction: API writes appear in a fresh UI read.
  const apiA = client(srv.url, 'A');
  await apiA('PATCH', `/api/tasks/${a1}`, { title: 'API title' });
  await apiA('POST', `/api/tasks/${a1}/complete`, {});
  await pageA.goto(srv.url + '/');
  await expectCard(pageA, a1, 'API title', 'DONE');
  await apiA('POST', `/api/tasks/${a1}/reopen`, {});
  await apiA('PATCH', `/api/tasks/${a1}`, { title: 'Buy oat milk' });
  await pageA.goto(srv.url + '/');
  await expectCard(pageA, a1, 'Buy oat milk', 'OPEN');

  const b1 = await createViaUi(pageB, 'B secret plan');
  await card(pageB, b1).getByTestId('complete').click();
  await expectCard(pageB, b1, 'B secret plan', 'DONE');
  assert.deepEqual(await apiRows('B'), [[b1, 'B secret plan', 'DONE']]);

  await pageA.goto(srv.url + '/');
  await pageB.goto(srv.url + '/');
  await expectCard(pageA, a1, 'Buy oat milk', 'OPEN');
  assert.equal(await pageA.locator('[data-task-id]').count(), 1);
  assert.equal(await card(pageA, b1).count(), 0);
  assert.equal(await pageB.locator('[data-task-id]').count(), 1);
  assert.equal(await card(pageB, a1).count(), 0);

  await ctxA.close();
  await ctxB.close();
  assert.equal(await srv.stop(), 0);
  srv = await startServer(storeDir);

  assert.deepEqual(await apiRows('A'), [[a1, 'Buy oat milk', 'OPEN']]);
  assert.deepEqual(await apiRows('B'), [[b1, 'B secret plan', 'DONE']]);
  ctxA = await context('A');
  ctxB = await context('B');
  pageA = await ctxA.newPage();
  pageB = await ctxB.newPage();
  await pageA.goto(srv.url + '/');
  await pageB.goto(srv.url + '/');
  await expectCard(pageA, a1, 'Buy oat milk', 'OPEN');
  await expectCard(pageB, b1, 'B secret plan', 'DONE');

  await card(pageB, b1).getByTestId('reopen').click();
  await expectCard(pageB, b1, 'B secret plan', 'OPEN');
  assert.deepEqual(await apiRows('B'), [[b1, 'B secret plan', 'OPEN']]);

  const rowsBefore = { A: await apiRows('A'), B: await apiRows('B') };
  let msg = await messageState(pageA);
  await pageA.getByTestId('new-title').fill('   ');
  await pageA.getByTestId('create').click();
  await expectFreshError(pageA, msg, 'create');

  msg = await messageState(pageA);
  await pageA.getByTestId('create').click();
  await expectFreshError(pageA, msg, 'create');

  msg = await messageState(pageA);
  await card(pageA, a1).getByTestId('edit-title').fill('');
  await card(pageA, a1).getByTestId('save').click();
  await expectFreshError(pageA, msg, `edit:${a1}`);

  assert.deepEqual({ A: await apiRows('A'), B: await apiRows('B') }, rowsBefore);
  await pageA.goto(srv.url + '/');
  await expectCard(pageA, a1, 'Buy oat milk', 'OPEN');
  assert.equal(await pageA.locator('[data-task-id]').count(), 1);

  await ctxA.close();
  await ctxB.close();
  console.log('PASS: browser scenario');
} catch (err) {
  console.error('FAIL:', err);
  exitCode = 1;
} finally {
  await browser.close();
  await srv.stop();
  await removeStoreDir(storeDir);
}
process.exit(exitCode);
