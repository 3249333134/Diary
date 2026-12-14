import { describe, expect, it } from 'vitest';
import { localCaptureTime } from './captureTime';

const today = '2026-12-13'; // 周日

describe('离线规则时间识别', () => {
  it('识别中文相对日期 + 下午时段 + 半点', () => {
    expect(localCaptureTime('明天下午五点半回公司开会', today)).toEqual({ date: '2026-12-14', time: '17:30' });
  });
  it('识别数字时间与下周 X', () => {
    expect(localCaptureTime('下周三 15:00 项目汇报', today)).toEqual({ date: '2026-12-16', time: '15:00' });
  });
  it('识别后天与上午', () => {
    expect(localCaptureTime('后天上午9点交材料', today)).toEqual({ date: '2026-12-15', time: '09:00' });
  });
  it('识别月日与晚上时段', () => {
    expect(localCaptureTime('12月20日晚上8点聚餐', today)).toEqual({ date: '2026-12-20', time: '20:00' });
  });
  it('识别中文数字时刻', () => {
    expect(localCaptureTime('今天二十三点十分复盘', today)).toEqual({ date: '2026-12-13', time: '23:10' });
  });
  it('只有日期词时不填当前时间', () => {
    expect(localCaptureTime('明天交报表', today)).toEqual({ date: '2026-12-14', time: '' });
  });
  it('没有时间词时返回 null，交回原兜底逻辑', () => {
    expect(localCaptureTime('随便记一件事', today)).toBeNull();
  });
});
