package dev.ajit.halauncher;

import android.annotation.SuppressLint;
import android.service.dreams.DreamService;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * System screensaver: the Home Assistant dashboard (Dockly view) in "saver" style
 * (dark, blurred energy-tinted background). Works over any launcher or app; any key exits.
 */
public class HaDream extends DreamService {

    private WebView web;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    public void onAttachedToWindow() {
        super.onAttachedToWindow();
        setInteractive(false);      // any key or touch wakes
        setFullscreen(true);
        setScreenBright(false);     // let the system dim the panel where supported
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(false);
        s.setLoadWithOverviewMode(false);
        web.setInitialScale(Config.ZOOM);
        web.setBackgroundColor(0xFF000000);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) {
                if (url != null && url.startsWith(Config.HA_URL)) v.evaluateJavascript(MainActivity.KIOSK_JS, null);
            }
        });
        setContentView(web, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadDataWithBaseURL(Config.HA_URL + "/", MainActivity.bootHtml(Config.HA_PATH + "?saver=1"),
                "text/html", "utf-8", null);
    }

    @Override
    public void onDetachedFromWindow() {
        if (web != null) { web.stopLoading(); web.destroy(); web = null; }
        super.onDetachedFromWindow();
    }
}
