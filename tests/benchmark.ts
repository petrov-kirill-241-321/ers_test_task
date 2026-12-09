import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { Store, employeeWhere, employeeColumns } from '../server/database.js';
import { hashPassword } from '../server/security.js';

const store = new Store(':memory:');
const count = 10_000;
const insert = store.db.prepare('INSERT INTO employees(full_name, full_name_search, position, department) VALUES (?, ?, ?, ?)');
try {
  store.db.exec('BEGIN');
  for (let i = 0; i < count; i++) {
    const name = `Сотрудник ${String(i).padStart(5, '0')} Иванович`;
    insert.run(name, name.toLowerCase(), 'Инженер', `Отдел ${i % 20}`);
  }
  store.db.exec('COMMIT');
  console.log(`Node ${process.version}; SQLite ${store.db.prepare('SELECT sqlite_version() AS version').get()?.version}; CPU ${cpus()[0]?.model}; rows ${count + 5}; in-memory database`);
  const scenarios = [
    { label: 'first page', search: '', department: '', page: 1, limit: 20 },
    { label: 'department', search: '', department: 'Отдел 3', page: 1, limit: 20 },
    { label: 'substring', search: '0001', department: '', page: 1, limit: 20 },
    { label: 'department + substring', search: 'ИВАНОВИЧ', department: 'Отдел 3', page: 1, limit: 20 },
    { label: 'deep offset', search: '', department: '', page: 400, limit: 20 },
  ];
  for (const q of scenarios) {
    for (let i = 0; i < 30; i++) store.listEmployees(q);
    const times = Array.from({ length: 300 }, () => { const start = performance.now(); store.listEmployees(q); return performance.now() - start; }).sort((a,b) => a-b);
    const { where, params } = employeeWhere(q);
    const plan = store.db.prepare(`EXPLAIN QUERY PLAN SELECT ${employeeColumns} FROM employees${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, q.limit, (q.page - 1) * q.limit).map(row => row.detail);
    console.log(`${q.label}: p50=${times[149]!.toFixed(3)} ms p95=${times[284]!.toFixed(3)} ms; ${plan.join('; ')}`);
  }
  const times = [];
  for (let i = 0; i < 8; i++) { const start = performance.now(); await hashPassword('benchmark-password'); times.push(performance.now() - start); }
  console.log(`scrypt: sequential n=8; mean=${(times.reduce((a,b)=>a+b,0)/times.length).toFixed(1)} ms; range=${Math.min(...times).toFixed(1)}–${Math.max(...times).toFixed(1)} ms`);
} finally { store.close(); }
