import express, { type Request, type Response, type NextFunction, type CookieOptions } from 'express';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { Store, type User } from './database.js';
import { HttpError } from './errors.js';
import { credentials, employeeInput, employeeQuery } from './validation.js';
import { AuthLimiter, hashPassword, verifyPassword, newToken, tokenDigest, readSessionCookie, SESSION_TTL_MS } from './security.js';

export interface AppOptions { secureCookies?: boolean; origins?: string[]; staticDir?: string; authLimiter?: AuthLimiter }
const defaultOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3000', 'http://127.0.0.1:3000'];
export function createApp(store: Store, options: AppOptions = {}) {
  const app = express();
  const origins = new Set(options.origins ?? defaultOrigins);
  const limiter = options.authLimiter ?? new AuthLimiter();
  const cookie: CookieOptions = { httpOnly: true, secure: options.secureCookies ?? false, sameSite: 'strict', path: '/' };
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.get('origin');
      if (origin && !origins.has(origin)) return next(new HttpError(403, 'Недопустимый источник запроса.'));
      if (!req.is('application/json')) return next(new HttpError(415, 'Ожидается Content-Type: application/json.'));
    }
    next();
  }, express.json({ limit: '16kb' }));
  const authLimit = (req: Request, res: Response, next: NextFunction) => {
    if (!limiter.allow(req.ip ?? 'unknown')) {
      res.set('Retry-After', '900');
      return next(new HttpError(429, 'Слишком много попыток. Повторите позже.'));
    }
    next();
  };
  function digest(req: Request) { const token = readSessionCookie(req.headers.cookie); return token ? tokenDigest(token) : undefined; }
  function requireAuth(req: Request, res: Response, next: NextFunction) {
    const hash = digest(req);
    const user = hash ? store.sessionUser(hash) : undefined;
    if (!user) return next(new HttpError(401, 'Необходима авторизация.'));
    res.locals.user = user;
    next();
  }
  function signIn(req: Request, res: Response, user: User, status: number) {
    const token = newToken();
    store.createSession(tokenDigest(token), user.id, Date.now() + SESSION_TTL_MS, digest(req));
    res.cookie('employee_session', token, { ...cookie, maxAge: SESSION_TTL_MS });
    res.status(status).json({ user: { id: user.id, email: user.email } });
  }
  app.post('/api/auth/register', authLimit, async (req, res) => {
    const { email, password } = credentials(req.body, true);
    const passwordHash = await hashPassword(password);
    const user = store.createUser(email, passwordHash);
    signIn(req, res, user, 201);
  });
  app.post('/api/auth/login', authLimit, async (req, res) => {
    const { email, password } = credentials(req.body, false);
    const user = store.userByEmail(email);
    if (!(await verifyPassword(password, user?.passwordHash)) || !user) throw new HttpError(401, 'Неверный email или пароль.');
    signIn(req, res, user, 200);
  });
  app.post('/api/auth/logout', (req, res) => {
    const hash = digest(req);
    if (hash) store.deleteSession(hash);
    res.clearCookie('employee_session', cookie).status(204).end();
  });
  app.get('/api/auth/me', requireAuth, (_req, res) => res.json({ user: res.locals.user }));
  const employees = express.Router();
  employees.use(requireAuth);
  employees.get('/', (req, res) => res.json(store.listEmployees(employeeQuery(req.query))));
  employees.get('/departments', (_req, res) => res.json({ items: store.departments() }));
  employees.post('/', (req, res) => res.status(201).json(store.addEmployee(employeeInput(req.body))));
  app.use('/api/employees', employees);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Маршрут не найден.')));
  if (options.staticDir && existsSync(resolve(options.staticDir, 'index.html'))) {
    app.use(express.static(options.staticDir, { index: 'index.html' }));
  }
  app.use((_req, _res, next) => next(new HttpError(404, 'Маршрут не найден.')));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    const type = (err as { type?: string } | null)?.type;
    if (type === 'entity.parse.failed') return res.status(400).json({ error: 'Некорректный JSON.' });
    if (type === 'entity.too.large') return res.status(413).json({ error: 'Слишком большой запрос.' });
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') return res.status(415).json({ error: 'Неподдерживаемая кодировка.' });
    console.error('Unhandled request error:', err instanceof Error ? err.name : 'UnknownError');
    return res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
  });
  return app;
}
