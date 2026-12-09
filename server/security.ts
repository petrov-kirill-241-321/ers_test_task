import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { HttpError } from './errors.js';

const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let active = 0;
function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (active >= 4) return Promise.reject(new HttpError(503, 'Сервис авторизации занят. Повторите попытку.'));
  active++;
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, options, (error, key) => error ? reject(error) : resolve(key));
  }).finally(() => { active--; });
}
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt-v1:${salt.toString('hex')}:${key.toString('hex')}`;
}
// Dummy digest equalizes the expensive path for unknown email addresses.
const dummyHash = `scrypt-v1:${'0'.repeat(32)}:${'0'.repeat(128)}`;
export async function verifyPassword(password: string, stored?: string): Promise<boolean> {
  const [version, salt, digest, extra] = (stored ?? dummyHash).split(':');
  if (version !== 'scrypt-v1' || !salt || !digest || extra !== undefined || !/^[a-f0-9]{32}$/u.test(salt) || !/^[a-f0-9]{128}$/u.test(digest)) return false;
  const actual = await derive(password, Buffer.from(salt, 'hex'));
  return timingSafeEqual(actual, Buffer.from(digest, 'hex')) && stored !== undefined;
}
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export function newToken(): string { return randomBytes(32).toString('base64url'); }
export function tokenDigest(token: string): string { return createHash('sha256').update(token).digest('hex'); }
export function readSessionCookie(header?: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    const token = rest.join('=');
    if (name === 'employee_session' && /^[A-Za-z0-9_-]{43}$/u.test(token)) return token;
  }
  return undefined;
}
// Single-process, bounded IP limiter. No timers or unbounded maps.
export class AuthLimiter {
  private entries = new Map<string, { count: number; until: number }>();
  constructor(private readonly max = 20, private readonly windowMs = 15 * 60_000, private readonly capacity = 10_000) {}
  allow(ip: string, now = Date.now()): boolean {
    const current = this.entries.get(ip);
    if (current && current.until > now) {
      if (current.count >= this.max) return false;
      current.count++;
      return true;
    }
    if (this.entries.size >= this.capacity && !this.entries.has(ip)) {
      for (const [key, entry] of this.entries) if (entry.until <= now) this.entries.delete(key);
      if (this.entries.size >= this.capacity) return false;
    }
    this.entries.set(ip, { count: 1, until: now + this.windowMs });
    return true;
  }
}
