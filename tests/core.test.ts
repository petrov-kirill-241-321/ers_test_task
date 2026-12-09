import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/database.js';
import { credentials, employeeInput, employeeQuery } from '../server/validation.js';
import { AuthLimiter, hashPassword, verifyPassword, newToken, tokenDigest, readSessionCookie } from '../server/security.js';
import { HttpError } from '../server/errors.js';
const query = (search = '', department = '', page = 1, limit = 20) => ({ search, department, page, limit });
const sample = { fullName: 'Ёлкин Иван Петрович', position: 'Инженер', department: 'ИТ' };

test('credentials: email normalization, password preserved, invalid input rejected', () => {
  assert.deepEqual(credentials({ email: '  Test@Example.COM ', password: ' pass 123 ' }, true), { email: 'test@example.com', password: ' pass 123 ' });
  for (const body of [null, [], { email: 'not-an-email', password: '12345678' }, { email: 'x@y.ru', password: '123' }, { email: 'x@y.ru', password: 'a'.repeat(129) }]) assert.throws(() => credentials(body, true), HttpError);
});
test('employee input and pagination validation', () => {
  assert.deepEqual(employeeInput({ fullName: '  Иванов   Иван  ', position: ' QA ', department: ' IT ' }), { fullName: 'Иванов Иван', position: 'QA', department: 'IT' });
  for (const body of [null, {}, { ...sample, fullName: '  ' }, { ...sample, department: 123 }, { ...sample, position: 'a'.repeat(101) }]) assert.throws(() => employeeInput(body), HttpError);
  assert.deepEqual(employeeQuery({}), query());
  for (const invalid of [{ limit: '101' }, { page: '0' }, { page: '1.5' }, { search: ['a', 'b'] }, { department: 'a'.repeat(101) }]) assert.throws(() => employeeQuery(invalid), HttpError);
});
test('seed, Unicode substring search, combined filters, literal SQL/wildcard input', () => {
  const store = new Store(':memory:');
  try {
    assert.equal(store.listEmployees(query()).total, 5);
    assert.equal(store.listEmployees(query('ИВАНОВ')).total, 1);
    assert.equal(store.listEmployees(query('пЕТРОВ', 'Разработка')).total, 1);
    assert.equal(store.listEmployees(query('пЕТРОВ', 'Дизайн')).total, 0);
    assert.equal(store.listEmployees(query("' OR 1=1 --")).total, 0);
    assert.equal(store.listEmployees(query('%')).total, 0);
    const added = store.addEmployee(sample);
    assert.equal(store.listEmployees(query('Е\u0308ЛКИН')).items[0]?.id, added.id);
    assert.ok(store.departments().includes('ИТ'));
    assert.equal(store.listEmployees(query('', '', 1, 2)).items.length, 2);
    assert.equal(store.listEmployees(query('', '', 2, 2)).items.length, 2);
    assert.notEqual(store.listEmployees(query('', '', 1, 2)).items[0]?.id, store.listEmployees(query('', '', 2, 2)).items[0]?.id);
  } finally { store.close(); }
});
test('real file: seed is idempotent and employees, users, sessions survive restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'employee-test-'));
  let store: Store | undefined;
  try {
    const path = join(dir, 'db.sqlite');
    store = new Store(path);
    const employee = store.addEmployee(sample);
    const user = store.createUser('test@example.com', 'test-hash');
    const token = tokenDigest(newToken());
    store.createSession(token, user.id, Date.now() + 60000);
    store.close(); store = undefined;
    store = new Store(path);
    assert.equal(store.listEmployees(query()).total, 6);
    assert.equal(store.listEmployees(query('ёлкин')).items[0]?.id, employee.id);
    assert.equal(store.userByEmail(user.email)?.passwordHash, 'test-hash');
    assert.equal(store.sessionUser(token)?.email, user.email);
  } finally { store?.close(); rmSync(dir, { recursive: true, force: true }); }
});
test('unique email, session rotation, expiry and revocation', () => {
  const store = new Store(':memory:');
  try {
    const user = store.createUser('test@example.com', 'hash');
    assert.throws(() => store.createUser(user.email, 'newhash'), (err: unknown) => err instanceof HttpError && err.status === 409);
    const a = tokenDigest(newToken()), b = tokenDigest(newToken());
    const future = Date.now() + 10000;
    store.createSession(a, user.id, future);
    assert.equal(store.sessionUser(a)?.id, user.id);
    store.createSession(b, user.id, future, a);
    assert.equal(store.sessionUser(a), undefined);
    assert.equal(store.sessionUser(b, future), undefined);
    assert.equal(store.sessionUser(b)?.id, user.id);
    store.deleteSession(b);
    assert.equal(store.sessionUser(b), undefined);
  } finally { store.close(); }
});
test('password hashes have independent salts and verify securely', async () => {
  const a = await hashPassword('strong-password'), b = await hashPassword('strong-password');
  assert.notEqual(a, b);
  assert.ok(!a.includes('strong-password'));
  assert.equal(await verifyPassword('strong-password', a), true);
  assert.equal(await verifyPassword('incorrect-password', a), false);
  assert.equal(await verifyPassword('strong-password'), false);
  assert.equal(await verifyPassword('strong-password', 'bad'), false);
});
test('session token and cookie parsing', () => {
  const token = newToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/u);
  assert.match(tokenDigest(token), /^[0-9a-f]{64}$/u);
  assert.equal(readSessionCookie(`other=123; employee_session=${token}`), token);
  assert.equal(readSessionCookie('employee_session=bad'), undefined);
  assert.equal(readSessionCookie(), undefined);
});
test('bounded IP rate limiting and expiry', () => {
  const limiter = new AuthLimiter(2, 1000, 2);
  assert.equal(limiter.allow('a', 0), true);
  assert.equal(limiter.allow('a', 1), true);
  assert.equal(limiter.allow('a', 2), false);
  assert.equal(limiter.allow('b', 2), true);
  assert.equal(limiter.allow('c', 3), false);
  assert.equal(limiter.allow('c', 1002), true);
  assert.equal(limiter.allow('a', 1003), true);
});
