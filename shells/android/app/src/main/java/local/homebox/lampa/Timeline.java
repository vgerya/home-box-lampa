package local.homebox.lampa;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Same rules as src/platform/player/timeline.ts, in milliseconds. No Android classes, so it is tested on a plain JVM. */
final class Timeline {
    static final class Part { final long start; final String title; Part(long start, String title) { this.start = start; this.title = title; } }
    final boolean real; final List<Part> list;
    private Timeline(boolean real, List<Part> list) { this.real = real; this.list = list; }

    /** Real chapters when at least two are usable, otherwise ten equal parts. */
    static Timeline of(List<Part> chapters, long duration) {
        List<Part> out = new ArrayList<>();
        if (duration <= 0) return new Timeline(false, out);
        List<Part> in = new ArrayList<>();
        if (chapters != null) for (Part p : chapters) if (p.start >= 0 && p.start < duration - 1000) in.add(p);
        Collections.sort(in, (a, b) -> Long.compare(a.start, b.start));
        for (Part p : in) if (out.isEmpty() || p.start - out.get(out.size() - 1).start >= 1000) out.add(new Part(p.start, p.title == null || p.title.trim().isEmpty() ? "Глава " + (out.size() + 1) : p.title.trim()));
        if (out.size() > 1) return new Timeline(true, out);
        out.clear();
        for (int i = 0; i < 10; i++) out.add(new Part(duration * i / 10, "Часть " + (i + 1) + " из 10"));
        return new Timeline(false, out);
    }
    int at(long pos) { int n = 0; for (int i = 0; i < list.size(); i++) if (list.get(i).start <= pos + 50) n = i; return n; }
    String title(long pos) { return list.isEmpty() ? "" : list.get(at(pos)).title; }
    /** Index to jump to, or -1. Back first returns to the start of the current part. */
    int step(long pos, int dir) {
        if (list.isEmpty()) return -1;
        int i = at(pos);
        if (dir > 0) return i + 1 < list.size() ? i + 1 : -1;
        return pos - list.get(i).start > 3000 ? i : Math.max(0, i - 1);
    }
    /** Milliseconds to move for one tick of a long press; the speed grows with time. */
    static long holdStep(long held, long since, long duration) {
        double rate = held < 1000 ? 60 : held < 2500 ? 120 : held < 4500 ? 240 : 480;
        return Math.round(Math.min(rate, Math.max(20, duration / 12000.0)) * Math.max(30, Math.min(300, since)));
    }
    static String left(long ms) {
        if (ms < 60000) return "меньше минуты";
        long m = (long) Math.ceil(ms / 60000.0 - 0.01);
        return m < 60 ? m + " мин" : m / 60 + " ч" + (m % 60 > 0 ? " " + m % 60 + " мин" : "");
    }
    static long remaining(long pos, long duration, float speed) { return (long) (Math.max(0, duration - pos) / (speed > 0 ? speed : 1)); }
    static String clock(long ms) {
        long s = Math.max(0, ms / 1000), h = s / 3600, m = s / 60 % 60; String x = (s % 60 < 10 ? "0" : "") + s % 60;
        return h > 0 ? h + ":" + (m < 10 ? "0" : "") + m + ":" + x : m + ":" + x;
    }
}
