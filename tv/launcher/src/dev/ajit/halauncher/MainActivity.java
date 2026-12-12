package dev.ajit.halauncher;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * TV home. Full-screen HA dashboard (Echo Show style) is the home screen.
 * D-pad DOWN / OK slides up an Apps tray (Google TV style). UP / BACK hides it.
 */
public class MainActivity extends Activity {

    private WebView web;
    private LinearLayout tray;      // whole bottom panel
    private LinearLayout appRow;
    private HorizontalScrollView scroller;
    private TextView hint;
    private boolean trayShown;

    private View moving;            // tile being moved, null when not in move mode
    private TextView trayTitle;
    private static final String PREFS = "ha_home", KEY_ORDER = "app_order";
    private final Handler h = new Handler();
    private final Runnable autoHide = new Runnable() {
        @Override public void run() { hideTray(); }
    };

    private int dp(float v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private GradientDrawable rounded(int color, float r, int stroke) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(r));
        if (stroke != 0) g.setStroke(dp(3), stroke);
        return g;
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF05070C);

        // ---- Dashboard: full screen ----
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(false);
        s.setLoadWithOverviewMode(false);
        s.setAllowFileAccess(true);
        s.setAllowUniversalAccessFromFileURLs(true);   // asset page may call HA API
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setBackgroundColor(0xFF05070C);
        web.setFocusable(false);
        web.setFocusableInTouchMode(false);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setInitialScale(Config.ZOOM);
        web.setWebViewClient(new HaClient());
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        loadHa();

        // ---- Hint chip shown while tray is hidden ----
        hint = new TextView(this);
        hint.setText("▼  Apps");
        hint.setTextColor(0xCCFFFFFF);
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        hint.setPadding(dp(16), dp(6), dp(16), dp(6));
        hint.setBackground(rounded(0x55000000, 20, 0));
        FrameLayout.LayoutParams hlp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        hlp.bottomMargin = dp(10);
        root.addView(hint, hlp);

        // ---- Apps tray ----
        tray = new LinearLayout(this);
        tray.setOrientation(LinearLayout.VERTICAL);
        tray.setPadding(dp(40), dp(28), dp(40), dp(24));
        tray.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP,
                new int[]{0xF205070C, 0xE005070C, 0x0005070C}));
        tray.setClipChildren(false);
        tray.setClipToPadding(false);

        TextView title = new TextView(this);
        trayTitle = title;
        title.setText("Apps  ·  hold OK to move  ·  ▼ TV launcher");
        title.setTextColor(0xE6FFFFFF);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        title.setPadding(dp(10), 0, 0, dp(10));
        tray.addView(title);

        scroller = new HorizontalScrollView(this);
        scroller.setHorizontalScrollBarEnabled(false);
        scroller.setClipChildren(false);
        scroller.setClipToPadding(false);
        scroller.setPadding(dp(10), dp(10), dp(10), dp(10));
        appRow = new LinearLayout(this);
        appRow.setOrientation(LinearLayout.HORIZONTAL);
        appRow.setClipChildren(false);
        scroller.addView(appRow);
        tray.addView(scroller, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(86)));

        root.addView(tray, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        tray.setVisibility(View.INVISIBLE);

        setContentView(root);
        loadApps();
    }

    // ---------------- Home Assistant sign-in ----------------

    /**
     * Seeds HA's frontend auth (localStorage.hassTokens) with the long-lived
     * token on the HA origin, then opens the dashboard. No login screen.
     */
    private void loadHa() {
        web.loadDataWithBaseURL(Config.HA_URL + "/", bootHtml(Config.HA_PATH), "text/html", "utf-8", null);
    }

    /** Page that seeds HA's frontend auth with the long-lived token, then opens {@code path}. */
    static String bootHtml(String path) {
        String tokens = "{\"hassUrl\":\"" + Config.HA_URL + "\",\"clientId\":\"" + Config.HA_URL + "/\","
                + "\"expires\":9999999999999,\"refresh_token\":\"\",\"access_token\":\"" + Config.HA_TOKEN + "\","
                + "\"expires_in\":315360000,\"token_type\":\"Bearer\"}";
        String html = "<html><body style='background:#05070c'><script>"
                + "try{localStorage.setItem('hassTokens'," + jsString(tokens) + ");"
                + "localStorage.setItem('dockedSidebar','\"always_hidden\"');"
                + "localStorage.setItem('selectedTheme','{\"dark\":true}');}catch(e){}"
                + "location.replace('" + path + "');"
                + "</script></body></html>";
        return html;
    }

    private static String jsString(String v) {
        return "'" + v.replace("\\", "\\\\").replace("'", "\\'") + "'";
    }

    /** Hides HA's top bar and sidebar so the dashboard fills the TV. */
    static final String KIOSK_JS =
            "(function(){function q(r,s){return r&&r.shadowRoot?r.shadowRoot.querySelector(s):null}"
          + "function go(){try{var ha=document.querySelector('home-assistant');var main=q(ha,'home-assistant-main');"
          + "if(!main)return;var dr=main.shadowRoot.querySelector('ha-drawer');"
          + "var sb=main.shadowRoot.querySelector('ha-sidebar');if(sb)sb.style.display='none';"
          + "if(dr){dr.style.setProperty('--mdc-drawer-width','0px');}"
          + "var ll=main.shadowRoot.querySelector('partial-panel-resolver ha-panel-lovelace');"
          + "var root=q(ll,'hui-root');if(!root)return;var sr=root.shadowRoot;"
          + "if(!sr.getElementById('tvk')){var st=document.createElement('style');st.id='tvk';"
          + "st.textContent='.header,app-header,.toolbar{display:none!important}#view{padding-top:0!important;min-height:100vh!important}"
          + "hui-view-container{padding-top:0!important}';sr.appendChild(st);}"
          + "}catch(e){}}go();setInterval(go,1500);})();";

    private final class HaClient extends WebViewClient {
        @Override
        public void onPageFinished(WebView v, String url) {
            if (url != null && url.startsWith(Config.HA_URL)) v.evaluateJavascript(KIOSK_JS, null);
        }

        @Override
        public void onReceivedError(WebView v, android.webkit.WebResourceRequest req,
                                    android.webkit.WebResourceError err) {
            // HA unreachable: show bundled dashboard, retry HA in 60 s
            if (req.isForMainFrame() && req.getUrl().toString().startsWith(Config.HA_URL)) {
                v.loadUrl(Config.FALLBACK_URL);
                h.postDelayed(new Runnable() { @Override public void run() { loadHa(); } }, 60000);
            }
        }
    }

    // ---------------- tray show / hide ----------------

    private void showTray() {
        if (trayShown) { bumpIdle(); return; }
        trayShown = true;
        hint.animate().alpha(0f).setDuration(150).start();
        tray.setVisibility(View.VISIBLE);
        tray.setTranslationY(tray.getHeight() > 0 ? tray.getHeight() : dp(220));
        tray.animate().translationY(0).setDuration(220).start();
        if (appRow.getChildCount() > 0) appRow.getChildAt(0).requestFocus();
        bumpIdle();
    }

    private void hideTray() {
        if (moving != null) endMove();
        if (!trayShown) return;
        trayShown = false;
        h.removeCallbacks(autoHide);
        tray.animate().translationY(tray.getHeight()).setDuration(200).withEndAction(new Runnable() {
            @Override public void run() { if (!trayShown) tray.setVisibility(View.INVISIBLE); }
        }).start();
        hint.animate().alpha(1f).setDuration(200).start();
        scroller.scrollTo(0, 0);
    }

    private void bumpIdle() {
        h.removeCallbacks(autoHide);
        h.postDelayed(autoHide, Config.TRAY_IDLE_MS);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();

        if (e.getAction() == KeyEvent.ACTION_DOWN) {
            if (!trayShown) {
                switch (k) {
                    case KeyEvent.KEYCODE_DPAD_DOWN:
                    case KeyEvent.KEYCODE_DPAD_CENTER:
                    case KeyEvent.KEYCODE_ENTER:
                    case KeyEvent.KEYCODE_DPAD_LEFT:
                    case KeyEvent.KEYCODE_DPAD_RIGHT:
                    case KeyEvent.KEYCODE_MENU:
                        showTray();
                        return true;
                    case KeyEvent.KEYCODE_BACK:
                        return true;           // home screen: swallow BACK
                }
            } else if (moving != null) {
                bumpIdle();
                switch (k) {
                    case KeyEvent.KEYCODE_DPAD_LEFT:  shift(-1); return true;
                    case KeyEvent.KEYCODE_DPAD_RIGHT: shift(1);  return true;
                    case KeyEvent.KEYCODE_DPAD_CENTER: case KeyEvent.KEYCODE_ENTER:
                    case KeyEvent.KEYCODE_BACK: case KeyEvent.KEYCODE_DPAD_UP:
                    case KeyEvent.KEYCODE_DPAD_DOWN: case KeyEvent.KEYCODE_MENU:
                        if (e.getRepeatCount() == 0) endMove();
                        return true;
                }
                return true;
            } else {
                bumpIdle();
                if ((k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER)
                        && (e.getRepeatCount() > 0 || e.isLongPress())) {
                    View f = getCurrentFocus();       // OK held down: enter move mode
                    if (f != null && f.getParent() == appRow) { startMove(f); return true; }
                }
                if (k == KeyEvent.KEYCODE_MENU) {
                    View f = getCurrentFocus();
                    if (f != null && f.getParent() == appRow) { startMove(f); return true; }
                }
                if (k == KeyEvent.KEYCODE_DPAD_DOWN && e.getRepeatCount() == 0) {
                    openTvLauncher();                 // DOWN again: full TV launcher
                    return true;
                }
                if (k == KeyEvent.KEYCODE_DPAD_UP || k == KeyEvent.KEYCODE_BACK) {
                    hideTray();
                    return true;
                }
            }
        } else if (e.getAction() == KeyEvent.ACTION_UP && moving != null) {
            return true;
        } else if (e.getAction() == KeyEvent.ACTION_UP && !trayShown
                && (k == KeyEvent.KEYCODE_BACK || k == KeyEvent.KEYCODE_DPAD_DOWN
                    || k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER)) {
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    // ---------------- lifecycle ----------------

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        loadApps();
    }

    @Override
    protected void onPause() {
        web.onPause();
        hideTray();
        super.onPause();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (!trayShown) loadHa();   // HOME while home: reload dashboard
        hideTray();
    }

    // ---------------- apps ----------------

    private static final class App { String label; ComponentName cn; Drawable art; boolean banner; }

    private void loadApps() {
        if (moving != null) return;
        PackageManager pm = getPackageManager();
        Map<String, App> byPkg = new HashMap<>();
        String[] cats = { Intent.CATEGORY_LEANBACK_LAUNCHER, Intent.CATEGORY_LAUNCHER };
        for (String cat : cats) {
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(cat);
            for (ResolveInfo ri : pm.queryIntentActivities(q, 0)) {
                ActivityInfo ai = ri.activityInfo;
                if (hidden(ai.packageName) || byPkg.containsKey(ai.packageName)) continue;
                App a = new App();
                a.label = String.valueOf(ri.loadLabel(pm));
                a.cn = new ComponentName(ai.packageName, ai.name);
                Drawable ban = null;
                try { ban = ai.loadBanner(pm); } catch (Throwable ignored) {}
                if (ban == null) try { ban = pm.getApplicationBanner(ai.packageName); } catch (Throwable ignored) {}
                a.banner = ban != null;
                a.art = ban != null ? ban : ri.loadIcon(pm);
                byPkg.put(ai.packageName, a);
            }
        }
        List<App> apps = new ArrayList<>(byPkg.values());
        final List<String> order = java.util.Arrays.asList(
                getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_ORDER, "").split(","));
        Collections.sort(apps, new Comparator<App>() {
            @Override public int compare(App x, App y) {
                int ix = order.indexOf(x.cn.getPackageName()), iy = order.indexOf(y.cn.getPackageName());
                if (ix < 0) ix = Integer.MAX_VALUE; if (iy < 0) iy = Integer.MAX_VALUE;   // new apps go last
                if (ix != iy) return ix < iy ? -1 : 1;
                return x.label.compareToIgnoreCase(y.label);
            }
        });
        appRow.removeAllViews();
        for (App a : apps) appRow.addView(tile(a));
    }

    private boolean hidden(String pkg) {
        for (String x : Config.HIDDEN) if (x.equals(pkg)) return true;
        return false;
    }

    private final View.OnFocusChangeListener focusFx = new View.OnFocusChangeListener() {
        @Override public void onFocusChange(View v, boolean has) {
            if (v == moving) return;   // keep move highlight while it is re-parented
            float s = has ? 1.12f : 1f;
            v.animate().scaleX(s).scaleY(s).setDuration(140).start();
            v.setElevation(has ? dp(8) : 0);
            v.setBackground(rounded(0xFF1C2533, 12, has ? 0xFFFFFFFF : 0));
        }
    };

    private View tile(final App a) {
        FrameLayout t = new FrameLayout(this);
        t.setFocusable(true);
        t.setClickable(true);
        t.setBackground(rounded(0xFF1C2533, 12, 0));
        t.setClipToOutline(true);
        if (a.banner) {
            ImageView iv = new ImageView(this);
            iv.setImageDrawable(a.art);
            iv.setScaleType(ImageView.ScaleType.FIT_XY);
            t.addView(iv, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        } else {
            LinearLayout col = new LinearLayout(this);
            col.setOrientation(LinearLayout.VERTICAL);
            col.setGravity(Gravity.CENTER);
            ImageView iv = new ImageView(this);
            iv.setImageDrawable(a.art);
            iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
            col.addView(iv, new LinearLayout.LayoutParams(dp(28), dp(28)));
            TextView tv = new TextView(this);
            tv.setText(a.label);
            tv.setTextColor(Color.WHITE);
            tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
            tv.setSingleLine(true);
            tv.setGravity(Gravity.CENTER);
            tv.setPadding(dp(6), dp(6), dp(6), 0);
            col.addView(tv);
            t.addView(col, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        t.setTag(a.cn.getPackageName());
        t.setOnFocusChangeListener(focusFx);
        t.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { if (moving == null) launch(a.cn); }
        });
        t.setOnLongClickListener(new View.OnLongClickListener() {
            @Override public boolean onLongClick(View v) { startMove(v); return true; }
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(104), dp(58)); // 16:9 TV banner, compact
        lp.setMargins(dp(7), 0, dp(7), 0);
        t.setLayoutParams(lp);
        return t;
    }

    // ---------------- move mode ----------------

    private void startMove(View v) {
        if (moving != null) return;
        v.setPressed(false);
        v.cancelLongPress();
        moving = v;
        v.animate().scaleX(1.2f).scaleY(1.2f).translationY(-dp(6)).setDuration(140).start();
        v.setBackground(rounded(0xFF1C2533, 12, 0xFFFFC24B));
        trayTitle.setText("Moving  ·  ◀ ▶ to move, OK to drop");
        bumpIdle();
    }

    private void shift(int dir) {
        int i = appRow.indexOfChild(moving), j = i + dir;
        if (j < 0 || j >= appRow.getChildCount()) return;
        appRow.removeViewAt(i);
        appRow.addView(moving, j);
        moving.requestFocus();
        final View m = moving;
        m.post(new Runnable() { @Override public void run() {
            m.requestRectangleOnScreen(new android.graphics.Rect(-dp(40), 0, m.getWidth() + dp(40), m.getHeight()), false);
        }});
    }

    private void endMove() {
        View v = moving;
        moving = null;
        if (v != null) {
            v.animate().scaleX(1.12f).scaleY(1.12f).translationY(0).setDuration(140).start();
            v.setBackground(rounded(0xFF1C2533, 12, v.hasFocus() ? 0xFFFFFFFF : 0));
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < appRow.getChildCount(); i++) {
            Object tag = appRow.getChildAt(i).getTag();
            if (tag != null) { if (sb.length() > 0) sb.append(','); sb.append(tag); }
        }
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_ORDER, sb.toString()).apply();
        trayTitle.setText("Apps  ·  hold OK to move  ·  ▼ TV launcher");
    }

    private void openTvLauncher() {
        PackageManager pm = getPackageManager();
        for (String pkg : Config.TV_LAUNCHERS) {
            Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setPackage(pkg);
            List<ResolveInfo> r = pm.queryIntentActivities(i, 0);
            if (r.isEmpty()) continue;
            ActivityInfo ai = r.get(0).activityInfo;
            hideTray();
            startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                    .setComponent(new ComponentName(ai.packageName, ai.name))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return;
        }
    }

    private void launch(ComponentName cn) {
        PackageManager pm = getPackageManager();
        Intent i = pm.getLeanbackLaunchIntentForPackage(cn.getPackageName());
        if (i == null) i = pm.getLaunchIntentForPackage(cn.getPackageName());
        if (i == null) i = new Intent(Intent.ACTION_MAIN).setComponent(cn);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        try { startActivity(i); } catch (Exception ignored) {}
    }
}
