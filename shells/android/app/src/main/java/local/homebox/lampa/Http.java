package local.homebox.lampa;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Headers;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONException;
import org.json.JSONObject;

/** Requests of the page without CORS: any method and header, one overall deadline, cancellable. No Android classes, so it is tested on a plain JVM. */
final class Http {
    interface Done { void done(JSONObject result, String error); }
    private static final int MAX = 48 << 20;
    // more than the 48 parallel probes of the network scan: a request that waits here would miss its own deadline
    private final ThreadPoolExecutor pool = new ThreadPoolExecutor(64, 64, 20, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
    private final OkHttpClient client = new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(true).build();
    private final Map<Integer, Job> jobs = new ConcurrentHashMap<>();

    Http() { pool.allowCoreThreadTimeOut(true); }

    void start(int id, JSONObject q, Done cb) {
        Job j = new Job(id, q, cb);
        jobs.put(id, j);
        try { pool.execute(j); } catch (RejectedExecutionException e) { jobs.remove(id); }
    }
    void cancel(int id) { Job j = jobs.remove(id); if (j != null) j.stop(); }
    void shutdown() { for (Integer i : jobs.keySet()) cancel(i); pool.shutdown(); }

    private final class Job implements Runnable {
        final int id; final JSONObject q; final Done cb;
        volatile Call call; volatile boolean stopped;
        Job(int id, JSONObject q, Done cb) { this.id = id; this.q = q; this.cb = cb; }
        void stop() { stopped = true; Call c = call; if (c != null) c.cancel(); }

        @Override public void run() {
            JSONObject out = null; String err = null;
            try { out = go(); }
            catch (InterruptedIOException e) { err = "timeout"; } // connect, read and overall timeouts
            catch (Exception e) { err = "network"; }
            if (jobs.remove(id) != null) cb.done(out, err);
        }

        private JSONObject go() throws IOException, JSONException {
            HttpUrl first = HttpUrl.parse(q.getString("url")), url = first;
            String method = q.optString("method", "GET").toUpperCase(Locale.ROOT), body = q.isNull("body") ? null : q.getString("body");
            long end = System.nanoTime() + Math.max(200, Math.min(180000, q.optInt("timeoutMs", 15000))) * 1_000_000L;
            for (int hop = 0; ; hop++) {
                if (url == null) throw new IOException("url");
                if (stopped) throw new IOException("cancelled");
                long ms = (end - System.nanoTime()) / 1_000_000L;
                if (ms <= 0) throw new InterruptedIOException("timeout");
                boolean sameHost = url.host().equals(first.host()) && url.port() == first.port();
                Headers.Builder hb = new Headers.Builder(); String type = null;
                JSONObject h = q.optJSONObject("headers");
                if (h != null) for (Iterator<String> k = h.keys(); k.hasNext(); ) {
                    String n = k.next(), l = n.toLowerCase(Locale.ROOT);
                    if (l.equals("host") || l.equals("accept-encoding") || l.equals("content-length")) continue; // set by the client itself
                    if (!sameHost && (l.equals("authorization") || l.equals("cookie") || l.equals("x-api-key"))) continue; // no secrets to another host
                    if (l.equals("content-type")) type = h.getString(n);
                    hb.addUnsafeNonAscii(n, h.getString(n));
                }
                if (hb.get("User-Agent") == null) hb.set("User-Agent", "HomeBoxLampa/1.0");
                RequestBody rb = null;
                if (!method.equals("GET") && !method.equals("HEAD") && (body != null || !method.equals("DELETE")))
                    rb = RequestBody.create((body == null ? "" : body).getBytes(StandardCharsets.UTF_8), type == null ? null : MediaType.parse(type));
                Call c = client.newBuilder().callTimeout(ms, TimeUnit.MILLISECONDS).connectTimeout(ms, TimeUnit.MILLISECONDS).readTimeout(ms, TimeUnit.MILLISECONDS).writeTimeout(ms, TimeUnit.MILLISECONDS).build()
                    .newCall(new Request.Builder().url(url).headers(hb.build()).method(method, rb).build());
                call = c;
                if (stopped) c.cancel();
                try (Response r = c.execute()) {
                    int code = r.code(); String loc = r.header("Location");
                    if (loc != null && (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) && hop < 10) {
                        if (loc.startsWith("magnet:")) return result(r, "", loc); // indexers redirect .torrent links to magnets
                        if (code < 307 && !method.equals("HEAD")) { method = "GET"; body = null; }
                        url = url.resolve(loc);
                        continue;
                    }
                    byte[] data = read(r.body().byteStream());
                    MediaType t = r.body().contentType();
                    Charset cs = t == null ? StandardCharsets.UTF_8 : t.charset(StandardCharsets.UTF_8);
                    return result(r, new String(data, cs), url.toString());
                }
            }
        }
        private JSONObject result(Response r, String text, String url) throws JSONException {
            JSONObject h = new JSONObject();
            for (String n : r.headers().names()) { String k = n.toLowerCase(Locale.ROOT); h.put(k, String.join(k.equals("set-cookie") ? "\n" : ", ", r.headers(n))); }
            return new JSONObject().put("status", r.code()).put("headers", h).put("text", text).put("finalUrl", url);
        }
        private byte[] read(InputStream in) throws IOException {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[32768];
            for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > MAX) throw new IOException("too big"); }
            return o.toByteArray();
        }
    }
}
