package dev.ajit.halauncher;

final class Config {
    /** Home Assistant base URL, no trailing slash */
    static final String HA_URL = "http://homeassistant.local:8123";
    /** Dashboard view that holds the custom:ampx-tv card */
    static final String HA_PATH = "/echo-show/dockly";
    /** Long-lived access token used to sign the WebView into HA */
    static final String HA_TOKEN = "PASTE_LONG_LIVED_ACCESS_TOKEN";
    /** WebView zoom in percent (TV is 1920x1080 @ density 2.0). 150 = 1280 CSS px wide */
    static final int ZOOM = 100;
    /** Offline fallback bundled in the APK */
    static final String FALLBACK_URL = "file:///android_asset/dashboard.html";
    static final String[] HIDDEN = { "dev.ajit.halauncher", "com.google.android.backdrop" };
    /** Full TV launcher opened by pressing DOWN again while the Apps tray is open (first installed wins) */
    static final String[] TV_LAUNCHERS = { "com.gathin.tvhome", "dev.erzen.home" };
    static final long TRAY_IDLE_MS = 20000;
    private Config() {}
}
