import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 移动端默认以「在线模式」运行：WebView 直接加载本机服务上的同一套前端。
 * 这样 App 与网页共用同一份代码、同一套接口与登录态，UI/交互完全一致。
 *
 * CAP_SERVER_URL 用法：
 *   未设置            → http://10.0.2.2:4320（Android 模拟器访问宿主机 127.0.0.1）
 *   http://<局域网IP>:4320 → 真机调试（演示服务需带 --lan 启动）
 *   bundled           → 把 apps/web/dist 打进 APK 离线运行（此时接口需另外可达）
 */
const serverUrl = process.env.CAP_SERVER_URL || 'http://10.0.2.2:4320';

const config: CapacitorConfig = {
  appId: 'com.diary.app',
  appName: '独立日记',
  webDir: '../web/dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#f5f5f9',
    adjustMarginsForEdgeToEdge: 'auto',
  },
  ...(serverUrl === 'bundled' ? {} : { server: { url: serverUrl, cleartext: true } }),
};

export default config;
