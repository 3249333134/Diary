// 统一返回栈：安卓硬件返回键 / 浏览器返回键都按「浮层 → 上一层页面 → 主页面 → 退出」逐层回退。
// 之前 WebView 直接 canGoBack()/finish()，一次返回就跳回主页面甚至退出，弹窗与子页面都跳过。
import { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';

/** rank 越大越靠上：滚轮/下拉(40) > 对话框(30) > 页面内子视图(10) */
type BackLayer = { id: string; seq: number; rank: number; close: () => void };

const layers: BackLayer[] = [];
let layerSeq = 0;
let layerId = 0;
/** 页面级回退：返回 true 表示已回到上一个页面 */
let appBackHandler: (() => boolean) | undefined;

/** 注册一层可关闭的浮层；返回注销函数。同层级内后打开的先关闭。 */
export function pushBackLayer(id: string, close: () => void, rank = 20): () => void {
  const entry: BackLayer = { id, seq: ++layerSeq, rank, close };
  layers.push(entry);
  return () => {
    const index = layers.findIndex(item => item.seq === entry.seq);
    if (index >= 0) layers.splice(index, 1);
  };
}

export function setAppBackHandler(handler?: () => boolean) { appBackHandler = handler; }
export function backLayerCount() { return layers.length; }

/** 消费一次返回：优先关闭最上层浮层，再退回上一层页面。 */
export function consumeBack(): boolean {
  const top = layers.reduce<BackLayer | undefined>((best, item) =>
    !best || item.rank > best.rank || (item.rank === best.rank && item.seq > best.seq) ? item : best, undefined);
  if (top) { top.close(); return true; }
  return appBackHandler?.() ?? false;
}

/** 组件内浮层（对话框、滚轮选择器等）用这个 hook 挂到返回栈上。 */
export function useBackLayer(active: boolean, close: () => void, enabled = true, rank = 20) {
  const idRef = useRef('');
  if (!idRef.current) idRef.current = `back-layer-${++layerId}`;
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!active || !enabled) return;
    return pushBackLayer(idRef.current, () => closeRef.current(), rank);
  }, [active, enabled, rank]);
}

let initialized = false;
let lastExitPress = 0;
let hint: HTMLElement | null = null;

function showExitHint(text: string) {
  if (typeof document === 'undefined') return;
  if (hint) hint.remove();
  const el = document.createElement('div');
  el.className = 'back-exit-hint';
  el.setAttribute('role', 'status');
  el.style.cssText = 'position:fixed;left:50%;bottom:calc(84px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:2000;padding:10px 18px;border-radius:20px;background:rgba(30,24,48,.9);color:#fff;font:500 14px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.2);pointer-events:none;white-space:nowrap';
  el.textContent = text;
  document.body.appendChild(el);
  hint = el;
  window.setTimeout(() => { if (hint === el) { el.remove(); hint = null; } }, 2200);
}

function onBack() {
  if (consumeBack()) return;
  const now = Date.now();
  // 已到主页面：两秒内再按一次才退出，避免误触直接回到桌面
  if (Capacitor.isNativePlatform() && now - lastExitPress < 2200) {
    lastExitPress = 0;
    void CapacitorApp.exitApp().catch(() => { /* 忽略 */ });
    return;
  }
  lastExitPress = now;
  showExitHint(Capacitor.isNativePlatform() ? '再按一次返回键退出' : '已经回到主页面');
}

const BACK_GUARD = 'diaryBackGuard';

/** 浏览器/非原生环境：一条哨兵历史记录吸收返回键，避免直接离开页面。 */
function initBrowserBackGuard() {
  if (typeof window === 'undefined' || !window.history?.pushState) return;
  try {
    window.history.replaceState({ ...(window.history.state || {}), [BACK_GUARD]: 'root' }, '');
    window.history.pushState({ [BACK_GUARD]: true }, '');
  } catch { return; }
  window.addEventListener('popstate', event => {
    // 组织详情页自己管理 history.state，不要抢它的返回
    if (event.state?.diaryOrganization) return;
    onBack();
    // 弹出后补回哨兵，下一次返回仍然落在应用内
    try { window.history.pushState({ [BACK_GUARD]: true }, ''); } catch { /* 忽略 */ }
  });
}

export function initBackButton() {
  if (initialized) return;
  initialized = true;
  if (Capacitor.isNativePlatform()) {
    // 注册 backButton 监听后，@capacitor/app 不再自动 goBack/finish，回退完全由 JS 决定
    void CapacitorApp.addListener('backButton', () => onBack());
  } else {
    initBrowserBackGuard();
  }
}
