// 数据备份：把整库日记与设置导出成 JSON，或从备份恢复。
// 手机本地模式与电脑服务端都支持，用于在两端之间搬数据。
import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import type { DiaryDocument } from '@diary/contracts';
import { api } from './api';
import { localModeEnabled } from './local';

type BackupPayload = { diaries?: Array<{ date: string; document: DiaryDocument }>; settings?: Record<string, unknown> };

export function DataBackup() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const local = localModeEnabled();

  const exportAll = async () => {
    setBusy(true);
    setMessage('');
    try {
      const payload = await api.exportData();
      const name = `独立日记备份-${new Date().toISOString().slice(0, 10)}.json`;
      const file = new File([JSON.stringify(payload)], name, { type: 'application/json' });
      const canShare = (navigator as Navigator & { canShare?: (data: ShareData) => boolean }).canShare;
      if (canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
      } else {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        URL.revokeObjectURL(url);
      }
      setMessage(`已导出 ${payload.diaries.length} 天日记，可保存到手机后随时恢复。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '导出失败');
    } finally {
      setBusy(false);
    }
  };

  const importAll = async (file: File) => {
    setBusy(true);
    setMessage('');
    try {
      const payload = JSON.parse(await file.text()) as BackupPayload;
      if (!Array.isArray(payload.diaries)) throw new Error('这不是有效的备份文件');
      const result = await api.importData({ diaries: payload.diaries, settings: payload.settings });
      setMessage(`已导入 ${result.imported} 天日记，正在刷新…`);
      window.setTimeout(() => window.location.reload(), 900);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '导入失败');
    } finally {
      setBusy(false);
    }
  };

  return <section className="account-section">
    <h2>数据备份</h2>
    <p>{local ? '数据保存在这台手机上（单机模式）。建议定期导出备份，换机或误删时可恢复。' : '当前连接到电脑上的服务。可导出备份后导入手机 App，实现离线使用。'}</p>
    <div className="backup-actions">
      <button className="quiet-button" disabled={busy} onClick={() => void exportAll()}><Download size={18}/> 导出备份</button>
      <button className="quiet-button" disabled={busy} onClick={() => input.current?.click()}><Upload size={18}/> 导入备份</button>
      <input ref={input} type="file" accept="application/json,.json" hidden onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void importAll(file);
      }}/>
    </div>
    {message && <p className="backup-note" role="status">{message}</p>}
  </section>;
}
