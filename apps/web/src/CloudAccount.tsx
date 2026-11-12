// 云端账号卡片：App 本地优先运作，登录云端后自动双向同步（联网时）。
import { useEffect, useState } from 'react';
import { Cloud, CloudOff, Loader2, LogOut, RefreshCw } from 'lucide-react';
import { Login } from './Login';
import { lastSyncStatus, logoutCloud, probeSession, serverBaseUrl, setStorageMode, storageMode, syncNow, syncUser, type SyncStatus, type SyncUser } from './local';
import './cloud-account.css';

const host = () => serverBaseUrl().replace(/^https?:\/\//, '');

function describe(status: SyncStatus, user: SyncUser | null): string {
  if (!user) return status.state === 'offline' ? '当前离线：数据保存在本机，联网并登录后自动同步。' : '未登录云端：数据只存在这台设备，联网登录后自动与网页版同步。';
  switch (status.state) {
    case 'syncing': return '正在同步…';
    case 'offline': return '当前离线，改动已保存在本机，联网后自动上传。';
    case 'error': return `同步出错：${status.error || '稍后自动重试'}`;
    case 'ok': {
      const time = status.at ? new Date(status.at).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      const flow = status.pushed ? `上传 ${status.pushed} 天` : status.pulled ? `更新 ${status.pulled} 天` : '数据已是最新';
      return `上次同步 ${time} · ${flow}`;
    }
    default: return status.state === 'logged-out' ? '未登录云端：数据只存在这台设备。' : '数据保存在本机，登录云端后自动同步。';
  }
}

export function CloudAccount() {
  // 浏览器直连云端模式（非 App）保留旧的模式切换
  if (storageMode() === 'server') {
    return (
      <section className="account-section cloud-account">
        <h2><Cloud size={16} /> 云端账号</h2>
        <p>已连接 {host()}，日记与日程和网页版实时同步。</p>
        <button
          className="account-row"
          onClick={() => { setStorageMode('local'); window.location.reload(); }}
        >
          切回单机模式 <span>云端与单机数据各自保留，互不影响</span>
        </button>
      </section>
    );
  }
  return <LocalSyncAccount />;
}

function LocalSyncAccount() {
  const [user, setUser] = useState<SyncUser | null>(() => syncUser());
  const [status, setStatus] = useState<SyncStatus>(() => lastSyncStatus());
  const [showLogin, setShowLogin] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void probeSession().then(setUser);
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent<SyncStatus>).detail;
      if (detail) setStatus(detail);
      void probeSession().then(setUser);
    };
    window.addEventListener('diary-sync-status', onStatus);
    return () => window.removeEventListener('diary-sync-status', onStatus);
  }, []);

  const manualSync = async () => {
    setBusy(true);
    try { await syncNow('manual'); } finally { setBusy(false); }
  };

  return (
    <section className="account-section cloud-account">
      <h2><Cloud size={16} /> 云端账号</h2>
      {showLogin && (
        <div className="login-overlay" role="dialog" aria-label="登录云端账号">
          <Login onAuth={async () => {
            const session = await probeSession();
            setUser(session);
            setShowLogin(false);
            if (session) {
              await syncNow('login');
              window.location.reload(); // 让通讯/共同窗口改为云端数据源
            }
          }} />
        </div>
      )}
      <p>{describe(status, user)}</p>
      {user ? (
        <button className="account-row" onClick={() => void manualSync()} disabled={busy}>
          {busy ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />} 立即同步
          <span>{user.username} · {host()}</span>
        </button>
      ) : (
        <button className="account-row" onClick={() => setShowLogin(true)}>
          登录云端账号 <span>{host()} · 与网页版同一份数据</span>
        </button>
      )}
      {user && (
        <button
          className="account-row quiet"
          onClick={async () => { await logoutCloud(); setUser(null); setStatus(lastSyncStatus()); window.location.reload(); }}
        >
          <LogOut size={15} /> 退出云端登录
          <span>退出后数据继续保存在本机</span>
        </button>
      )}
      {!user && <p className="cloud-note"><CloudOff size={13} /> 离线也能正常记录，联网登录后自动上传合并。</p>}
    </section>
  );
}
