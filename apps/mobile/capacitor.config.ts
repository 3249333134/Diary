import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 移动端默认「内置离线包」运行：WebView 直接加载打进 APK 的 apps/web/dist。
 * App 内数据走本地优先（IndexedDB），登录后可同步到云端接口
 * （默认 https://47.115.220.98:3399，可在 localStorage 的 diary.server.base 覆盖）。
 *
 * 只有需要真机/模拟器联调开发服务器时，才显式设置 CAP_SERVER_URL：
 *   CAP_SERVER_URL=http://10.0.2.2:4320   → 模拟器加载宿主机演示服务
 *   CAP_SERVER_URL=http://<局域网IP>:4320 → 真机加载局域网演示服务
 *   未设置                                 → 使用包内前端（正式安装包的形态）
 */
const serverUrl = process.env.CAP_SERVER_URL || '';

const config: CapacitorConfig = {
  appId: 'com.diary.app',
  appName: '独立日记',
  webDir: '../web/dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#f5f5f9',
    adjustMarginsForEdgeToEdge: 'auto',
  },
  ...(serverUrl ? { server: { url: serverUrl, cleartext: true } } : {}),
};

export default config;
