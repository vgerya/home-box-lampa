package local.homebox.lampa;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** One WebView with the bundled UI. The bridge exists only for the bundled origin and only in its main frame. */
public class MainActivity extends ComponentActivity {
    static final String ORIGIN = "https://" + WebViewAssetLoader.DEFAULT_DOMAIN;
    private static final String START = ORIGIN + "/index.html";
    private static final int EXTERNAL = 7;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Http http = new Http();
    private FrameLayout root;
    private WebView web;
    private JavaScriptReplyProxy page;
    private int playId = -1, extIndex;
    private double extStart;
    private boolean fullscreenVideo;
    private WebChromeClient.CustomViewCallback fullscreenDone;
    private View fullscreenView;

    @Override protected void onCreate(Bundle b) {
        EdgeToEdge.enable(this);
        super.onCreate(b);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(10, 10, 11));
        setContentView(root);
        // The page has no access to system insets on older WebViews, so bars and keyboard are padded here.
        root.setOnApplyWindowInsetsListener((v, i) -> {
            androidx.core.graphics.Insets s = androidx.core.view.WindowInsetsCompat.toWindowInsetsCompat(i, v).getInsets(
                androidx.core.view.WindowInsetsCompat.Type.systemBars() | androidx.core.view.WindowInsetsCompat.Type.displayCutout() | androidx.core.view.WindowInsetsCompat.Type.ime());
            if (fullscreenVideo) v.setPadding(0, 0, 0, 0); else v.setPadding(s.left, s.top, s.right, s.bottom);
            return android.os.Build.VERSION.SDK_INT >= 30 ? android.view.WindowInsets.CONSUMED : i.consumeSystemWindowInsets();
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (fullscreenView != null) hideFullscreen(); else if (page != null) send("back", new JSONObject()); else finish();
            }
        });
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            TextView t = new TextView(this);
            t.setText("Обновите «Android System WebView» и Chrome в Google Play, затем откройте приложение снова.");
            t.setTextColor(Color.WHITE); t.setTextSize(18); t.setPadding(48, 96, 48, 48); root.addView(t);
            return;
        }
        createWeb();
    }

    private void createWeb() {
        web = new WebView(this);
        page = null;
        web.setBackgroundColor(Color.rgb(10, 10, 11));
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE); // http channel logos inside the https page
        s.setTextZoom(100);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder().addPathHandler("/", path -> {
            String p = path.isEmpty() ? "index.html" : path;
            try {
                String type = p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".html") ? "text/html" : p.endsWith(".svg") ? "image/svg+xml" : p.endsWith(".png") ? "image/png" : p.endsWith(".woff2") ? "font/woff2" : p.endsWith(".woff") ? "font/woff" : "application/octet-stream";
                return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, getAssets().open("www/" + p));
            } catch (java.io.IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
            }
        }).build();
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return loader.shouldInterceptRequest(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (!r.isForMainFrame()) return false;
                if (r.getUrl().toString().startsWith(ORIGIN + "/")) return false;
                if (r.hasGesture()) openUrl(r.getUrl().toString()); // links leave the app; nothing foreign loads in the main frame
                return true;
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                root.removeView(v); v.destroy(); createWeb(); // the system reclaimed memory while a film was playing
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() { // full screen for trailers
            @Override public void onShowCustomView(View v, CustomViewCallback c) {
                if (fullscreenView != null) { c.onCustomViewHidden(); return; }
                fullscreenView = v; fullscreenDone = c; fullscreenVideo = true; root.addView(v); web.setVisibility(View.GONE); bars(false);
            }
            @Override public void onHideCustomView() { hideFullscreen(); }
        });
        WebViewCompat.addWebMessageListener(web, "HBAndroid", Collections.singleton(ORIGIN), (view, message, origin, isMainFrame, reply) -> {
            if (!isMainFrame || !ORIGIN.equals(origin.toString())) return;
            page = reply;
            if (message.getType() == WebMessageCompat.TYPE_STRING) handle(message.getData());
        });
        web.loadUrl(isTv() ? START + "?tv=1" : START);
    }

    /** Android TV, Google TV and set-top boxes: the page switches to its remote-control (10-foot) layout. */
    private boolean isTv() {
        android.app.UiModeManager ui = (android.app.UiModeManager) getSystemService(UI_MODE_SERVICE);
        PackageManager pm = getPackageManager();
        return (ui != null && ui.getCurrentModeType() == android.content.res.Configuration.UI_MODE_TYPE_TELEVISION)
            || pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK) || !pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN);
    }

    private void bars(boolean show) {
        androidx.core.view.WindowInsetsControllerCompat c = new androidx.core.view.WindowInsetsControllerCompat(getWindow(), root);
        c.setSystemBarsBehavior(androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (show) c.show(androidx.core.view.WindowInsetsCompat.Type.systemBars()); else c.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars());
        root.requestApplyInsets();
    }

    private void hideFullscreen() {
        if (fullscreenView == null) return;
        root.removeView(fullscreenView); fullscreenView = null; fullscreenVideo = false; web.setVisibility(View.VISIBLE); bars(true);
        if (fullscreenDone != null) fullscreenDone.onCustomViewHidden();
        fullscreenDone = null;
    }

    // ---- messages ----

    private void send(String event, JSONObject data) {
        try { if (page != null) page.postMessage(new JSONObject().put("event", event).put("data", data).toString()); } catch (JSONException | RuntimeException ignored) { }
    }
    private void answer(int id, Object result, String error) {
        main.post(() -> {
            if (page == null || isDestroyed()) return;
            try {
                JSONObject o = new JSONObject().put("id", id);
                if (error != null) o.put("error", error); else o.put("result", result == null ? JSONObject.NULL : result);
                page.postMessage(o.toString());
            } catch (JSONException | RuntimeException ignored) { }
        });
    }

    private void handle(String text) {
        int id = 0;
        try {
            JSONObject m = new JSONObject(text), a = m.optJSONObject("args");
            if (a == null) a = new JSONObject();
            id = m.getInt("id");
            final int n = id;
            switch (m.getString("method")) {
                case "hello": answer(id, true, null); break;
                case "http": http.start(id, a, (r, e) -> answer(n, r, e)); break;
                case "cancel": http.cancel(a.getInt("id")); break;
                case "ips": new Thread(() -> answer(n, ips(), null)).start(); break;
                case "players": answer(id, players(), null); break;
                case "play": play(id, a); break;
                case "chapters": PlayerActivity.chapters(a.optInt("index", -1), a.optJSONArray("list")); answer(id, true, null); break;
                case "stats": answer(id, PlayerActivity.stats(a), null); break;
                case "open": answer(id, openUrl(a.getString("url")), null); break;
                case "exit": finishAndRemoveTask(); break;
                default: answer(id, null, "Неизвестная команда");
            }
        } catch (JSONException e) { answer(id, null, "Неверный запрос"); }
    }

    private boolean openUrl(String url) {
        Uri u = Uri.parse(url);
        String s = u.getScheme() == null ? "" : u.getScheme().toLowerCase(java.util.Locale.ROOT);
        if (!s.equals("http") && !s.equals("https") && !s.equals("magnet")) return false;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)); return true; } catch (ActivityNotFoundException | SecurityException e) { return false; }
    }

    static JSONArray ips() {
        JSONArray out = new JSONArray();
        try {
            for (NetworkInterface i : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                String n = i.getName();
                if (!i.isUp() || i.isLoopback() || i.isPointToPoint() || n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("tun")) continue;
                for (InetAddress a : Collections.list(i.getInetAddresses())) if (a instanceof Inet4Address && a.isSiteLocalAddress()) out.put(a.getHostAddress());
            }
        } catch (java.net.SocketException ignored) { }
        return out;
    }

    // ---- playback ----

    private static final String[][] APPS = { {"vlc", "VLC", "org.videolan.vlc"}, {"mxpro", "MX Player Pro", "com.mxtech.videoplayer.pro"}, {"mx", "MX Player", "com.mxtech.videoplayer.ad"}, {"mpv", "mpv", "is.xyz.mpv"} };

    private JSONArray players() throws JSONException {
        JSONArray out = new JSONArray().put(new JSONObject().put("id", "internal").put("name", "Встроенный плеер"));
        for (String[] a : APPS) try { getPackageManager().getPackageInfo(a[2], 0); out.put(new JSONObject().put("id", a[0]).put("name", a[1])); } catch (PackageManager.NameNotFoundException ignored) { }
        return out.put(new JSONObject().put("id", "other").put("name", "Другое приложение (без запоминания места)"));
    }

    private void play(int id, JSONObject a) throws JSONException {
        if (playId >= 0) { answer(id, null, "Плеер уже открыт"); return; }
        JSONArray items = a.getJSONArray("items");
        int index = a.getInt("index");
        if (index < 0 || index >= items.length()) { answer(id, null, "Нечего воспроизводить"); return; }
        for (int i = 0; i < items.length(); i++) {
            String s = Uri.parse(items.getJSONObject(i).getString("url")).getScheme();
            if (!"http".equalsIgnoreCase(s) && !"https".equalsIgnoreCase(s)) { answer(id, null, "Неверный адрес видео"); return; }
        }
        String player = a.optString("player", "internal");
        playId = id;
        if (player.equals("internal")) {
            PlayerActivity.items = items;
            PlayerActivity.startIndex = index;
            PlayerActivity.listener = new PlayerActivity.Listener() {
                @Override public void progress(JSONObject r) { send("progress", r); }
                @Override public void closed(JSONObject r) { finishPlay(r, null); }
            };
            startActivity(new Intent(this, PlayerActivity.class));
            return;
        }
        JSONObject it = items.getJSONObject(index);
        String title = it.getString("title") + (it.optString("subtitle").isEmpty() ? "" : " — " + it.getString("subtitle"));
        extIndex = index; extStart = it.optDouble("startAt", 0);
        long ms = (long) (extStart * 1000);
        Intent i = new Intent(Intent.ACTION_VIEW).setDataAndTypeAndNormalize(Uri.parse(it.getString("url")), "video/*").putExtra("title", title);
        String pkg = null;
        for (String[] x : APPS) if (x[0].equals(player)) pkg = x[2];
        if (pkg != null) i.setPackage(pkg);
        if (player.equals("vlc")) {
            i.putExtra("position", ms).putExtra("from_start", ms <= 0);
            // only this activity reports the position back; if VLC renames it, the plain package intent still opens the film
            i.setClassName(pkg, "org.videolan.vlc.gui.video.VideoPlayerActivity");
        } else i.putExtra("position", (int) ms).putExtra("return_result", true).putExtra("secure_uri", true);
        try { startActivityForResult(i, EXTERNAL); }
        catch (ActivityNotFoundException | SecurityException e) {
            try { startActivityForResult(i.setComponent(null).setPackage(pkg), EXTERNAL); }
            catch (ActivityNotFoundException | SecurityException e2) { finishPlay(null, "Не удалось открыть плеер. Он установлен?"); }
        }
    }

    @SuppressWarnings("deprecation")
    @Override protected void onActivityResult(int req, int code, Intent d) {
        super.onActivityResult(req, code, d);
        if (req != EXTERNAL || playId < 0) return;
        double pos = number(d, "extra_position", "position"), dur = number(d, "extra_duration", "duration");
        boolean done = d != null && "playback_completion".equals(d.getStringExtra("end_by"));
        if (dur > 0 && (done || (pos <= 0 && d.hasExtra("extra_position") && code == RESULT_OK && extStart > dur * 0.8) || pos > dur * 0.97)) { done = true; pos = dur; }
        try { finishPlay(new JSONObject().put("position", pos > 0 ? pos : extStart).put("duration", dur).put("ended", done).put("index", extIndex), null); } catch (JSONException ignored) { }
    }
    private static double number(Intent d, String... keys) {
        if (d == null || d.getExtras() == null) return 0;
        for (String k : keys) { Object o = d.getExtras().get(k); if (o instanceof Number && ((Number) o).doubleValue() > 0) return ((Number) o).doubleValue() / 1000; }
        return 0;
    }
    private void finishPlay(JSONObject r, String error) {
        int id = playId; playId = -1;
        if (id >= 0) answer(id, r, error);
    }

    @Override protected void onDestroy() {
        http.shutdown();
        if (isFinishing()) PlayerActivity.listener = null;
        if (web != null) { root.removeAllViews(); web.destroy(); web = null; }
        super.onDestroy();
    }
}
