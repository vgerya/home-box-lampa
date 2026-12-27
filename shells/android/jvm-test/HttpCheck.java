package local.homebox.lampa;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Runs the bridge's Http class against a real local server: scripts/test-android-http.sh */
public class HttpCheck {
    static int bad = 0;
    static void eq(String name, Object got, Object want) { boolean ok = String.valueOf(got).equals(String.valueOf(want)); System.out.println((ok ? "ok   " : "FAIL ") + name + (ok ? "" : ": got " + got + ", want " + want)); if (!ok) bad++; }
    static Object[] ask(Http h, int id, JSONObject q, long cancelMs) throws Exception {
        ArrayBlockingQueue<Object[]> r = new ArrayBlockingQueue<>(1);
        h.start(id, q, (a, e) -> r.add(new Object[] {a, e}));
        if (cancelMs > 0) { Thread.sleep(cancelMs); h.cancel(id); }
        return r.poll(cancelMs > 0 ? 1500 : 6000, TimeUnit.MILLISECONDS);
    }
    public static void main(String[] a) throws Exception {
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0), t = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        s.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        String base = "http://127.0.0.1:" + s.getAddress().getPort(), other = "http://127.0.0.1:" + t.getAddress().getPort();
        com.sun.net.httpserver.HttpHandler echo = x -> {
            String b = new String(x.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            com.sun.net.httpserver.Headers q = x.getRequestHeaders();
            byte[] o = (x.getRequestMethod() + "|" + x.getRequestURI().getRawQuery() + "|" + q.getFirst("Authorization") + "|" + q.getFirst("Content-type") + "|" + q.getFirst("If-match") + "|" + q.getFirst("Cookie") + "|" + q.getFirst("Origin") + "|" + b).getBytes(StandardCharsets.UTF_8);
            x.getResponseHeaders().add("Set-Cookie", "SID=1; path=/"); x.getResponseHeaders().add("Set-Cookie", "B=2");
            x.sendResponseHeaders(200, o.length); x.getResponseBody().write(o); x.close();
        };
        s.createContext("/", echo); t.createContext("/", echo);
        s.createContext("/away", x -> { x.getResponseHeaders().add("Location", other + "/x"); x.sendResponseHeaders(302, -1); x.close(); });
        s.createContext("/magnet", x -> { x.getResponseHeaders().add("Location", "magnet:?xt=1"); x.sendResponseHeaders(302, -1); x.close(); });
        s.createContext("/none", x -> { x.sendResponseHeaders(204, -1); x.close(); });
        s.createContext("/slow", x -> { try { Thread.sleep(3000); } catch (InterruptedException e) { } x.close(); });
        s.start(); t.start();
        Http h = new Http(); int id = 0;
        JSONObject hd = new JSONObject().put("Authorization", "Bearer t").put("Content-Type", "application/json; charset=UTF-8").put("If-Match", "e").put("Cookie", "SID=9").put("Origin", base);
        for (String m : new String[] {"PATCH", "PUT", "POST", "DELETE"}) {
            JSONObject r = (JSONObject) ask(h, ++id, new JSONObject().put("url", base + "/f?uploadType=media").put("method", m).put("headers", hd).put("body", "{\"имя\":1}"), 0)[0];
            eq(m, r.getString("text"), m + "|uploadType=media|Bearer t|application/json; charset=UTF-8|e|SID=9|" + base + "|{\"имя\":1}");
            eq(m + " cookies", r.getJSONObject("headers").getString("set-cookie"), "SID=1; path=/\nB=2");
        }
        JSONObject r = (JSONObject) ask(h, ++id, new JSONObject().put("url", base + "/none").put("method", "DELETE").put("body", JSONObject.NULL), 0)[0];
        eq("DELETE without body", r.getInt("status"), 204);
        r = (JSONObject) ask(h, ++id, new JSONObject().put("url", base + "/away").put("headers", hd), 0)[0];
        eq("no secrets to another host", r.getString("text").startsWith("GET|null|null|") && !r.getString("text").contains("SID=9"), true);
        r = (JSONObject) ask(h, ++id, new JSONObject().put("url", base + "/magnet"), 0)[0];
        eq("magnet redirect", r.getInt("status") + r.getString("finalUrl"), "302magnet:?xt=1");
        long at = System.nanoTime(); Object[] e = ask(h, ++id, new JSONObject().put("url", base + "/slow").put("timeoutMs", 400), 0);
        eq("timeout", e[1] + " " + ((System.nanoTime() - at) / 1000000 < 1500), "timeout true");
        eq("refused", ask(h, ++id, new JSONObject().put("url", "http://127.0.0.1:1/"), 0)[1], "network");
        eq("bad scheme", ask(h, ++id, new JSONObject().put("url", "file:///etc/passwd"), 0)[1], "network");
        eq("cancel is silent", ask(h, ++id, new JSONObject().put("url", base + "/slow"), 200), null);
        h.shutdown(); s.stop(0); t.stop(0);
        System.exit(bad == 0 ? 0 : 1);
    }
}
