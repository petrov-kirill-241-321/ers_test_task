import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, errorMessage, type EmployeeInput, type EmployeePage, type User } from './api';

function Auth({ onSuccess }: { onSuccess: (user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try { onSuccess((await api.auth(mode, email, password)).user); }
    catch (err) { setError(errorMessage(err)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <main className="auth-layout"><section className="auth-card">
    <div className="brand"><span className="brand-icon" aria-hidden="true">С</span> Сотрудники</div>
    <p className="eyebrow">Внутренний справочник</p>
    <h1>{mode === 'login' ? 'Вход в систему' : 'Создание аккаунта'}</h1>
    <p className="muted">{mode === 'login' ? 'Войдите, чтобы просматривать список сотрудников.' : 'Зарегистрируйтесь, чтобы получить доступ к справочнику.'}</p>
    <form onSubmit={submit} className="stack">
      <label>Email<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" disabled={busy} /></label>
      <label>Пароль<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'register' ? 8 : 1} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} disabled={busy} /></label>
      {mode === 'register' && <p className="hint">От 8 до 128 символов.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Выполняется…' : mode === 'login' ? 'Войти' : 'Зарегистрироваться'}</button>
    </form>
    <p className="auth-switch">{mode === 'login' ? 'Нет аккаунта?' : 'Уже есть аккаунт?'} <button className="text-button" disabled={busy} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setPassword(''); setError(''); }}>{mode === 'login' ? 'Регистрация' : 'Войти'}</button></p>
  </section></main>;
}

const emptyInput: EmployeeInput = { fullName: '', position: '', department: '' };
function EmployeeForm({ departments, onAdded, onCancel, onError }: { departments: string[]; onAdded: () => void; onCancel: () => void; onError: (error: unknown) => void }) {
  const [input, setInput] = useState<EmployeeInput>(emptyInput);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const fields: { key: keyof EmployeeInput; label: string; max: number; placeholder: string }[] = [
    { key: 'fullName', label: 'ФИО', max: 150, placeholder: 'Иванов Иван Иванович' },
    { key: 'position', label: 'Должность', max: 100, placeholder: 'Инженер' },
    { key: 'department', label: 'Отдел', max: 100, placeholder: 'Разработка' },
  ];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (Object.values(input).some(value => !value.trim())) { setError('Заполните все обязательные поля.'); return; }
    inFlight.current = true; setBusy(true); setError('');
    try { await api.addEmployee(input); onAdded(); }
    catch (err) { setError(errorMessage(err)); onError(err); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section className="panel add-panel" aria-labelledby="add-title">
    <h2 id="add-title">Новый сотрудник</h2><p className="muted">Все поля обязательны. Можно выбрать существующий отдел или указать новый.</p>
    <form onSubmit={submit} className="stack">
      <div className="form-grid">{fields.map(({ key, label, max, placeholder }) => <label key={key}>{label}<input required maxLength={max} placeholder={placeholder} value={input[key]} disabled={busy} list={key === 'department' ? 'department-suggestions' : undefined} onChange={e => setInput(old => ({ ...old, [key]: e.target.value }))} /></label>)}</div>
      <datalist id="department-suggestions">{departments.map(d => <option key={d} value={d} />)}</datalist>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="primary" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить сотрудника'}</button><button type="button" className="secondary" onClick={onCancel} disabled={busy}>Отмена</button></div>
    </form>
  </section>;
}

function Directory({ user, onSignedOut }: { user: User; onSignedOut: () => void }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState({ search: '', department: '', page: 1 });
  const [departments, setDepartments] = useState<string[]>([]);
  const [data, setData] = useState<EmployeePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [departmentError, setDepartmentError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [revision, setRevision] = useState(0);
  const authError = useCallback((err: unknown) => { if (err instanceof ApiError && err.status === 401) onSignedOut(); }, [onSignedOut]);
  useEffect(() => {
    const timer = window.setTimeout(() => setFilter(old => old.search === search ? old : { ...old, search, page: 1 }), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    setDepartmentError('');
    api.departments(controller.signal).then(result => { if (!controller.signal.aborted) setDepartments(result.items); }).catch(err => {
      if (!controller.signal.aborted) { authError(err); setDepartmentError(errorMessage(err)); }
    });
    return () => controller.abort();
  }, [revision, authError]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setData(null);
    api.employees(filter.search, filter.department, filter.page, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(err => { if (!controller.signal.aborted) { authError(err); setError(errorMessage(err)); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [filter, revision, authError]);
  async function logout() {
    setLoggingOut(true); setLogoutError('');
    try { await api.logout(); onSignedOut(); }
    catch (err) { setLogoutError(errorMessage(err)); }
    finally { setLoggingOut(false); }
  }
  function reset() { setSearch(''); setFilter({ search: '', department: '', page: 1 }); }
  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const pendingSearch = search !== filter.search;
  return <><header className="topbar"><div className="topbar-inner"><div className="brand"><span className="brand-icon" aria-hidden="true">С</span> Сотрудники</div><div className="account"><span title={user.email}>{user.email}</span><button className="secondary" disabled={loggingOut} onClick={logout}>{loggingOut ? 'Выход…' : 'Выйти'}</button></div></div></header>
    <main className="directory"><div className="heading"><div><p className="eyebrow">Справочник персонала</p><h1>Список сотрудников</h1><p className="muted">Поиск, фильтрация и добавление сотрудников.</p></div><button className="primary" disabled={adding} onClick={() => { setAdding(true); setNotice(''); }}>+ Добавить сотрудника</button></div>
    {logoutError && <p className="error" role="alert">{logoutError}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {adding && <EmployeeForm departments={departments} onCancel={() => setAdding(false)} onError={authError} onAdded={() => { setAdding(false); reset(); setRevision(v => v + 1); setNotice('Сотрудник добавлен.'); }} />}
    <section className="panel" aria-label="Список сотрудников"><div className="filters"><label>Поиск по ФИО<input type="search" value={search} maxLength={150} onChange={e => setSearch(e.target.value)} placeholder="Введите имя или фамилию" /></label><label>Отдел<select value={filter.department} onChange={e => setFilter(old => ({ ...old, department: e.target.value, search, page: 1 }))}><option value="">Все отделы</option>{departments.map(d => <option key={d}>{d}</option>)}</select></label><button className="secondary" onClick={reset} disabled={!search && !filter.department}>Сбросить</button></div>
    {departmentError && <div className="error" role="alert">Не удалось загрузить отделы. {departmentError} <button className="text-button" onClick={() => setRevision(v => v + 1)}>Повторить</button></div>}
    {error ? <div className="empty" role="alert"><p>{error}</p><button className="secondary" onClick={() => setRevision(v => v + 1)}>Повторить</button></div> : loading || pendingSearch ? <div className="empty" role="status">Загрузка сотрудников…</div> : data && <>
      <div className="results" role="status">Найдено: <strong>{data.total}</strong></div>
      <div className="table-scroll"><table><thead><tr><th scope="col">ФИО</th><th scope="col">Должность</th><th scope="col">Отдел</th></tr></thead><tbody>{data.items.map(employee => <tr key={employee.id}><td className="employee-name">{employee.fullName}</td><td>{employee.position}</td><td><span className="department">{employee.department}</span></td></tr>)}</tbody></table></div>
      {!data.items.length && <div className="empty">Сотрудники не найдены.</div>}
      {pageCount > 1 && <div className="pagination"><span>Страница {data.page} из {pageCount}</span><div className="actions"><button className="secondary" disabled={data.page <= 1} onClick={() => setFilter(old => ({ ...old, page: old.page - 1 }))}>Назад</button><button className="secondary" disabled={data.page >= pageCount} onClick={() => setFilter(old => ({ ...old, page: old.page + 1 }))}>Далее</button></div></div>}
    </>}</section></main></>;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    api.me(controller.signal).then(({ user }) => { if (!controller.signal.aborted) { setUser(user); setStatus('ready'); } }).catch(err => {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && err.status === 401) { setUser(null); setStatus('ready'); }
      else setStatus('error');
    });
    return () => controller.abort();
  }, [attempt]);
  const signOut = useCallback(() => setUser(null), []);
  if (status === 'loading') return <main className="auth-layout"><p role="status">Проверка сессии…</p></main>;
  if (status === 'error') return <main className="auth-layout"><section className="auth-card"><h1>Нет связи с сервером</h1><button className="primary" onClick={() => setAttempt(v => v + 1)}>Повторить</button></section></main>;
  return user ? <Directory user={user} onSignedOut={signOut} /> : <Auth onSuccess={setUser} />;
}
