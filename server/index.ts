import { resolve } from 'node:path';
import { Store } from './database.js';
import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const host = process.env.HOST ?? '127.0.0.1';
const origins = process.env.PUBLIC_ORIGINS?.split(',').map(s => new URL(s.trim()).origin);
const store = new Store(process.env.DB_PATH ?? resolve('data/employees.sqlite'));
const app = createApp(store, {
  secureCookies: process.env.SECURE_COOKIES === 'true',
  origins,
  staticDir: resolve('dist/client'),
});
const server = app.listen(port, host, () => console.log(`Employee directory: http://${host}:${port}`));
server.on('error', (err) => { console.error(err.message); store.close(); process.exitCode = 1; });
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => { store.close(); });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
