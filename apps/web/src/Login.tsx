import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { AlertCircle, BookOpen, Check, Eye, EyeOff, Loader2, Lock, ShieldCheck, Smartphone, Sparkles, User } from 'lucide-react';
import { api } from './api';
import { setStorageMode } from './local';
import './login.css';

const NAME_KEY = 'diary.login.username';

function readRemembered(): string {
  try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; }
}

export function Login({ onAuth }: { onAuth: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState(readRemembered);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(() => !!readRemembered());
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!readRemembered()) nameRef.current?.focus();
    else passwordRef.current?.focus();
  }, []);

  const switchMode = (next: 'login' | 'register') => {
    if (next === mode) return;
    setMode(next);
    setError('');
    setPassword('');
    setConfirm('');
    setShowPassword(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (loading) return;
    setError('');
    const name = username.trim();
    if (!name) { setError('请输入用户名'); nameRef.current?.focus(); return; }
    if (!password) { setError('请输入密码'); passwordRef.current?.focus(); return; }
    if (mode === 'register') {
      if (name.length < 2) { setError('用户名至少 2 个字符'); nameRef.current?.focus(); return; }
      if (password.length < 6) { setError('密码至少 6 位'); passwordRef.current?.focus(); return; }
      if (password !== confirm) { setError('两次输入的密码不一致'); return; }
    }
    setLoading(true);
    try {
      if (mode === 'login') await api.auth.login(name, password);
      else await api.auth.register(name, password);
      try {
        if (remember) localStorage.setItem(NAME_KEY, name);
        else localStorage.removeItem(NAME_KEY);
      } catch { /* 隐私模式下忽略 */ }
      onAuth();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '操作失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  const host = typeof window === 'undefined' ? '' : window.location.host;

  // App 内切到云端模式后，保留一条退回单机的通道（浏览器直接访问服务器时不显示）
  let fromApp = false;
  try { fromApp = Capacitor.isNativePlatform() && localStorage.getItem('diary-storage') === 'server'; } catch { /* ignore */ }

  return (
    <div className="login-page">
      <div className="login-shell">
        <aside className="login-aside" aria-hidden="true">
          <div className="login-aside-glow login-aside-glow-a" />
          <div className="login-aside-glow login-aside-glow-b" />

          <div className="login-aside-top">
            <div className="login-logo"><BookOpen size={26} /></div>
            <div>
              <strong>独立日记</strong>
              <span>Independent Diary</span>
            </div>
          </div>

          <div className="login-aside-body">
            <h2>把每一天，<br />写回你自己的地方。</h2>
            <p>四象限日程、事实记录与长期记忆，全部存在你自己的服务器上。</p>
            <ul>
              <li><Check size={15} /><span>四象限日程，一眼看清轻重缓急</span></li>
              <li><Check size={15} /><span>每日事实与思考，可检索、可回溯</span></li>
              <li><Check size={15} /><span>私有部署，数据不经过第三方</span></li>
            </ul>
          </div>

          <div className="login-aside-foot">
            <ShieldCheck size={15} />
            <span>{host || '私有服务器'} · 数据仅存于你的实例</span>
          </div>
        </aside>

        <section className="login-card">
          <header className="login-head">
            <div className="login-head-brand">
              <span className="login-head-logo"><BookOpen size={20} /></span>
              <strong>独立日记</strong>
            </div>
            <h1>{mode === 'login' ? '欢迎回来' : '创建你的账号'}</h1>
            <p>{mode === 'login' ? '登录后继续记录今天' : '数据会保存在这台服务器上'}</p>
          </header>

          <div className="login-tabs" role="tablist" aria-label="登录或注册">
            <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'active' : ''} onClick={() => switchMode('login')}>登录</button>
            <button type="button" role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'active' : ''} onClick={() => switchMode('register')}>注册</button>
            <span className={`login-tabs-thumb ${mode}`} aria-hidden="true" />
          </div>

          <form onSubmit={submit} className="login-form" noValidate>
            <label className="login-field">
              <span>用户名</span>
              <div className={`login-input ${error && !username.trim() ? 'invalid' : ''}`}>
                <User size={17} />
                <input
                  ref={nameRef}
                  type="text"
                  value={username}
                  onChange={(e) => { setUsername(e.target.value); if (error) setError(''); }}
                  placeholder={mode === 'register' ? '2-80 个字符' : '请输入用户名'}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={80}
                  disabled={loading}
                />
              </div>
            </label>

            <label className="login-field">
              <span>密码</span>
              <div className="login-input">
                <Lock size={17} />
                <input
                  ref={passwordRef}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); if (error) setError(''); }}
                  placeholder={mode === 'register' ? '至少 6 位' : '请输入密码'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  maxLength={128}
                  disabled={loading}
                />
                <button
                  type="button"
                  className="login-eye"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>

            {mode === 'register' && (
              <label className="login-field">
                <span>确认密码</span>
                <div className="login-input">
                  <Lock size={17} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirm}
                    onChange={(e) => { setConfirm(e.target.value); if (error) setError(''); }}
                    placeholder="再输入一次"
                    autoComplete="new-password"
                    maxLength={128}
                    disabled={loading}
                  />
                </div>
              </label>
            )}

            {error && (
              <div className="login-error" role="alert">
                <AlertCircle size={15} />
                <span>{error}</span>
              </div>
            )}

            {mode === 'login' && (
              <label className="login-remember">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                <span>记住用户名</span>
              </label>
            )}

            <button type="submit" className="login-submit" disabled={loading}>
              {loading
                ? <><Loader2 size={17} className="spin" />{mode === 'login' ? '登录中…' : '创建中…'}</>
                : <>{mode === 'login' ? '登录' : '创建并登录'}<Sparkles size={16} /></>}
            </button>
          </form>

          <footer className="login-foot">
            {mode === 'login'
              ? <>还没有账号？<button type="button" onClick={() => switchMode('register')}>立即注册</button></>
              : <>已有账号？<button type="button" onClick={() => switchMode('login')}>返回登录</button></>}
          </footer>

          {fromApp && (
            <button
              type="button"
              className="login-local-fallback"
              onClick={() => { setStorageMode('local'); window.location.reload(); }}
            >
              <Smartphone size={14} />
              改用单机模式 · 数据存本机，无需登录
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
