import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { makeStoreDir, removeStoreDir, startServer, client } from './harness.mjs';

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
let storeDir;
let srv;
let A;
let B;

function connect() {
  A = client(srv.url, 'A');
  B = client(srv.url, 'B');
}

function assertTask(task, title, status) {
  assert.deepEqual(Object.keys(task).sort(), ['id', 'status', 'title']);
  assert.match(task.id, ID_RE);
  assert.equal(task.title, title);
  assert.equal(task.status, status);
}

function assertDenial(res, status) {
  assert.equal(res.status, status, res.text);
  assert.deepEqual(Object.keys(res.json), ['error']);
  assert.equal(typeof res.json.error, 'string');
  assert.ok(res.json.error.length >= 1 && res.json.error.length <= 200);
}

async function snapshot() {
  return { A: (await A('GET', '/api/tasks')).json, B: (await B('GET', '/api/tasks')).json };
}

before(async () => {
  storeDir = await makeStoreDir();
  srv = await startServer(storeDir);
  connect();
});

after(async () => {
  await srv?.stop();
  await removeStoreDir(storeDir);
});

test('health and UI root', async () => {
  const h = await fetch(srv.url + '/health');
  assert.equal(h.status, 200);
  const root = await fetch(srv.url + '/');
  assert.equal(root.status, 200);
  const html = await root.text();
  for (const id of ['new-title', 'create', 'tasks', 'message']) assert.ok(html.includes(`data-testid="${id}"`), id);
});

test('full lifecycle, isolation, denials and restart persistence', async () => {
  assert.deepEqual((await A('GET', '/api/tasks')).json, { tasks: [] });

  const c1 = await A('POST', '/api/tasks', { title: 'A first' });
  assert.equal(c1.status, 201);
  assertTask(c1.json.task, 'A first', 'OPEN');
  assert.deepEqual(Object.keys(c1.json), ['task']);
  const a1 = c1.json.task.id;
  const a2 = (await A('POST', '/api/tasks', { title: 'A second' })).json.task.id;
  const b1 = (await B('POST', '/api/tasks', { title: 'B private marker' })).json.task.id;

  const list = (await A('GET', '/api/tasks')).json;
  assert.deepEqual(list.tasks.map((t) => t.id), [a1, a2], 'stable creation order, caller only');

  const patched = await A('PATCH', `/api/tasks/${a1}`, { title: 'A renamed' });
  assert.equal(patched.status, 200);
  assertTask(patched.json.task, 'A renamed', 'OPEN');

  const done = await A('POST', `/api/tasks/${a1}/complete`, {});
  assert.equal(done.status, 200);
  assertTask(done.json.task, 'A renamed', 'DONE');
  assertDenial(await A('POST', `/api/tasks/${a1}/complete`, {}), 409);

  const reopened = await A('POST', `/api/tasks/${a1}/reopen`, {});
  assertTask(reopened.json.task, 'A renamed', 'OPEN');
  assertDenial(await A('POST', `/api/tasks/${a1}/reopen`, {}), 409);

  assertTask((await B('POST', `/api/tasks/${b1}/complete`, {})).json.task, 'B private marker', 'DONE');

  const before = await snapshot();

  assertDenial(await A('POST', '/api/tasks', { title: '' }), 400);
  assertDenial(await A('POST', '/api/tasks', { title: '   \t ' }), 400);
  assertDenial(await A('POST', '/api/tasks', {}), 400);
  assertDenial(await A('POST', '/api/tasks', { title: 'x', status: 'DONE' }), 400);
  assertDenial(await A('POST', '/api/tasks', '{bad json'), 400);
  assertDenial(await A('PATCH', `/api/tasks/${a1}`, { title: '  ' }), 400);
  assertDenial(await A('PATCH', `/api/tasks/${a1}`, { status: 'DONE' }), 400);
  assertDenial(await A('PATCH', `/api/tasks/${a1}`, { title: 'x', status: 'ARCHIVED' }), 400);
  assertDenial(await A('POST', `/api/tasks/${a1}/complete`, { status: 'BOGUS' }), 400);

  const known = new Set([a1, a2, b1]);
  let missing = 'missing-' + Date.now();
  while (known.has(missing)) missing += 'x';

  const ops = [
    ['GET', '', undefined],
    ['PATCH', '', { title: 'hijack' }],
    ['PATCH', '', { title: '' }],
    ['POST', '/complete', {}],
    ['POST', '/reopen', {}],
  ];
  for (const [actor, foreignId] of [[A, b1], [B, a1], [B, a2]]) {
    for (const [method, suffix, body] of ops) {
      const foreign = await actor(method, `/api/tasks/${foreignId}${suffix}`, body);
      const absent = await actor(method, `/api/tasks/${missing}${suffix}`, body);
      assertDenial(foreign, 404);
      assert.deepEqual(foreign.json, absent.json, `${method} ${suffix} foreign equals missing`);
      assert.ok(!foreign.text.includes(foreignId) && !foreign.text.includes('marker'));
    }
  }
  assertDenial(await A('GET', '/api/tasks/bad%20id!'), 404);
  assertDenial(await client(srv.url, null)('GET', '/api/tasks'), 400);
  assertDenial(await client(srv.url, 'C')('GET', '/api/tasks'), 400);

  assert.deepEqual(await snapshot(), before, 'denials did not change reads');
  for (const id of [a1, a2]) assert.deepEqual((await A('GET', `/api/tasks/${id}`)).json.task, before.A.tasks.find((t) => t.id === id));
  assert.deepEqual((await B('GET', `/api/tasks/${b1}`)).json.task, before.B.tasks[0]);

  const stored = JSON.parse(await readFile(path.join(storeDir, 'tasks.json'), 'utf8'));
  assert.equal(stored.tasks.length, 3);

  // Real process restart against the same STORE_DIR.
  assert.equal(await srv.stop(), 0);
  srv = await startServer(storeDir);
  connect();

  const restored = await snapshot();
  assert.deepEqual(restored, before);
  assert.deepEqual(restored.A.tasks.map((t) => [t.id, t.title, t.status]), [[a1, 'A renamed', 'OPEN'], [a2, 'A second', 'OPEN']]);
  assert.deepEqual(restored.B.tasks.map((t) => [t.id, t.title, t.status]), [[b1, 'B private marker', 'DONE']]);

  assertDenial(await B('POST', `/api/tasks/${b1}/complete`, {}), 409);
  assertTask((await B('POST', `/api/tasks/${b1}/reopen`, {})).json.task, 'B private marker', 'OPEN');
  assertTask((await B('GET', `/api/tasks/${b1}`)).json.task, 'B private marker', 'OPEN');
  const a3 = (await A('POST', '/api/tasks', { title: 'A third' })).json.task.id;
  assert.deepEqual((await A('GET', '/api/tasks')).json.tasks.map((t) => t.id), [a1, a2, a3]);
});
