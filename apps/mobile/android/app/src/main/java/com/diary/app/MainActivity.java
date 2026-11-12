package com.diary.app;

import android.os.Bundle;
import android.webkit.CookieManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(CalendarPlugin.class);
    super.onCreate(savedInstanceState);
    // 云端模式：WebView 壳(http://localhost) 访问远程服务器属于跨站，
    // 放行第三方 Cookie 才能保住登录 session
    CookieManager.getInstance().setAcceptThirdPartyCookies(bridge.getWebView(), true);
  }
}
