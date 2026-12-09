import { HttpError } from './errors.js';

export function normalized(value: string): string {
  return value.trim().normalize('NFC').replace(/\s+/gu, ' ');
}
export function searchKey(value: string): string { return normalized(value).toLowerCase(); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Ожидается JSON-объект.');
  return value as Record<string, unknown>;
}
function required(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw new HttpError(400, `Укажите ${label}.`);
  const result = normalized(value);
  if (!result || result.length > max || /[\p{Cc}]/u.test(result)) throw new HttpError(400, `Поле «${label}»: от 1 до ${max} символов.`);
  return result;
}
export function credentials(body: unknown, registering: boolean) {
  const data = object(body);
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || /[\p{Cc}]/u.test(email)) throw new HttpError(400, 'Некорректный email.');
  const password = data.password;
  if (typeof password !== 'string' || password.length < (registering ? 8 : 1) || password.length > 128) {
    throw new HttpError(400, registering ? 'Пароль должен содержать от 8 до 128 символов.' : 'Укажите пароль (до 128 символов).');
  }
  return { email, password };
}
export function employeeInput(body: unknown) {
  const data = object(body);
  return { fullName: required(data.fullName, 'ФИО', 150), position: required(data.position, 'Должность', 100), department: required(data.department, 'Отдел', 100) };
}
function queryString(value: unknown, label: string, max: number): string {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > max) throw new HttpError(400, `Некорректный параметр ${label}.`);
  return normalized(value);
}
function integer(value: unknown, label: string, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/u.test(value)) throw new HttpError(400, `Некорректный параметр ${label}.`);
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new HttpError(400, `Некорректный параметр ${label}.`);
  return n;
}
export function employeeQuery(query: Record<string, unknown>) {
  return { search: queryString(query.search, 'search', 150), department: queryString(query.department, 'department', 100), page: integer(query.page, 'page', 1, 1_000_000), limit: integer(query.limit, 'limit', 20, 100) };
}
export type EmployeeInput = ReturnType<typeof employeeInput>;
export type EmployeeQuery = ReturnType<typeof employeeQuery>;
