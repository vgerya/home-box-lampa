package local.homebox.lampa;

import java.util.Calendar;

/** Player arithmetic shared with src/platform/player/timing.ts and chapters.ts. No Android classes, so it is checked on a plain JVM: scripts/test-android-player.sh */
final class PlayerMath {
    private PlayerMath() { }

    private static String two(long n) { return (n < 10 ? "0" : "") + n; }

    /** 0:05, 12:34, 1:02:03 */
    static String clock(long ms) {
        long s = Math.max(0, ms / 1000), h = s / 3600, m = (s / 60) % 60;
        return (h > 0 ? h + ":" + two(m) : String.valueOf(m)) + ":" + two(s % 60);
    }

    static String hhmm(long at) {
        Calendar c = Calendar.getInstance(); c.setTimeInMillis(at);
        return two(c.get(Calendar.HOUR_OF_DAY)) + ":" + two(c.get(Calendar.MINUTE));
    }

    /** Real time left in ms: at 2× it is half the file time. */
    static long realLeft(long pos, long dur, float speed) {
        if (dur <= 0) return 0;
        float r = speed > 0 ? speed : 1;
        return (long) (Math.max(0, dur - Math.max(0, pos)) / r);
    }

    static String minutesText(long ms) {
        if (ms < 60000) return "меньше минуты";
        long m = (ms + 59999) / 60000, h = m / 60;
        return h > 0 ? h + " ч " + two(m % 60) + " мин" : m + " мин";
    }

    /** "Осталось 42 мин · закончится в 23:15"; empty when the length is unknown. */
    static String endLine(long pos, long dur, float speed, long now) {
        if (dur <= 0) return "";
        long left = realLeft(pos, dur, speed);
        if (left < 1000) return "Конец";
        return "Осталось " + minutesText(left) + " · закончится в " + hhmm(now + left);
    }

    /** Step of a held arrow key: grows with the time the key has been held. */
    static long seekStepMs(long heldMs, long baseMs) {
        if (heldMs < 700) return baseMs;
        if (heldMs < 1600) return Math.max(baseMs, 20000);
        if (heldMs < 3000) return Math.max(baseMs, 30000);
        if (heldMs < 5000) return Math.max(baseMs, 60000);
        if (heldMs < 8000) return Math.max(baseMs, 120000);
        return Math.max(baseMs, 300000);
    }

    static long clamp(long t, long dur) {
        if (dur <= 0) return Math.max(0, t);
        return Math.max(0, Math.min(Math.max(0, dur - 3000), t));
    }

    /** Android key codes: KEYCODE_0..9 are 7..16, NUMPAD_0..9 are 144..153. */
    static int digitOf(int keyCode) {
        if (keyCode >= 7 && keyCode <= 16) return keyCode - 7;
        if (keyCode >= 144 && keyCode <= 153) return keyCode - 144;
        return -1;
    }

    /** 0 → start, 5 → middle, 9 → 90 %. -1 when the length is unknown. */
    static long digitTarget(int d, long dur) {
        if (dur <= 0 || d < 0 || d > 9) return -1;
        return clamp(dur * d / 10, dur);
    }

    /** A stream that stops a minute (and 3 %) before the end broke rather than finished. */
    static boolean prematureEnd(long pos, long dur) {
        if (dur <= 0 || pos <= 0) return false;
        long left = dur - pos;
        return left > 60000 && left > dur * 3 / 100;
    }

    static long[] equalParts(long dur, int n) {
        if (dur <= 0 || n < 1) return new long[0];
        long[] out = new long[n];
        for (int i = 0; i < n; i++) out[i] = dur * i / n;
        return out;
    }

    static int chapterAt(long[] starts, long pos) {
        int k = -1;
        for (int i = 0; i < starts.length; i++) if (starts[i] <= pos + 250) k = i;
        return k;
    }

    /** Next part, or back to the start of this one (to the previous within its first 3 s). -1: nowhere to go. */
    static long chapterJump(long[] starts, long pos, int dir) {
        if (starts.length == 0) return -1;
        int i = chapterAt(starts, pos);
        if (dir > 0) return i + 1 < starts.length ? starts[i + 1] : -1;
        if (i < 0) return 0;
        if (pos - starts[i] > 3000) return starts[i];
        return i > 0 ? starts[i - 1] : 0;
    }
}
