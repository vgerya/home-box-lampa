package local.homebox.lampa;

import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Rational;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.OptIn;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.MediaSession;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Built-in player: Media3 with software AC3/DTS audio, playlist, resume, gestures and picture-in-picture.
 * On top of PlayerView's own controls: time left and end time, parts (TorrServer chapters or ten equal parts),
 * digit keys 0-9 for 0-90 %, and arrow keys that speed up while held, with a preview before the jump.
 * For TorrServer streams the page also sends loading statistics: a line (speed, seeds, loaded) and the loaded parts of the file.
 */
@OptIn(markerClass = UnstableApi.class)
public class PlayerActivity extends ComponentActivity {
    interface Listener { void progress(JSONObject r); void closed(JSONObject r); }
    static JSONArray items;
    static int startIndex;
    static Listener listener;
    private static PlayerActivity current;

    private final Handler main = new Handler(Looper.getMainLooper());
    private JSONArray list;
    private Listener out;
    private ExoPlayer player;
    private MediaSession session;
    private PlayerView view;
    private TextView title, info, hint;
    private View top, partsRow;
    private long[] durations;
    private int index;
    private long position;
    private boolean ended, closed, wasPlaying, warnedAudio;
    private String error;
    private int resize;
    private long lastReport;
    // parts of the current item: chapters sent by the page, else ten equal parts
    private JSONArray[] chapterData;
    private long[] parts = new long[0];
    private String[] partNames = new String[0];
    private boolean realParts;
    private long partsFor = -1; // the duration the parts were built for
    private long seekTarget = -1, seekBase;
    // loading statistics from the page (TorrServer): shown with the controls
    private volatile boolean controlsShown;
    private View statsBox;
    private TextView statsText;
    private LoadedBar loadedBar;
    private int statsFor = -1;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        list = items; out = listener; index = startIndex;
        if (list == null || out == null) { finish(); return; } // the system restarted us without the app
        durations = new long[list.length()];
        chapterData = new JSONArray[list.length()];
        current = this;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        view = new PlayerView(this);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        top = topBar(); root.addView(top, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
        // just above PlayerView's own time bar
        partsRow = partsRow(); FrameLayout.LayoutParams pr = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM); pr.bottomMargin = dp(100); root.addView(partsRow, pr);
        statsBox = statsBox(); FrameLayout.LayoutParams sp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM); sp.bottomMargin = dp(150); root.addView(statsBox, sp);
        hint = new TextView(this); hint.setTextColor(Color.WHITE); hint.setTextSize(20); hint.setGravity(Gravity.CENTER); hint.setVisibility(View.GONE);
        GradientDrawable g = new GradientDrawable(); g.setColor(0xCC161618); g.setCornerRadius(dp(14)); hint.setBackground(g); hint.setPadding(dp(18), dp(10), dp(18), dp(10));
        FrameLayout.LayoutParams hp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL); hp.topMargin = dp(72); root.addView(hint, hp);
        setContentView(root);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat bars = new WindowInsetsControllerCompat(getWindow(), root);
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) { @Override public void handleOnBackPressed() { close(); } });

        // Seeds may need a while to deliver a piece, so reads wait a minute instead of 8 seconds.
        DefaultHttpDataSource.Factory net = new DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true).setConnectTimeoutMs(15000).setReadTimeoutMs(60000).setUserAgent("HomeBoxLampa/1.0");
        player = new ExoPlayer.Builder(this, new DefaultRenderersFactory(this).setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON).setEnableDecoderFallback(true))
            .setMediaSourceFactory(new DefaultMediaSourceFactory(net))
            .setLoadControl(new DefaultLoadControl.Builder().setBufferDurationsMs(30000, 120000, 1500, 4000).build())
            .setSeekBackIncrementMs(10000).setSeekForwardIncrementMs(10000).setHandleAudioBecomingNoisy(true).setWakeMode(C.WAKE_MODE_NETWORK)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true).build();
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setPreferredAudioLanguage("ru").setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false).build());
        view.setPlayer(player);
        view.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        view.setShowSubtitleButton(true);
        view.setControllerShowTimeoutMs(3500);
        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) v -> {
            int shown = v == View.VISIBLE && !pip() ? View.VISIBLE : View.GONE;
            top.setVisibility(shown); partsRow.setVisibility(shown); if (shown == View.VISIBLE) updateInfo();
            controlsShown = shown == View.VISIBLE; showStats();
        });
        session = new MediaSession.Builder(this, player).build();
        gestures();
        List<MediaItem> m = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            MediaItem.Builder mb = new MediaItem.Builder().setUri(Uri.parse(o.optString("url"))).setMediaMetadata(new MediaMetadata.Builder().setTitle(o.optString("title")).setArtist(o.optString("subtitle")).build());
            if (o.optBoolean("live") && o.optString("url").toLowerCase(java.util.Locale.ROOT).contains(".m3u")) mb.setMimeType(MimeTypes.APPLICATION_M3U8);
            m.add(mb.build());
        }
        player.addListener(events());
        player.setMediaItems(m, index, start(index) > 0 ? start(index) : C.TIME_UNSET);
        player.setPlayWhenReady(true);
        player.prepare();
        showTitle();
        main.post(tick);
    }

    private long start(int i) { JSONObject o = list.optJSONObject(i); return o == null || o.optBoolean("live") ? 0 : (long) (o.optDouble("startAt", 0) * 1000); }
    private boolean live(int i) { JSONObject o = list.optJSONObject(i); return o != null && o.optBoolean("live"); }
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private View topBar() {
        LinearLayout l = new LinearLayout(this); l.setGravity(Gravity.CENTER_VERTICAL); l.setPadding(dp(20), dp(12), dp(20), dp(28));
        l.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] {0xCC080809, 0x00080809}));
        l.addView(button("‹", "Назад", v -> close()));
        title = new TextView(this); title.setTextColor(Color.WHITE); title.setTextSize(17); title.setMaxLines(2); title.setEllipsize(android.text.TextUtils.TruncateAt.END); title.setPadding(dp(14), 0, dp(14), 0);
        l.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        l.addView(button("Формат", "Формат кадра", v -> {
            resize = (resize + 1) % 3;
            view.setResizeMode(new int[] {AspectRatioFrameLayout.RESIZE_MODE_FIT, AspectRatioFrameLayout.RESIZE_MODE_ZOOM, AspectRatioFrameLayout.RESIZE_MODE_FILL}[resize]);
            flash(new String[] {"Вписать целиком", "Увеличить без полос", "Растянуть"}[resize]);
        }));
        if (Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) l.addView(button("Окно", "Картинка в картинке", v -> enterPip()));
        return l;
    }
    /** « Часть · "Глава 3 · Осталось 42 мин · закончится в 23:15" · Часть »; a tap on the text lists all parts. */
    private View partsRow() {
        LinearLayout l = new LinearLayout(this); l.setGravity(Gravity.CENTER_VERTICAL); l.setPadding(dp(8), 0, dp(8), 0);
        l.addView(button("« Часть", "Предыдущая часть", v -> part(-1)));
        info = new TextView(this); info.setTextColor(0xE6FFFFFF); info.setTextSize(14); info.setGravity(Gravity.CENTER); info.setMaxLines(2); info.setEllipsize(android.text.TextUtils.TruncateAt.END);
        info.setMinHeight(dp(48)); info.setContentDescription("Список частей"); info.setOnClickListener(v -> partsList());
        l.addView(info, new LinearLayout.LayoutParams(0, -2, 1));
        l.addView(button("Часть »", "Следующая часть", v -> part(1)));
        l.setVisibility(View.GONE);
        return l;
    }
    /** "↓ 4,2 МБ/с · сиды 37 · …" and a thin strip with the loaded parts of the file and the playing position. */
    private View statsBox() {
        LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); l.setPadding(dp(20), 0, dp(20), 0);
        statsText = new TextView(this); statsText.setTextColor(0xCCFFFFFF); statsText.setTextSize(12); statsText.setGravity(Gravity.CENTER); statsText.setMaxLines(2); statsText.setEllipsize(android.text.TextUtils.TruncateAt.END);
        statsText.setShadowLayer(dp(3), 0, 0, 0xCC000000);
        l.addView(statsText, new LinearLayout.LayoutParams(-1, -2));
        loadedBar = new LoadedBar(this);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(-1, dp(4)); bp.topMargin = dp(4); l.addView(loadedBar, bp);
        l.setVisibility(View.GONE);
        return l;
    }
    /** Loaded parts as fractions of the file, drawn like a buffered bar. */
    static final class LoadedBar extends View {
        private final Paint track = new Paint(Paint.ANTI_ALIAS_FLAG), seg = new Paint(Paint.ANTI_ALIAS_FLAG), head = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF r = new RectF();
        private float[] segs = new float[0];
        private float at = -1;
        LoadedBar(Context c) { super(c); track.setColor(0x33FFFFFF); seg.setColor(0xCCFFB648); head.setColor(Color.WHITE); }
        void set(float[] s, float pos) { segs = s; at = pos; invalidate(); }
        void at(float pos) { if (Math.abs(pos - at) > 0.0005f) { at = pos; invalidate(); } }
        @Override protected void onDraw(Canvas c) {
            float w = getWidth(), h = getHeight(), rad = h / 2f;
            r.set(0, 0, w, h); c.drawRoundRect(r, rad, rad, track);
            for (int i = 0; i + 1 < segs.length; i += 2) {
                float a = Math.max(0, Math.min(1, segs[i])) * w, b = Math.max(0, Math.min(1, segs[i + 1])) * w;
                if (b - a < 2) b = a + 2;
                r.set(a, 0, b, h); c.drawRect(r, seg);
            }
            if (at >= 0) { float x = Math.min(1, at) * w; r.set(x - 1.5f, 0, x + 1.5f, h); c.drawRect(r, head); }
        }
    }
    /**
     * The page asks every 2 s whether the controls are on screen and for which item, and reads TorrServer only then.
     * With "line" it also delivers the statistics of that item.
     */
    static JSONObject stats(JSONObject a) {
        PlayerActivity p = current;
        JSONObject o = new JSONObject();
        try { o.put("shown", p != null && p.controlsShown && !p.closed).put("index", p == null ? -1 : p.index); } catch (JSONException ignored) { }
        if (p != null && a.has("line")) {
            final int i = a.optInt("index", -1); final String line = a.optString("line");
            JSONArray l = a.optJSONArray("segs"); final float[] segs = new float[l == null ? 0 : l.length() - l.length() % 2];
            for (int k = 0; k < segs.length; k++) segs[k] = (float) l.optDouble(k, 0);
            p.main.post(() -> p.setStats(i, line, segs));
        }
        return o;
    }
    private void setStats(int i, String line, float[] segs) {
        if (closed || i != index) return;
        statsFor = line.isEmpty() ? -1 : i;
        statsText.setText(line);
        loadedBar.set(segs, playedFraction());
        loadedBar.setVisibility(segs.length > 0 ? View.VISIBLE : View.GONE);
        showStats();
    }
    private float playedFraction() { long d = length(); return player == null || d <= 0 ? -1 : player.getCurrentPosition() / (float) d; }
    private void showStats() {
        if (statsBox == null) return;
        boolean on = controlsShown && !pip() && statsFor == index && !live(index);
        statsBox.setVisibility(on ? View.VISIBLE : View.GONE);
    }
    private TextView button(String text, String label, View.OnClickListener f) {
        TextView t = new TextView(this); t.setText(text); t.setContentDescription(label); t.setTextColor(Color.WHITE); t.setTextSize(text.length() == 1 ? 30 : 15); t.setGravity(Gravity.CENTER);
        t.setMinWidth(dp(48)); t.setMinHeight(dp(48)); t.setPadding(dp(12), 0, dp(12), 0); t.setOnClickListener(f); return t;
    }
    private void showTitle() {
        JSONObject o = list.optJSONObject(index);
        if (o != null) title.setText(o.optString("subtitle").isEmpty() ? o.optString("title") : o.optString("title") + "\n" + o.optString("subtitle"));
    }
    private final Runnable hide = () -> hint.setVisibility(View.GONE);
    private void flash(String s) { hint.setText(s); hint.setVisibility(View.VISIBLE); main.removeCallbacks(hide); main.postDelayed(hide, 900); }

    // ---- time left, parts and previewed seeking ----

    /** The page sends real chapters (from TorrServer's ffprobe) for an item once it has them. */
    static void chapters(int i, JSONArray l) { PlayerActivity p = current; if (p != null) p.main.post(() -> p.setChapters(i, l)); }
    private void setChapters(int i, JSONArray l) {
        if (closed || chapterData == null || i < 0 || i >= chapterData.length) return;
        chapterData[i] = l;
        if (i == index) partsFor = -1;
    }
    private long length() { long d = player == null ? 0 : player.getDuration(); return d > 0 ? d : 0; }
    private void refreshParts() {
        long d = length();
        if (d <= 0 || live(index) || d == partsFor) return;
        partsFor = d;
        JSONArray l = chapterData[index];
        if (l != null && l.length() >= 2) {
            parts = new long[l.length()]; partNames = new String[l.length()];
            for (int k = 0; k < l.length(); k++) { JSONObject o = l.optJSONObject(k); parts[k] = o == null ? 0 : (long) (o.optDouble("start", 0) * 1000); partNames[k] = o == null ? "" : o.optString("title"); }
            realParts = true;
        } else {
            parts = PlayerMath.equalParts(d, 10); partNames = new String[parts.length];
            for (int k = 0; k < parts.length; k++) partNames[k] = "Часть " + (k + 1) + " из " + parts.length;
            realParts = false;
        }
        // Marks on the time bar only for real chapters: equal parts would look like ad breaks.
        long[] marks = realParts ? Arrays.copyOfRange(parts, 1, parts.length) : new long[0];
        view.setExtraAdGroupMarkers(marks, new boolean[marks.length]);
    }
    private String partName(long t) { int i = PlayerMath.chapterAt(parts, t); return i >= 0 && i < partNames.length ? partNames[i] : ""; }
    private float speed() { return player == null ? 1 : player.getPlaybackParameters().speed; }
    /** "Глава 3 · Осталось 42 мин · закончится в 23:15" above the time bar. */
    private void updateInfo() {
        if (player == null || info == null) return;
        if (live(index)) { info.setText("Прямой эфир"); return; }
        long p = player.getCurrentPosition();
        String e = PlayerMath.endLine(p, length(), speed(), System.currentTimeMillis()), n = realParts ? partName(p) : "";
        info.setText(n.isEmpty() ? e : e.isEmpty() ? n : n + " · " + e);
    }
    private boolean seekable() { return player != null && !live(index) && player.isCurrentMediaItemSeekable() && length() > 0; }
    /** Shows where a jump lands and makes it only when the input stops, so held keys and repeated presses add up. */
    private void preview(long t, long delay) {
        refreshParts();
        if (seekTarget < 0) seekBase = player.getCurrentPosition();
        long d = length();
        seekTarget = PlayerMath.clamp(t, d);
        long delta = seekTarget - seekBase;
        String n = partName(seekTarget), e = PlayerMath.endLine(seekTarget, d, speed(), System.currentTimeMillis());
        hint.setText(PlayerMath.clock(seekTarget) + "   " + (delta >= 0 ? "+" : "−") + PlayerMath.clock(Math.abs(delta)) + (n.isEmpty() ? "" : "\n" + n) + (e.isEmpty() ? "" : "\n" + e));
        hint.setVisibility(View.VISIBLE);
        main.removeCallbacks(hide); main.removeCallbacks(commit); main.postDelayed(commit, delay);
    }
    private final Runnable commit = () -> {
        if (seekTarget >= 0 && player != null && !closed) { long t = seekTarget; seekTarget = -1; position = t; player.seekTo(t); }
        seekTarget = -1; main.removeCallbacks(hide); main.postDelayed(hide, 700);
    };
    private void partsList() {
        if (!seekable()) return;
        refreshParts();
        if (parts.length == 0) return;
        String[] rows = new String[parts.length];
        for (int k = 0; k < parts.length; k++) rows[k] = PlayerMath.clock(parts[k]) + "   " + partNames[k];
        int now = PlayerMath.chapterAt(parts, player.getCurrentPosition());
        new AlertDialog.Builder(this).setTitle(realParts ? "Главы" : "Части")
            .setSingleChoiceItems(rows, now, (d, w) -> { d.dismiss(); if (player != null && w >= 0 && w < parts.length) { main.removeCallbacks(commit); seekTarget = -1; position = parts[w]; player.seekTo(parts[w]); flash(partNames[w]); } })
            .setNegativeButton("Закрыть", null).show();
    }
    // Long press on the left or right third: seeks while the finger stays down, faster and faster; the jump happens on release.
    private int holdDir;
    private long holdStart;
    private final Runnable holdTick = new Runnable() {
        @Override public void run() {
            if (holdDir == 0 || player == null || closed) return;
            long step = PlayerMath.seekStepMs(SystemClock.uptimeMillis() - holdStart, 10000);
            preview((seekTarget >= 0 ? seekTarget : player.getCurrentPosition()) + holdDir * step, 60000);
            main.postDelayed(this, 250);
        }
    };
    private void holdSeek(int dir) { if (!seekable()) return; holdDir = dir; holdStart = SystemClock.uptimeMillis(); main.removeCallbacks(holdTick); main.post(holdTick); }
    private void holdEnd() { if (holdDir == 0) return; holdDir = 0; main.removeCallbacks(holdTick); main.removeCallbacks(commit); commit.run(); }
    private void part(int dir) {
        if (!seekable()) return;
        refreshParts();
        long t = PlayerMath.chapterJump(parts, seekTarget >= 0 ? seekTarget : player.getCurrentPosition(), dir);
        if (t < 0) { flash("Это последняя часть"); return; }
        preview(t, 700);
    }
    /** Remote and keyboard: 0-9 jump to 0-90 %; left/right with hidden controls seek 10 s and faster while held. */
    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        if (player != null && !closed && !pip()) {
            int k = e.getKeyCode(), dg = PlayerMath.digitOf(k);
            boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
            if (dg >= 0 && seekable()) {
                if (down && e.getRepeatCount() == 0) { long t = PlayerMath.digitTarget(dg, length()); if (t >= 0) preview(t, 700); }
                return true;
            }
            if ((k == KeyEvent.KEYCODE_DPAD_LEFT || k == KeyEvent.KEYCODE_DPAD_RIGHT) && seekable() && !view.isControllerFullyVisible()) {
                if (down) {
                    int dir = k == KeyEvent.KEYCODE_DPAD_RIGHT ? 1 : -1;
                    long step = PlayerMath.seekStepMs(e.getEventTime() - e.getDownTime(), 10000);
                    preview((seekTarget >= 0 ? seekTarget : player.getCurrentPosition()) + dir * step, 650);
                }
                return true;
            }
            if ((k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER) && seekTarget >= 0) {
                if (down) { main.removeCallbacks(commit); commit.run(); }
                return true;
            }
            if ((k == KeyEvent.KEYCODE_BACK || k == KeyEvent.KEYCODE_ESCAPE) && seekTarget >= 0) {
                if (down) { main.removeCallbacks(commit); seekTarget = -1; hint.setVisibility(View.GONE); }
                return true;
            }
        }
        return super.dispatchKeyEvent(e);
    }

    /** Double tap: left/right third seeks 10 s and adds up, middle pauses. Vertical drag: brightness on the left, volume on the right. */
    private void gestures() {
        final AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        final int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        GestureDetector d = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            int sum; long last; int mode; float base;
            @Override public boolean onDown(MotionEvent e) { mode = 0; return true; }
            @Override public void onLongPress(MotionEvent e) {
                float x = e.getX() / view.getWidth();
                if (x < 0.35f) holdSeek(-1); else if (x > 0.65f) holdSeek(1);
            }
            @Override public boolean onSingleTapConfirmed(MotionEvent e) { if (view.isControllerFullyVisible()) view.hideController(); else view.showController(); return true; }
            @Override public boolean onDoubleTap(MotionEvent e) {
                float x = e.getX() / view.getWidth();
                if (x > 0.35f && x < 0.65f) { player.setPlayWhenReady(!player.getPlayWhenReady()); return true; }
                if (!player.isCurrentMediaItemSeekable()) return true;
                int by = x < 0.5f ? -10 : 10; long now = System.currentTimeMillis();
                sum = now - last < 1200 && Integer.signum(sum) == Integer.signum(by) ? sum + by : by; last = now;
                if (by > 0) player.seekForward(); else player.seekBack();
                flash((sum > 0 ? "+" : "−") + Math.abs(sum) + " с");
                return true;
            }
            @Override public boolean onScroll(MotionEvent a, MotionEvent e, float dx, float dy) {
                if (a == null || a.getY() < view.getHeight() * 0.12f) return false; // leave the edge to the system bars
                float moved = (a.getY() - e.getY()) / view.getHeight();
                if (mode == 0) {
                    if (Math.abs(e.getY() - a.getY()) < dp(24) || Math.abs(dx) > Math.abs(dy)) return false;
                    mode = a.getX() < view.getWidth() / 2f ? 1 : 2;
                    float cur = getWindow().getAttributes().screenBrightness;
                    base = mode == 1 ? (cur < 0 ? 0.5f : cur) : am.getStreamVolume(AudioManager.STREAM_MUSIC) / (float) max;
                }
                float v = Math.max(mode == 1 ? 0.01f : 0, Math.min(1, base + moved * 1.2f));
                if (mode == 1) { WindowManager.LayoutParams p = getWindow().getAttributes(); p.screenBrightness = v; getWindow().setAttributes(p); flash("Яркость " + Math.round(v * 100) + " %"); }
                else { am.setStreamVolume(AudioManager.STREAM_MUSIC, Math.round(v * max), 0); flash("Громкость " + Math.round(v * 100) + " %"); }
                return true;
            }
        });
        view.setOnTouchListener((v, e) -> {
            d.onTouchEvent(e);
            int act = e.getActionMasked();
            if (act == MotionEvent.ACTION_UP || act == MotionEvent.ACTION_CANCEL) holdEnd();
            if (act == MotionEvent.ACTION_UP) v.performClick();
            return true;
        });
        view.setControllerHideOnTouch(false);
    }

    private Player.Listener events() {
        return new Player.Listener() {
            @Override public void onPositionDiscontinuity(Player.PositionInfo a, Player.PositionInfo b, int reason) {
                if (a.mediaItemIndex == b.mediaItemIndex) return;
                // a broken stream can also "end" early: then the place is kept instead of marking the episode watched
                boolean done = reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION && !PlayerMath.prematureEnd(a.positionMs, durations[a.mediaItemIndex]);
                report(a.mediaItemIndex, done && durations[a.mediaItemIndex] > 0 ? durations[a.mediaItemIndex] : a.positionMs, done);
                index = b.mediaItemIndex; position = 0; error = null; warnedAudio = false; partsFor = -1; seekTarget = -1; main.removeCallbacks(commit); showTitle();
                statsFor = -1; showStats();
                if (start(index) > 0 && b.positionMs < 1000) player.seekTo(index, start(index));
            }
            @Override public void onPlaybackStateChanged(int s) {
                if (s != Player.STATE_ENDED) return;
                if (live(index)) { fail("Трансляция прервалась."); return; }
                snap();
                if (PlayerMath.prematureEnd(position, durations[index])) { fail("Видео оборвалось на " + PlayerMath.clock(position) + " из " + PlayerMath.clock(durations[index]) + ". Место сохранено: «Повторить» продолжит с него."); return; }
                ended = true; if (durations[index] > 0) position = durations[index]; close();
            }
            @Override public void onVideoSizeChanged(VideoSize s) { pipParams(); }
            @Override public void onIsPlayingChanged(boolean p) { if (p) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else { getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); snap(); report(index, position, false); } pipParams(); }
            @Override public void onTracksChanged(Tracks t) {
                if (!warnedAudio && t.containsType(C.TRACK_TYPE_VIDEO) && !t.isTypeSupported(C.TRACK_TYPE_VIDEO, true)) { warnedAudio = true; fail("Телефон не поддерживает этот видеоформат. Попробуйте VLC или другую раздачу."); }
                else if (!warnedAudio && t.containsType(C.TRACK_TYPE_AUDIO) && !t.isTypeSupported(C.TRACK_TYPE_AUDIO, true)) { warnedAudio = true; flash("Звук этого файла не поддерживается, попробуйте VLC"); }
            }
            @Override public void onPlayerError(PlaybackException e) {
                if (e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) { player.seekToDefaultPosition(); player.prepare(); return; }
                String m;
                switch (e.errorCode) {
                    case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED: case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT: m = "Нет связи с источником. Проверьте Wi-Fi и TorrServer; у раздачи может не быть сидов."; break;
                    case PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS: case PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND: m = "Источник отказал. Возможно, раздача удалена из TorrServer или канал отключён."; break;
                    case PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED: case PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED: case PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED: m = "Файл повреждён или имеет неизвестный формат. Попробуйте VLC."; break;
                    default: m = e.errorCode >= 4000 && e.errorCode < 5000 ? "Телефон не справился с этим видео. Попробуйте VLC или раздачу попроще." : "Не удалось воспроизвести видео.";
                }
                fail(m);
            }
        };
    }
    private void fail(String text) {
        if (isFinishing() || closed) return;
        error = text; snap(); player.pause();
        AlertDialog.Builder b = new AlertDialog.Builder(this).setTitle("Не получилось воспроизвести").setMessage(text).setCancelable(false)
            .setPositiveButton("Повторить", (d, w) -> { error = null; long at = position; player.prepare(); if (at > 0) player.seekTo(index, at); player.play(); })
            .setNegativeButton("Закрыть", (d, w) -> { error = null; close(); }); // already shown here; Retry goes back to the saved place, not wherever the error left the player
        if (player.hasNextMediaItem()) b.setNeutralButton("Следующая", (d, w) -> { error = null; player.seekToNextMediaItem(); player.prepare(); player.play(); });
        b.show();
    }

    private void snap() {
        if (player == null || ended || player.getCurrentMediaItemIndex() != index) return;
        long p = player.getCurrentPosition(), d = player.getDuration();
        if (p > 0) position = p;
        if (d > 0) durations[index] = d;
    }
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            snap();
            if (player.isPlaying() && System.currentTimeMillis() - lastReport > 10000) report(index, position, false);
            refreshParts();
            if (partsRow.getVisibility() == View.VISIBLE) updateInfo();
            if (statsBox.getVisibility() == View.VISIBLE) loadedBar.at(playedFraction());
            main.postDelayed(this, 1000);
        }
    };
    private JSONObject result(int i, long pos, boolean done) {
        try {
            JSONObject o = new JSONObject().put("position", (pos > 0 || i != startIndex ? pos : start(i)) / 1000.0).put("duration", durations[i] / 1000.0).put("ended", done).put("index", i);
            if (error != null) o.put("error", error);
            return o;
        } catch (JSONException e) { return new JSONObject(); }
    }
    private void report(int i, long pos, boolean done) { if (!live(i) && durations[i] > 0 && !closed) { lastReport = System.currentTimeMillis(); out.progress(result(i, pos, done)); } }
    private void close() {
        if (closed) return;
        snap(); report(index, position, ended); closed = true;
        out.closed(result(index, position, ended));
        listener = null; items = null; if (current == this) current = null;
        finish();
    }

    // ---- lifecycle and picture-in-picture ----

    private boolean pip() { return Build.VERSION.SDK_INT >= 26 && isInPictureInPictureMode(); }
    private PictureInPictureParams.Builder params() {
        PictureInPictureParams.Builder p = new PictureInPictureParams.Builder();
        VideoSize s = player.getVideoSize();
        if (s.width > 0 && s.height > 0) { float r = s.width / (float) s.height; p.setAspectRatio(r > 2.35f ? new Rational(235, 100) : r < 0.45f ? new Rational(45, 100) : new Rational(s.width, s.height)); }
        if (Build.VERSION.SDK_INT >= 31) p.setAutoEnterEnabled(player.isPlaying());
        return p;
    }
    private void pipParams() { if (Build.VERSION.SDK_INT >= 26 && player != null) try { setPictureInPictureParams(params().build()); } catch (IllegalStateException | IllegalArgumentException ignored) { } }
    private void enterPip() { if (Build.VERSION.SDK_INT >= 26) try { enterPictureInPictureMode(params().build()); } catch (IllegalStateException | IllegalArgumentException e) { flash("Телефон запретил окно поверх приложений"); } }
    @Override protected void onUserLeaveHint() { super.onUserLeaveHint(); if (Build.VERSION.SDK_INT >= 26 && Build.VERSION.SDK_INT < 31 && player != null && player.isPlaying()) enterPip(); }
    @Override public void onPictureInPictureModeChanged(boolean on, Configuration c) {
        super.onPictureInPictureModeChanged(on, c);
        view.setUseController(!on); if (on) { view.hideController(); top.setVisibility(View.GONE); partsRow.setVisibility(View.GONE); holdEnd(); }
        showStats();
    }
    @Override protected void onStart() { super.onStart(); if (player != null && wasPlaying) { wasPlaying = false; player.play(); } }
    @Override protected void onStop() {
        super.onStop();
        if (player == null) return;
        wasPlaying = player.getPlayWhenReady() && !closed; player.pause(); snap(); report(index, position, false);
        if (pip() && !isFinishing()) close(); // the floating window was dismissed
    }
    @Override protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (current == this) current = null;
        if (player != null) { if (!closed) close(); view.setPlayer(null); session.release(); player.release(); player = null; }
        super.onDestroy();
    }
}
