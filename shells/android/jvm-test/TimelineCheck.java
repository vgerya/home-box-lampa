package local.homebox.lampa;

import java.util.Arrays;

public class TimelineCheck {
    static int bad = 0;
    static void eq(String n, Object got, Object want) { boolean ok = String.valueOf(got).equals(String.valueOf(want)); System.out.println((ok ? "ok   " : "FAIL ") + n + (ok ? "" : ": got " + got + ", want " + want)); if (!ok) bad++; }
    public static void main(String[] a) {
        Timeline r = Timeline.of(Arrays.asList(new Timeline.Part(600000, "Б"), new Timeline.Part(0, " А "), new Timeline.Part(600400, "x"), new Timeline.Part(9000000, "x"), new Timeline.Part(900000, "")), 3600000);
        eq("real chapters", r.real + " " + r.list.size() + " " + r.title(0) + " " + r.title(700000) + " " + r.title(900000), "true 3 А Б Глава 3");
        Timeline t = Timeline.of(null, 1000000);
        eq("ten parts", t.real + " " + t.list.size() + " " + t.title(250000), "false 10 Часть 3 из 10");
        eq("steps", t.step(250000, 1) + " " + t.step(950000, 1) + " " + t.step(250000, -1) + " " + t.step(202000, -1) + " " + t.step(1, -1), "3 -1 2 1 0");
        eq("unknown length", Timeline.of(null, 0).step(5, 1), -1);
        eq("hold", Timeline.holdStep(500, 100, 7200000) + " " + Timeline.holdStep(5000, 100, 7200000) + " " + Timeline.holdStep(9000, 100, 300000), "6000 48000 2500");
        eq("left", Timeline.left(59000) + "|" + Timeline.left(2520000) + "|" + Timeline.left(3600000) + "|" + Timeline.left(7500000), "меньше минуты|42 мин|1 ч|2 ч 5 мин");
        eq("speed", Timeline.remaining(1000000, 3520000, 2), 1260000);
        eq("clock", Timeline.clock(3661000) + " " + Timeline.clock(59000), "1:01:01 0:59");
        System.exit(bad == 0 ? 0 : 1);
    }
}
