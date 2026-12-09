import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HttpError } from './errors.js';
import { searchKey, type EmployeeInput, type EmployeeQuery } from './validation.js';

export interface User { id: number; email: string }
interface UserWithPassword extends User { passwordHash: string }
export interface Employee extends EmployeeInput { id: number }
const seed: EmployeeInput[] = [
  { fullName: 'Иванов Александр Сергеевич', position: 'Backend-разработчик', department: 'Разработка' },
  { fullName: 'Смирнова Анна Игоревна', position: 'UX/UI-дизайнер', department: 'Дизайн' },
  { fullName: 'Петров Дмитрий Олегович', position: 'QA-инженер', department: 'Разработка' },
  { fullName: 'Кузнецова Мария Андреевна', position: 'HR-менеджер', department: 'Персонал' },
  { fullName: 'Соколов Алексей Викторович', position: 'Финансовый аналитик', department: 'Финансы' },
];
export const employeeColumns = 'id, full_name AS fullName, position, department';
export function employeeWhere(query: EmployeeQuery) {
  const conditions: string[] = [];
  const params: string[] = [];
  if (query.department) { conditions.push('department = ?'); params.push(query.department); }
  if (query.search) { conditions.push('instr(full_name_search, ?) > 0'); params.push(searchKey(query.search)); }
  return { where: conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '', params };
}
export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
      this.migrate();
    } catch (error) { this.db.close(); throw error; }
  }
  private migrate() {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
      if (version > 1) throw new Error('Unsupported database version');
      if (version === 0) {
        this.db.exec(`
          CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL) STRICT;
          CREATE TABLE sessions (token_hash TEXT PRIMARY KEY NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL) STRICT;
          CREATE INDEX sessions_expiry_idx ON sessions(expires_at);
          CREATE TABLE employees (id INTEGER PRIMARY KEY, full_name TEXT NOT NULL, full_name_search TEXT NOT NULL, position TEXT NOT NULL, department TEXT NOT NULL,
            CHECK(length(full_name) BETWEEN 1 AND 150), CHECK(length(position) BETWEEN 1 AND 100), CHECK(length(department) BETWEEN 1 AND 100)) STRICT;
          CREATE INDEX employees_department_id_idx ON employees(department, id DESC);
        `);
        for (const entry of seed) this.addEmployee(entry);
        this.db.exec('PRAGMA user_version = 1');
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  createUser(email: string, passwordHash: string): User {
    const row = this.db.prepare('INSERT INTO users(email, password_hash) VALUES (?, ?) ON CONFLICT(email) DO NOTHING RETURNING id, email').get(email, passwordHash);
    if (!row) throw new HttpError(409, 'Пользователь с таким email уже существует.');
    return row as unknown as User;
  }
  userByEmail(email: string): UserWithPassword | undefined {
    return this.db.prepare('SELECT id, email, password_hash AS passwordHash FROM users WHERE email = ?').get(email) as unknown as UserWithPassword | undefined;
  }
  createSession(digest: string, userId: number, expiresAt: number, oldDigest?: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
      if (oldDigest) this.deleteSession(oldDigest);
      this.db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(digest, userId, expiresAt);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  sessionUser(digest: string, now = Date.now()): User | undefined {
    return this.db.prepare('SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?').get(digest, now) as unknown as User | undefined;
  }
  deleteSession(digest: string) { this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest); }
  addEmployee(input: EmployeeInput): Employee {
    return this.db.prepare(`INSERT INTO employees(full_name, full_name_search, position, department) VALUES (?, ?, ?, ?) RETURNING ${employeeColumns}`).get(input.fullName, searchKey(input.fullName), input.position, input.department) as unknown as Employee;
  }
  listEmployees(query: EmployeeQuery) {
    const { where, params } = employeeWhere(query);
    const total = Number(this.db.prepare(`SELECT count(*) AS total FROM employees${where}`).get(...params)?.total);
    const items = this.db.prepare(`SELECT ${employeeColumns} FROM employees${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, query.limit, (query.page - 1) * query.limit) as unknown as Employee[];
    return { items, total, page: query.page, limit: query.limit };
  }
  departments(): string[] {
    return this.db.prepare('SELECT DISTINCT department FROM employees ORDER BY department').all().map(row => String(row.department));
  }
  close() { this.db.close(); }
}
