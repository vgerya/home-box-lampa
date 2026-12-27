package local.homebox.lampa;

import java.util.Calendar;

/** Checks the player arithmetic on a plain JVM: scripts/test-android-player.sh */
public class PlayerMathCheck {
    static int bad = 0;
    static void eq(String name, Object got, Object want) { boolean ok = String.valueOf(got).equals(String.valueOf(want)); System.out.println((ok ? "ok   " : "FAIL ") + name + (ok ? "" : ": got " + got + ", want " + want)); if (!ok) bad++; }
    public static void main(String[] a) {
        eq("clock", PlayerMath.clock(5000), "0:05");
        eq("clock h", PlayerMath.clock(3723000), "1:02:03");
        Calendar c = Calendar.getInstance(); c.set(2026, 0, 1, 22, 33, 0); c.set(Calendar.MILLISECOND, 0);
        long now = c.getTimeInMillis();
        eq("endLine", PlayerMath.endLine(0, 42 * 60000, 1, now), "Осталось 42 мин · закончится в 23:15");
        eq("endLine 2x", PlayerMath.endLine(0, 84 * 60000, 2, now), "Осталось 42 мин · закончится в 23:15");
        eq("endLine h", PlayerMath.endLine(0, 65 * 60000, 1, now), "Осталось 1 ч 05 мин · закончится в 23:38");
        eq("endLine short", PlayerMath.endLine(0, 30000, 1, now), "Осталось меньше минуты · закончится в 22:33");
        eq("endLine unknown", PlayerMath.endLine(0, 0, 1, now), "");
        eq("step tap", PlayerMath.seekStepMs(0, 10000), 10000);
        eq("step held", PlayerMath.seekStepMs(2000, 10000), 30000);
        eq("step long", PlayerMath.seekStepMs(9000, 10000), 300000);
        eq("digit 5", PlayerMath.digitOf(12), 5);
        eq("numpad 9", PlayerMath.digitOf(153), 9);
        eq("not digit", PlayerMath.digitOf(21), -1);
        eq("digit target", PlayerMath.digitTarget(5, 6000000), 3000000);
        eq("digit 0", PlayerMath.digitTarget(0, 6000000), 0);
        eq("premature", PlayerMath.prematureEnd(1000000, 6000000), true);
        eq("real end", PlayerMath.prematureEnd(5990000, 6000000), false);
        long[] p = PlayerMath.equalParts(1000000, 10);
        eq("parts", p.length + "," + p[1] + "," + p[9], "10,100000,900000");
        eq("next part", PlayerMath.chapterJump(p, 150000, 1), 200000);
        eq("back to part start", PlayerMath.chapterJump(p, 150000, -1), 100000);
        eq("back to previous", PlayerMath.chapterJump(p, 101000, -1), 0);
        eq("last part", PlayerMath.chapterJump(p, 950000, 1), -1);
        if (bad > 0) { System.out.println(bad + " failed"); System.exit(1); }
    }
}
