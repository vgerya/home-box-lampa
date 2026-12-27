package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

const tok = "test-token"

func app(t *testing.T) (*server, http.Handler) {
	t.Helper()
	s := newServer(fstest.MapFS{"index.html": {Data: []byte("<html><head></head></html>")}, "a.js": {Data: []byte("1")}}, 48620, tok)
	return s, s.handler()
}
func call(h http.Handler, method, path, host, origin, token, body string, extra ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Host = host
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	if token != "" {
		r.Header.Set("X-HomeBox-Token", token)
	}
	for i := 0; i+1 < len(extra); i += 2 {
		r.Header.Set(extra[i], extra[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestGuard(t *testing.T) {
	_, h := app(t)
	const host, origin = "127.0.0.1:48620", "http://127.0.0.1:48620"
	for _, c := range []struct {
		name, method, host, origin, token string
		want                              int
		extra                             []string
	}{
		{"ok", "POST", host, origin, tok, 200, nil},
		{"no token", "POST", host, origin, "", 401, nil},
		{"wrong token", "POST", host, origin, "nope", 401, nil},
		{"csrf", "POST", host, "https://evil.example", tok, 403, nil},
		{"no origin", "POST", host, "", tok, 403, nil},
		{"null origin", "POST", host, "null", tok, 403, nil},
		{"rebinding", "POST", "evil.example:48620", "http://evil.example:48620", tok, 403, nil},
		{"rebinding, own origin", "POST", "evil.example:48620", origin, tok, 403, nil},
		{"other port", "POST", host, "http://127.0.0.1:8080", tok, 403, nil},
		{"cross-site fetch", "POST", host, origin, tok, 403, []string{"Sec-Fetch-Site", "cross-site"}},
		{"get", "GET", host, origin, tok, 405, nil},
	} {
		if w := call(h, c.method, "/api/info", c.host, c.origin, c.token, "{}", c.extra...); w.Code != c.want {
			t.Errorf("%s: %d, want %d", c.name, w.Code, c.want)
		}
	}
}

func TestStatic(t *testing.T) {
	_, h := app(t)
	w := call(h, "GET", "/", "127.0.0.1:48620", "", "", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), tok) || w.Header().Get("X-Frame-Options") != "DENY" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "script-src 'self';") {
		t.Fatal("index", w.Code, w.Header())
	}
	if !strings.Contains(w.Body.String(), `<meta name="homebox-os" content="`+osName+`">`) {
		t.Fatal("the page should say which system it runs on")
	}
	if w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("the page with the token must not be readable by other sites")
	}
	if w := call(h, "GET", "/", "evil.example:48620", "", "", ""); w.Code != 403 || strings.Contains(w.Body.String(), tok) {
		t.Fatal("rebinding got the page")
	}
	if w := call(h, "GET", "/", "localhost:48620", "", "", ""); w.Code != 302 {
		t.Fatal("localhost should redirect", w.Code)
	}
	if w := call(h, "GET", "/a.js", "127.0.0.1:48620", "", "", ""); !strings.HasPrefix(w.Header().Get("Content-Type"), "text/javascript") {
		t.Fatal(w.Header())
	}
}

func api(t *testing.T, h http.Handler, path string, in, out any) *httptest.ResponseRecorder {
	t.Helper()
	b, _ := json.Marshal(in)
	w := call(h, "POST", "/api/"+path, "127.0.0.1:48620", "http://127.0.0.1:48620", tok, string(b))
	if out != nil {
		if err := json.Unmarshal(w.Body.Bytes(), out); err != nil {
			t.Fatal(err, w.Body.String())
		}
	}
	return w
}

func TestProxy(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/magnet":
			http.Redirect(w, r, "magnet:?xt=urn:btih:abc", 302)
		case "/slow":
			time.Sleep(500 * time.Millisecond)
		default:
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			http.SetCookie(w, &http.Cookie{Name: "B", Value: "2"})
			b, _ := io.ReadAll(r.Body)
			_, _ = io.WriteString(w, r.Method+" "+r.Header.Get("Cookie")+" "+r.Header.Get("Referer")+" "+string(b)+" привет")
		}
	}))
	defer up.Close()
	_, h := app(t)
	var o httpOut
	api(t, h, "http", httpIn{URL: up.URL, Method: "POST", Body: "a=1", Headers: map[string]string{"Cookie": "SID=x", "Referer": "r"}}, &o)
	if o.Status != 200 || o.Text != "POST SID=x r a=1 привет" || o.Headers["set-cookie"] != "SID=1\nB=2" {
		t.Fatalf("%+v", o)
	}
	o = httpOut{}
	if api(t, h, "http", httpIn{URL: up.URL + "/magnet"}, &o); o.Status != 302 || o.FinalURL != "magnet:?xt=urn:btih:abc" {
		t.Fatalf("%+v", o)
	}
	o = httpOut{}
	if api(t, h, "http", httpIn{URL: up.URL + "/slow", TimeoutMs: 60}, &o); o.NetError != "timeout" {
		t.Fatalf("%+v", o)
	}
	for _, u := range []string{"file:///etc/passwd", "ftp://a/b", "javascript:1", "http://127.0.0.1:48620/", ""} {
		if w := api(t, h, "http", httpIn{URL: u}, nil); w.Code != 422 {
			t.Errorf("%q allowed: %d", u, w.Code)
		}
	}
}

