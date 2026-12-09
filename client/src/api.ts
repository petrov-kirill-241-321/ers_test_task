export interface User { id: number; email: string }
export interface EmployeeInput { fullName: string; position: string; department: string }
export interface Employee extends EmployeeInput { id: number }
export interface EmployeePage { items: Employee[]; total: number; page: number; limit: number }
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, { ...options, credentials: 'same-origin', headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: string } | null;
    throw new ApiError(res.status, body?.error ?? `Ошибка запроса (${res.status}).`);
  }
  if (res.status === 204) return undefined as T;
  return await res.json() as T;
}
export function errorMessage(error: unknown) { return error instanceof ApiError ? error.message : 'Не удалось связаться с сервером. Повторите попытку.'; }
export const api = {
  me: (signal?: AbortSignal) => request<{ user: User }>('/auth/me', { signal }),
  auth: (mode: 'login' | 'register', email: string, password: string) => request<{ user: User }>(`/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email, password }) }),
  logout: () => request<void>('/auth/logout', { method: 'POST', body: '{}' }),
  employees: (search: string, department: string, page: number, signal?: AbortSignal) => request<EmployeePage>(`/employees?${new URLSearchParams({ search, department, page: String(page), limit: '20' })}`, { signal }),
  departments: (signal?: AbortSignal) => request<{ items: string[] }>('/employees/departments', { signal }),
  addEmployee: (input: EmployeeInput) => request<Employee>('/employees', { method: 'POST', body: JSON.stringify(input) }),
};
