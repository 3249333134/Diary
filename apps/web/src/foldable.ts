type FoldSegment = { left: number; top: number; width: number; height: number };
declare global {
  interface Window { getWindowSegments?: () => FoldSegment[] }
}

/**
 * 折叠屏适配：
 * - 检测硬件双屏分段（Window Segments API，可用时），把铰链宽度暴露为 --fold-hinge-w，
 *   让侧栏与内容分居折叠两侧，内容不落在铰链上。
 * - 标记当前视口形态：data-fold="dual"（近方形中等视口，双折叠展开）/ "tri"（宽幅大屏，三折叠全展开）。
 * 纯 DOM 监听，不参与 React 渲染。
 */
export function initFoldableWatch() {
  const root = document.documentElement;
  const clearHinge = () => { root.style.removeProperty('--fold-hinge-w'); delete root.dataset.foldHinge; };
  const update = () => {
    let segments: FoldSegment[] | undefined;
    try { segments = window.getWindowSegments?.(); } catch { segments = undefined; }
    if (segments && segments.length > 1) {
      const [a, b] = segments;
      // 左右并排两屏：中间竖向铰链
      if (Math.abs(a.top - b.top) < 2 && Math.abs(a.height - b.height) < 2) {
        const left = Math.min(a.left + a.width, b.left);
        const right = Math.max(a.left + a.width, b.left);
        const hinge = Math.max(0, right - left);
        if (hinge > 4) { root.style.setProperty('--fold-hinge-w', `${Math.round(hinge)}px`); root.dataset.foldHinge = 'vertical'; }
        else clearHinge();
      } else clearHinge();
    } else clearHinge();
    const w = window.innerWidth, h = window.innerHeight;
    root.dataset.fold = w >= 640 && h >= 640 && w <= 1099 ? 'dual' : w >= 1100 && h >= 640 && w <= 1700 ? 'tri' : '';
    if (!root.dataset.fold) delete root.dataset.fold;
  };
  update();
  window.addEventListener('resize', update, { passive: true });
  window.addEventListener('orientationchange', update, { passive: true });
  return () => { window.removeEventListener('resize', update); window.removeEventListener('orientationchange', update); };
}