// Google Drive sync updates its file with PATCH and needs its headers untouched.
func TestProxyMethods(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		_, _ = io.WriteString(w, strings.Join([]string{r.Method, r.URL.RawQuery, r.Header.Get("Authorization"), r.Header.Get("Content-Type"), r.Header.Get("If-Match"), r.Header.Get("X-Any"), string(b)}, "|"))
	}))
	defer up.Close()
	_, h := app(t)
	hd := map[string]string{"Authorization": "Bearer t", "Content-Type": "application/json; charset=UTF-8", "If-Match": "e1", "X-Any": "v"}
	for _, m := range []string{"PATCH", "PUT", "DELETE", "POST"} {
		var o httpOut
		api(t, h, "http", httpIn{URL: up.URL + "/f?uploadType=media&fields=id", Method: m, Headers: hd, Body: `{"имя":1}`}, &o)
		if o.Text != m+`|uploadType=media&fields=id|Bearer t|application/json; charset=UTF-8|e1|v|{"имя":1}` {
			t.Errorf("%s: %+v", m, o)
		}
	}
}

func TestLocalVideo(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	_ = os.MkdirAll(filepath.Join(home, "Загрузки"), 0o700)
	film := filepath.Join(home, "Загрузки", "Фильм 1.mp4")
	_ = os.WriteFile(film, []byte("0123456789"), 0o600)
	_ = os.WriteFile(filepath.Join(home, "secret.txt"), []byte("s"), 0o600)
	_, h := app(t)
	link := "file://" + strings.ReplaceAll(strings.ReplaceAll(film, " ", "%20"), "Загрузки", "%D0%97%D0%B0%D0%B3%D1%80%D1%83%D0%B7%D0%BA%D0%B8")
	var o struct{ Urls map[string]string }
	api(t, h, "local", map[string]any{"files": []string{link}}, &o)
	u := o.Urls[link]
	if !strings.HasPrefix(u, "/media/") {
		t.Fatal(o)
	}
	const host = "127.0.0.1:48620"
	if w := call(h, "GET", u, host, "", "", "", "Range", "bytes=2-4"); w.Code != 206 || w.Body.String() != "234" {
		t.Fatal(w.Code, w.Body)
	}
	if w := call(h, "GET", u, "evil.example:48620", "", "", ""); w.Code != 404 {
		t.Fatal("rebinding", w.Code)
	}
	if w := call(h, "GET", u, host, "", "", "", "Sec-Fetch-Site", "cross-site"); w.Code != 404 {
		t.Fatal("cross-site", w.Code)
	}
	if w := call(h, "GET", "/media/guess", host, "", "", ""); w.Code != 404 {
		t.Fatal(w.Code)
	}
	for _, bad := range []string{"file://" + home + "/secret.txt", "file:///etc/passwd", "file://server/share/a.mkv", "file://" + home} {
		if w := api(t, h, "local", map[string]any{"files": []string{bad}}, nil); w.Code != 422 {
			t.Errorf("%s: %d", bad, w.Code)
		}
	}
}

