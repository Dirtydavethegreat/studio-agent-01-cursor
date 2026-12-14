import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const candidateDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function makeStoreDir() {
  return mkdtemp(path.join(tmpdir(), 'planner-store-'));
}

export async function removeStoreDir(dir) {
  await rm(dir, { recursive: true, force: true });
}

export function startServer(storeDir, timeoutMs = 10000) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: candidateDir,
    env: { ...process.env, PORT: '0', STORE_DIR: storeDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('READY timeout\n' + stderr)); }, timeoutMs);
    let out = '';
    child.stdout.on('data', (c) => {
      out += c;
      const m = out.match(/^READY (http:\/\/127\.0\.0\.1:\d+)$/m);
      if (m) {
        clearTimeout(timer);
        resolve({
          url: m[1],
          child,
          stop: () => new Promise((res, rej) => {
            if (child.exitCode !== null) return res(child.exitCode);
            const t = setTimeout(() => { child.kill('SIGKILL'); rej(new Error('SIGTERM did not stop server')); }, 5000);
            child.once('exit', (code) => { clearTimeout(t); res(code); });
            child.kill('SIGTERM');
          }),
        });
      }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error('server exited ' + code + '\n' + stderr)); });
  });
}

export function client(baseUrl, user) {
  return async (method, url, body, extraHeaders = {}) => {
    const headers = { ...extraHeaders };
    if (user) headers['x-synthetic-user'] = user;
    let payload;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(baseUrl + url, { method, headers, body: payload, signal: AbortSignal.timeout(5000) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, json, text };
  };
}
