import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Store } from '../server/database.js';
import { createApp } from '../server/app.js';
import { AuthLimiter, readSessionCookie, tokenDigest } from '../server/security.js';

const sample = { fullName: 'Тестов Иван Иванович', position: 'Инженер', department: 'ИТ' };
const credentials = { email: 'test@example.com', password: 'strong-password' };

test('HTTP: complete authorization and employee workflow', async () => {
  const store = new Store(':memory:');
  const server = createApp(store).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/api`;
  const get = (path: string, cookie?: string) => fetch(url + path, { headers: cookie ? { Cookie: cookie } : {} });
  const post = (path: string, body: unknown, cookie?: string, headers: Record<string, string> = {}) => fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await get('/employees')).status, 401);
    assert.equal((await get('/employees/departments')).status, 401);
    assert.equal((await get('/auth/me')).status, 401);
    assert.equal((await post('/employees', sample)).status, 401);
    assert.equal((await post('/auth/register', { ...credentials, password: 'bad' })).status, 400);
    assert.equal((await post('/auth/register', credentials, undefined, { Origin: 'https://evil.example' })).status, 403);
    const register = await post('/auth/register', credentials);
    assert.equal(register.status, 201);
    const user = (await register.json()).user;
    assert.equal(user.email, credentials.email);
    assert.equal(user.passwordHash, undefined);
    const setCookie = register.headers.get('set-cookie')!;
    assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /SameSite=Strict/i);
    const cookie = setCookie.split(';')[0]!;
    assert.equal(store.sessionUser(tokenDigest(readSessionCookie(cookie)!))?.email, credentials.email);
    assert.notEqual(store.userByEmail(credentials.email)?.passwordHash, credentials.password);
    assert.equal((await post('/auth/register', credentials)).status, 409);
    assert.equal((await get('/auth/me', cookie)).status, 200);
    const initial = await get('/employees', cookie);
    assert.equal(initial.headers.get('cache-control'), 'no-store');
    assert.equal((await initial.json()).total, 5);
    assert.equal((await post('/employees', { ...sample, fullName: ' ' }, cookie)).status, 400);
    assert.equal((await post('/employees', sample, cookie, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post('/employees', sample, cookie)).status, 201);
    assert.equal((await get('/employees?search=' + encodeURIComponent('ТЕСТОВ') + '&department=' + encodeURIComponent('ИТ'), cookie).then(r => r.json())).total, 1);
    assert.equal((await get('/employees/departments', cookie).then(r => r.json())).items.includes('ИТ'), true);
    assert.equal((await get('/employees?limit=999', cookie)).status, 400);
    assert.equal((await get('/employees?search=%27%20OR%201%3D1', cookie).then(r => r.json())).total, 0);
    assert.equal((await post('/auth/login', { ...credentials, password: 'incorrect' })).status, 401);
    const login = await post('/auth/login', credentials, cookie);
    assert.equal(login.status, 200);
    const newCookie = login.headers.get('set-cookie')!.split(';')[0]!;
    assert.notEqual(cookie, newCookie);
    assert.equal((await get('/employees', cookie)).status, 401);
    assert.equal((await post('/auth/logout', {}, newCookie)).status, 204);
    assert.equal((await get('/employees', newCookie)).status, 401);
    assert.equal((await get('/missing', newCookie)).status, 404);
  } finally { await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())); store.close(); }
});

test('HTTP: bad JSON, content type, size limits and authentication throttling', async () => {
  const store = new Store(':memory:');
  const server = createApp(store, { authLimiter: new AuthLimiter(2) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/api/auth/login`;
  const post = (body: string, contentType = 'application/json') => fetch(url, { method: 'POST', headers: { 'Content-Type': contentType }, body });
  try {
    assert.equal((await post('{')).status, 400);
    assert.equal((await post('{}', 'text/plain')).status, 415);
    assert.equal((await post(JSON.stringify({ oversized: 'x'.repeat(17000) }))).status, 413);
    assert.equal((await post('{}')).status, 400);
    assert.equal((await post('{}')).status, 400);
    assert.equal((await post('{}')).status, 429);
  } finally { await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())); store.close(); }
});