func pairReq(t *testing.T, url, code string, hdr ...string) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(map[string]string{"code": code})
	r, _ := http.NewRequest("POST", url+"/homebox/pair", bytes.NewReader(b))
	for i := 0; i+1 < len(hdr); i += 2 {
		if hdr[i] == "Host" {
			r.Host = hdr[i+1]
		} else {
			r.Header.Set(hdr[i], hdr[i+1])
		}
	}
	res, err := http.DefaultClient.Do(r)
	if err != nil {
		return 0, nil
	}
	defer res.Body.Close()
	m := map[string]any{}
	_ = json.NewDecoder(res.Body).Decode(&m)
	return res.StatusCode, m
}
func startPair(t *testing.T) (*pairing, pairInfo, string) {
	t.Helper()
	port, _ := freePort()
	p := newPairing("Тест")
	p.addr = net.JoinHostPort("127.0.0.1", itoa(port))
	i, err := p.Start(`{"secret":1}`)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(p.Stop)
	return p, i, "http://" + p.addr
}
func itoa(i int) string { b, _ := json.Marshal(i); return string(b) }
func other(c string) string {
	if c == "000000" {
		return "000001"
	}
	return "000000"
}
func closedSoon(url string) bool {
	for i := 0; i < 30; i++ {
		if c, err := net.DialTimeout("tcp", strings.TrimPrefix(url, "http://"), time.Second); err != nil {
			return true
		} else {
			c.Close()
		}
		time.Sleep(100 * time.Millisecond)
	}
	return false
}

func TestPairOnce(t *testing.T) {
	_, i, u := startPair(t)
	if len(i.Code) != 6 || i.ExpiresAt < time.Now().Add(4*time.Minute).UnixMilli() {
		t.Fatal(i)
	}
	r, err := http.Get(u + "/homebox/hello")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(r.Body)
	r.Body.Close()
	if !strings.Contains(string(b), `"app":"homebox"`) || strings.Contains(string(b), "secret") || strings.Contains(string(b), i.Code) {
		t.Fatal(string(b))
	}
	if c, _ := pairReq(t, u, other(i.Code)); c != 403 {
		t.Fatal(c)
	}
	if c, m := pairReq(t, u, i.Code); c != 200 || m["payload"] != `{"secret":1}` {
		t.Fatal(c, m)
	}
	if c, _ := pairReq(t, u, i.Code); c == 200 {
		t.Fatal("second use must fail")
	}
	if !closedSoon(u) {
		t.Fatal("port still open")
	}
}

func TestPairBruteForce(t *testing.T) {
	_, i, u := startPair(t)
	for n := 0; n < pairTries; n++ {
		pairReq(t, u, other(i.Code))
	}
	if c, _ := pairReq(t, u, i.Code); c == 200 {
		t.Fatal("must be closed after 5 wrong codes")
	}
	if !closedSoon(u) {
		t.Fatal("port still open")
	}
}

func TestPairWebPagesRejected(t *testing.T) {
	_, i, u := startPair(t)
	if c, _ := pairReq(t, u, i.Code, "Origin", "https://evil.example"); c != 403 {
		t.Fatal(c)
	}
	if c, _ := pairReq(t, u, i.Code, "Host", "evil.example"); c != 403 {
		t.Fatal(c)
	}
	if c, _ := pairReq(t, u, i.Code, "Origin", "file://"); c != 200 {
		t.Fatal("tv must be able to pair", c)
	}
}

func TestPairPortBusy(t *testing.T) {
	l, _ := net.Listen("tcp4", "127.0.0.1:0")
	defer l.Close()
	p := newPairing("x")
	p.addr = l.Addr().String()
	if _, err := p.Start("x"); err == nil || !strings.Contains(err.Error(), "8097") {
		t.Fatal(err)
	}
}

func TestPairRestartInvalidatesOldCode(t *testing.T) {
	p, a, u := startPair(t)
	b, err := p.Start("second")
	if err != nil {
		t.Fatal(err)
	}
	if a.Code != b.Code {
		if c, _ := pairReq(t, u, a.Code); c != 403 {
			t.Fatal(c)
		}
	}
	if _, m := pairReq(t, u, b.Code); m["payload"] != "second" {
		t.Fatal(m)
	}
}

