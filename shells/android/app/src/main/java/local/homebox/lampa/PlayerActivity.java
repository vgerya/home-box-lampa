package local.homebox.lampa;

import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Rational;
import android.view.GestureDetector;
import android.view.Gravity;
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
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Built-in player: Media3 with software AC3/DTS audio, playlist, resume, gestures and picture-in-picture. */
@OptIn(markerClass = UnstableApi.class)
public class PlayerActivity extends ComponentActivity {
    interface Listener { void progress(JSONObject r); void closed(JSONObject r); }
    static JSONArray items;
    static int startIndex;
    static Listener listener;

    private final Handler main = new Handler(Looper.getMainLooper());
    private JSONArray list;
    private Listener out;
    private ExoPlayer player;
    private MediaSession session;
    private PlayerView view;
    private TextView title, hint;
    private View top;
    private long[] durations;
    private int index;
    private long position;
    private boolean ended, closed, wasPlaying, warnedAudio;
    private String error;
    private int resize;
    private long lastReport;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        list = items; out = listener; index = startIndex;
        if (list == null || out == null) { finish(); return; } // the system restarted us without the app
        durations = new long[list.length()];
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        view = new PlayerView(this);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        top = topBar(); root.addView(top, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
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
        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) v -> top.setVisibility(v == View.VISIBLE && !pip() ? View.VISIBLE : View.GONE));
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

    /** Double tap: left/right third seeks 10 s and adds up, middle pauses. Vertical drag: brightness on the left, volume on the right. */
    private void gestures() {
        final AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        final int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        GestureDetector d = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            int sum; long last; int mode; float base;
            @Override public boolean onDown(MotionEvent e) { mode = 0; return true; }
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
        view.setOnTouchListener((v, e) -> { d.onTouchEvent(e); if (e.getAction() == MotionEvent.ACTION_UP) v.performClick(); return true; });
        view.setControllerHideOnTouch(false);
    }

    private Player.Listener events() {
        return new Player.Listener() {
            @Override public void onPositionDiscontinuity(Player.PositionInfo a, Player.PositionInfo b, int reason) {
                if (a.mediaItemIndex == b.mediaItemIndex) return;
                boolean done = reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION;
                report(a.mediaItemIndex, done && durations[a.mediaItemIndex] > 0 ? durations[a.mediaItemIndex] : a.positionMs, done);
                index = b.mediaItemIndex; position = 0; error = null; warnedAudio = false; showTitle();
                if (start(index) > 0 && b.positionMs < 1000) player.seekTo(index, start(index));
            }
            @Override public void onPlaybackStateChanged(int s) {
                if (s != Player.STATE_ENDED) return;
                if (live(index)) { fail("Трансляция прервалась."); return; }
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
            .setPositiveButton("Повторить", (d, w) -> { error = null; player.prepare(); player.play(); }).setNegativeButton("Закрыть", (d, w) -> { error = null; close(); }); // already shown here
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
        listener = null; items = null;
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
        view.setUseController(!on); if (on) { view.hideController(); top.setVisibility(View.GONE); }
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
        if (player != null) { if (!closed) close(); view.setPlayer(null); session.release(); player.release(); player = null; }
        super.onDestroy();
    }
}
