import { describe, expect, it } from 'vitest';
import { backLayerCount, consumeBack, pushBackLayer, setAppBackHandler } from './backStack';

describe('返回栈', () => {
  it('按层级优先关闭最上层浮层，同层级按打开顺序后进先出', () => {
    setAppBackHandler(undefined);
    const closed: string[] = [];
    const unDialog = pushBackLayer('dialog', () => closed.push('dialog'), 30);
    const unPicker = pushBackLayer('picker', () => closed.push('picker'), 40);
    const unPanel = pushBackLayer('panel', () => closed.push('panel'), 10);
    const unDialog2 = pushBackLayer('dialog2', () => closed.push('dialog2'), 30);
    expect(backLayerCount()).toBe(4);
    expect(consumeBack()).toBe(true);
    expect(closed).toEqual(['picker']); // 滚轮比对话框靠上
    // 手动注销已关闭的层，模拟组件卸载
    unPicker();
    expect(consumeBack()).toBe(true);
    expect(closed).toEqual(['picker', 'dialog2']); // 同层级后打开的先关
    unDialog2();
    expect(consumeBack()).toBe(true);
    expect(closed).toEqual(['picker', 'dialog2', 'dialog']);
    unDialog();
    expect(consumeBack()).toBe(true);
    expect(closed).toEqual(['picker', 'dialog2', 'dialog', 'panel']);
    unPanel();
    expect(backLayerCount()).toBe(0);
  });

  it('浮层清空后才回退页面，页面回退耗尽返回 false', () => {
    setAppBackHandler(undefined);
    const un = pushBackLayer('dialog', () => {}, 30);
    let pages = 2;
    setAppBackHandler(() => { if (pages <= 0) return false; pages--; return true; });
    expect(consumeBack()).toBe(true);
    expect(pages).toBe(2); // 第一次只关弹窗
    un();
    expect(consumeBack()).toBe(true);
    expect(consumeBack()).toBe(true);
    expect(pages).toBe(0);
    expect(consumeBack()).toBe(false); // 已到主页面
    setAppBackHandler(undefined);
  });
});