func TestReveal(t *testing.T) {
	d := t.TempDir()
	root := filepath.Join(d, "home")
	_ = os.MkdirAll(filepath.Join(root, ".ssh"), 0o700)
	for _, f := range []string{"home/film.mkv", "home/.ssh/id", "outside"} {
		_ = os.WriteFile(filepath.Join(d, f), nil, 0o600)
	}
	_ = os.Symlink(filepath.Join(d, "outside"), filepath.Join(root, "link"))
	if _, err := revealPath(filepath.Join(root, "film.mkv"), root); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{filepath.Join(d, "outside"), root + "/../outside", filepath.Join(root, "link"), filepath.Join(root, ".ssh/id"), "film.mkv", filepath.Join(root, "missing")} {
		if _, err := revealPath(p, root); err == nil {
			t.Errorf("allowed %s", p)
		}
	}
}

func TestPlayerRejectsNonWebLinks(t *testing.T) {
	_, h := app(t)
	for _, u := range []string{"--script=/tmp/x.lua", "file:///etc/passwd", "/bin/sh", "smb://x/y"} {
		if w := api(t, h, "play", playRequest{Player: "mpv", Items: []playItem{{URL: u}}}, nil); w.Code != 422 {
			t.Errorf("%q: %d", u, w.Code)
		}
	}
}

func TestSingleInstance(t *testing.T) {
	port, _ := freePort()
	s := newServer(fstest.MapFS{}, port, tok)
	l, p, err := listen(port, 1)
	if err != nil || p != port {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: s.handler()}
	go srv.Serve(l)
	defer srv.Close()
	if _, p, err := listen(port, 3); err != errRunning || p != port {
		t.Fatal("second copy should notice the first", err)
	}
	busy, _ := net.Listen("tcp4", "127.0.0.1:0")
	defer busy.Close()
	go func() {
		for {
			c, err := busy.Accept()
			if err != nil {
				return
			}
			c.Close()
		}
	}()
	from := busy.Addr().(*net.TCPAddr).Port
	l2, p2, err := listen(from, 5)
	if err != nil || p2 == from {
		t.Fatal("should fall back to the next port", err)
	}
	l2.Close()
}

// Runs the real mpv with a generated clip when both tools are installed.
func TestMPV(t *testing.T) {
	mpv, e1 := exec.LookPath("mpv")
	ff, e2 := exec.LookPath("ffmpeg")
	if e1 != nil || e2 != nil {
		t.Skip("mpv or ffmpeg missing")
	}
	d := t.TempDir()
	if out, err := exec.Command(ff, "-v", "error", "-f", "lavfi", "-i", "testsrc=s=64x64:r=10:d=6", filepath.Join(d, "a.mkv")).CombinedOutput(); err != nil {
		t.Skip(string(out))
	}
	web := httptest.NewServer(http.FileServer(http.Dir(d)))
	defer web.Close()
	wrap := filepath.Join(d, "mpv.sh") // the test machine has no screen
	_ = os.WriteFile(wrap, []byte("#!/bin/sh\nexec "+mpv+" --no-config --vo=null --ao=null \"$@\"\n"), 0o700)
	p := newPlayers()
	p.find = func() []player { return []player{{"mpv", "mpv", wrap}} }
	r, err := p.play(playRequest{Player: "mpv", Items: []playItem{{URL: web.URL + "/a.mkv", Title: "Первая", StartAt: 4}, {URL: web.URL + "/a.mkv", Title: "Вторая", StartAt: 3}}})
	if err != nil {
		t.Fatal(err)
	}
	id := r.(map[string]any)["id"].(string)
	first, second := false, false
	for i := 0; i < 100; i++ {
		time.Sleep(200 * time.Millisecond)
		x, err := p.status(id)
		if err != nil {
			t.Fatal(err)
		}
		st := x.(playState)
		if st.Index == 0 && st.Position >= 4 && st.Duration > 5 {
			first = true
		}
		if st.Index == 1 && st.Position >= 3 {
			second = true
		}
		if st.Closed {
			if !first || !second || !st.Ended || st.Error != "" {
				t.Fatalf("first=%v second=%v %+v", first, second, st)
			}
			return
		}
	}
	t.Fatal("mpv did not finish")
}
