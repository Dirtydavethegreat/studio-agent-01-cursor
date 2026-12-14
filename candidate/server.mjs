// Synthetic personal task planner. Implements the frozen contract in ./README.md.
// No external packages, auth, provider, Studio or Aivite imports.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const USERS = new Set(['A', 'B']);
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_TITLE = 500;
const MAX_BODY = 16 * 1024;
const STORE_VERSION = 1;

const storeDir = path.resolve(process.env.STORE_DIR ?? new URL('./data', import.meta.url).pathname);
const storeFile = path.join(storeDir, 'tasks.json');

// Records keep the owner partition next to the public {id,title,status} projection.
function loadStore() {
  fs.mkdirSync(storeDir, { recursive: true });
  let raw;
  try {
    raw = fs.readFileSync(storeFile, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const data = JSON.parse(raw);
  if (!data || data.version !== STORE_VERSION || !Array.isArray(data.tasks)) {
    throw new Error('Unrecognized store format in ' + storeFile);
  }
  for (const t of data.tasks) {
    if (!t || !USERS.has(t.owner) || typeof t.id !== 'string' || !ID_RE.test(t.id) ||
        typeof t.title !== 'string' || (t.status !== 'OPEN' && t.status !== 'DONE')) {
      throw new Error('Invalid task record in ' + storeFile);
    }
  }
  return data.tasks.map(({ id, owner, title, status }) => ({ id, owner, title, status }));
}

// Write-then-rename so a crash never leaves a torn store; fsync before responding.
function persist(tasks) {
  const tmp = storeFile + '.' + process.pid + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, JSON.stringify({ version: STORE_VERSION, tasks }));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, storeFile);
  try {
    const dfd = fs.openSync(storeDir, 'r');
    try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
  } catch { /* directory fsync is best effort on some platforms */ }
}

let tasks = loadStore();

function commit(mutate) {
  const next = tasks.map((t) => ({ ...t }));
  const result = mutate(next);
  persist(next);
  tasks = next;
  return result;
}

const view = (t) => ({ id: t.id, title: t.title, status: t.status });

function newId() {
  let id;
  do { id = 't_' + randomBytes(9).toString('base64url'); } while (tasks.some((t) => t.id === id));
  return id;
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const notFound = () => new HttpError(404, 'Task not found');
const badRequest = (msg) => new HttpError(400, msg);

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'Request body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Parse lazily so lookup (404) is decided before body validation (400) for every actor alike.
async function parseJson(req) {
  const text = await readBody(req);
  if (text.trim() === '') return { value: undefined };
  try { return { value: JSON.parse(text) }; } catch { return { error: badRequest('Request body must be valid JSON') }; }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function validateTitleBody(parsed) {
  if (parsed.error) throw parsed.error;
  const body = parsed.value;
  if (!isPlainObject(body)) throw badRequest('Request body must be a JSON object with a title');
  for (const key of Object.keys(body)) {
    if (key === 'status') throw badRequest('Status cannot be set here; use complete or reopen');
    if (key !== 'title') throw badRequest('Unsupported field in request body');
  }
  if (typeof body.title !== 'string' || body.title.trim() === '') throw badRequest('Title must not be blank');
  if (body.title.length > MAX_TITLE) throw badRequest('Title is too long');
  return body.title;
}

function validateEmptyBody(parsed) {
  if (parsed.error) throw parsed.error;
  const body = parsed.value;
  if (body === undefined) return;
  if (!isPlainObject(body)) throw badRequest('Request body must be an empty JSON object');
  if (Object.keys(body).length > 0) throw badRequest('Unsupported field in request body');
}

function findOwned(user, id) {
  const task = ID_RE.test(id) ? tasks.find((t) => t.id === id && t.owner === user) : undefined;
  if (!task) throw notFound();
  return task;
}

async function handleApi(req, res, pathname) {
  const user = req.headers['x-synthetic-user'];
  if (typeof user !== 'string' || !USERS.has(user)) throw badRequest('Unknown synthetic user');

  const parts = pathname.split('/').slice(3);

  if (pathname === '/api/tasks') {
    if (req.method === 'GET') {
      return send(res, 200, { tasks: tasks.filter((t) => t.owner === user).map(view) });
    }
    if (req.method === 'POST') {
      const title = validateTitleBody(await parseJson(req));
      const task = commit((next) => {
        const t = { id: newId(), owner: user, title, status: 'OPEN' };
        next.push(t);
        return t;
      });
      return send(res, 201, { task: view(task) });
    }
    throw new HttpError(405, 'Method not allowed');
  }

  let id;
  try { id = decodeURIComponent(parts[0] ?? ''); } catch { throw notFound(); }
  const action = parts[1];
  if (parts.length > 2 || (parts.length === 2 && action !== 'complete' && action !== 'reopen')) throw notFound();

  if (parts.length === 1) {
    if (req.method === 'GET') return send(res, 200, { task: view(findOwned(user, id)) });
    if (req.method === 'PATCH') {
      const parsed = await parseJson(req);
      findOwned(user, id);
      const title = validateTitleBody(parsed);
      const task = commit((next) => {
        const t = next.find((x) => x.id === id && x.owner === user);
        t.title = title;
        return t;
      });
      return send(res, 200, { task: view(task) });
    }
    throw new HttpError(405, 'Method not allowed');
  }

  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const parsed = await parseJson(req);
  const current = findOwned(user, id);
  validateEmptyBody(parsed);
  const target = action === 'complete' ? 'DONE' : 'OPEN';
  if (current.status === target) {
    throw new HttpError(409, action === 'complete' ? 'Task is already done' : 'Task is already open');
  }
  const task = commit((next) => {
    const t = next.find((x) => x.id === id && x.owner === user);
    t.status = target;
    return t;
  });
  return send(res, 200, { task: view(task) });
}

const html = await readFile(new URL('./index.html', import.meta.url));

const server = createServer(async (req, res) => {
  let pathname;
  try { pathname = new URL(req.url, 'http://127.0.0.1').pathname; } catch { pathname = ''; }
  try {
    if (pathname === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ready');
      return;
    }
    if (pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
      return;
    }
    if (pathname === '/api/tasks' || pathname.startsWith('/api/tasks/')) {
      await handleApi(req, res, pathname);
      return;
    }
    throw new HttpError(404, 'Not found');
  } catch (err) {
    if (res.headersSent) { res.destroy(); return; }
    if (err instanceof HttpError) { send(res, err.status, { error: err.message }); return; }
    console.error(err);
    send(res, 500, { error: 'Internal server error' });
  }
});

server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => {
  console.log('READY http://127.0.0.1:' + server.address().port);
});

function shutdown() {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => { server.closeAllConnections(); process.exit(0); }, 2000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
