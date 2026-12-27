package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type server struct {
	web      fs.FS
	port     int
	token    string
	fallback bool
	pair     *pairing
	players  *players
	client   *http.Client

	localMu sync.Mutex
	local   map[string]string // random id -> video the user chose to play

	winMu sync.Mutex
	wins  map[string]*window

	quit     chan struct{}
	quitOnce sync.Once
	mu       sync.Mutex
	alive    int
	seen     bool
	goneAt   time.Time
}

func newServer(web fs.FS, port int, token string) *server {
	return &server{web: web, port: port, token: token, pair: newPairing(deviceName()), players: newPlayers(), quit: make(chan struct{}), local: map[string]string{}, wins: map[string]*window{},
		client: &http.Client{
			Transport: &http.Transport{Proxy: nil, DialContext: (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
				MaxIdleConnsPerHost: 6, IdleConnTimeout: 60 * time.Second, TLSHandshakeTimeout: 10 * time.Second, ForceAttemptHTTP2: true},
			CheckRedirect: func(r *http.Request, via []*http.Request) error {
				// "magnet:" redirects from indexers are returned to the UI instead of failing
				if len(via) >= 10 || (r.URL.Scheme != "http" && r.URL.Scheme != "https") {
					return http.ErrUseLastResponse
				}
				if r.URL.Host != via[0].URL.Host { // Go itself drops only Authorization and Cookie here
					r.Header.Del("X-Api-Key")
				}
				return nil
			},
		}}
}

func (s *server) hosts() [2]string {
	return [2]string{fmt.Sprintf("127.0.0.1:%d", s.port), fmt.Sprintf("localhost:%d", s.port)}
}

// hostOK stops DNS rebinding: a foreign name that resolves to 127.0.0.1 still arrives with its own Host header.
func (s *server) hostOK(r *http.Request) bool { return r.Host == s.hosts()[0] }

// guard allows API calls only from our own page: exact Host, exact Origin, and the per-launch token.
func (s *server) guard(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.hostOK(r) || r.Header.Get("Origin") != "http://"+s.hosts()[0] {
			fail(w, 403, "Запрос отклонён")
			return
		}
		if f := r.Header.Get("Sec-Fetch-Site"); f != "" && f != "same-origin" {
			fail(w, 403, "Запрос отклонён")
			return
		}
		if r.Method != http.MethodPost {
			fail(w, 405, "Только POST")
			return
		}
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-HomeBox-Token")), []byte(s.token)) != 1 {
			fail(w, 401, "Окно устарело, обновите страницу")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 32<<20)
		next(w, r)
	}
}

func fail(w http.ResponseWriter, code int, msg string) {
	reply(w, code, map[string]string{"error": msg})
}
func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func handle[T any](fn func(context.Context, T) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in T
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil && !errors.Is(err, io.EOF) {
			fail(w, 400, "Неверный запрос")
			return
		}
		out, err := fn(r.Context(), in)
		if err != nil {
			fail(w, 422, err.Error())
			return
		}
		if out == nil {
			out = map[string]bool{"ok": true}
		}
		reply(w, 200, out)
	}
}

type none struct{}

func (s *server) handler() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("/homebox-mac", func(w http.ResponseWriter, r *http.Request) {
		if s.hostOK(r) {
			_, _ = io.WriteString(w, "homebox-mac")
		}
	})
	api := func(p string, h http.HandlerFunc) { m.HandleFunc("/api/"+p, s.guard(h)) }
	api("info", handle(func(context.Context, none) (any, error) { return map[string]any{"fallbackPort": s.fallback}, nil }))
	api("alive", s.aliveStream)
	api("quit", handle(func(context.Context, none) (any, error) {
		time.AfterFunc(200*time.Millisecond, s.stop)
		return nil, nil
	}))
	api("http", handle(s.proxy))
	api("http/start", handle(s.startHTTP))
	api("http/cancel", handle(func(_ context.Context, q struct {
		Win string
		ID  int
	}) (any, error) {
		s.cancelHTTP(q.Win, q.ID)
		return nil, nil
	}))
	api("ips", handle(func(context.Context, none) (any, error) { return map[string]any{"ips": localIPs()}, nil }))
	api("players", handle(func(context.Context, none) (any, error) { return map[string]any{"players": s.players.list()}, nil }))
	api("play", handle(func(_ context.Context, q playRequest) (any, error) { return s.players.play(q) }))
	api("play/status", handle(func(_ context.Context, q struct{ ID string }) (any, error) { return s.players.status(q.ID) }))
	api("open", handle(func(_ context.Context, q struct{ URL string }) (any, error) {
		u, err := url.Parse(q.URL)
		if err != nil || (u.Scheme != "magnet" && !webURL(q.URL)) {
			return nil, errors.New("Такую ссылку открыть нельзя")
		}
		openURL(u.String())
		return nil, nil
	}))
	api("reveal", handle(func(_ context.Context, q struct{ Path string }) (any, error) {
		home, _ := os.UserHomeDir()
		p, err := revealPath(q.Path, home, "/Volumes")
		if err != nil {
			return nil, err
		}
		return nil, exec.Command(opener(), "-R", p).Run()
	}))
	api("pair/start", handle(func(_ context.Context, q struct{ Payload string }) (any, error) {
		if q.Payload == "" {
			return nil, errors.New("Нечего передавать")
		}
		return s.pair.Start(q.Payload)
	}))
	api("pair/stop", handle(func(context.Context, none) (any, error) { s.pair.Stop(); return nil, nil }))
	api("local", handle(func(_ context.Context, q struct{ Files []string }) (any, error) {
		out := map[string]string{}
		for _, f := range q.Files {
			if p, err := videoPath(f); err == nil {
				out[f] = s.serveLocal(p)
			} else if len(q.Files) == 1 {
				return nil, err
			}
		}
		return map[string]any{"urls": out}, nil
	}))
	m.HandleFunc("/media/", s.media)
	m.HandleFunc("/", s.static)
	return m
}

// Strict policy: only our own scripts, no framing. Pictures, video and playlists come from anywhere (posters, TorrServer, channels).
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src * data: blob:; media-src * data: blob:; connect-src *; font-src 'self' data:; frame-src https://www.youtube.com https://www.youtube-nocookie.com; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

func (s *server) static(w http.ResponseWriter, r *http.Request) {
	if r.Host == s.hosts()[1] { // keep one origin, otherwise saved data splits in two
		http.Redirect(w, r, "http://"+s.hosts()[0]+"/", http.StatusFound)
		return
	}
	if !s.hostOK(r) {
		http.Error(w, "forbidden", 403)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method", 405)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" {
		name = "index.html"
	}
	if !fs.ValidPath(name) {
		http.NotFound(w, r)
		return
	}
	b, err := fs.ReadFile(s.web, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Content-Security-Policy", csp)
	h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	h.Set("Cache-Control", "no-cache")
	if ct := mime.TypeByExtension(filepath.Ext(name)); ct != "" {
		h.Set("Content-Type", ct)
	}
	if strings.HasSuffix(name, ".js") {
		h.Set("Content-Type", "text/javascript; charset=utf-8")
	}
	if name == "index.html" {
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Cache-Control", "no-store")
		// Other sites cannot read this page (no CORS), so the token stays with us.
		b = bytes.Replace(b, []byte("<head>"), []byte(`<head><meta name="homebox-token" content="`+s.token+`">`), 1)
	}
	_, _ = w.Write(b)
}

// ---- presence ----

// window is one open page. A browser keeps at most 6 connections to us, so the answers of all its requests share this one
// stream: otherwise a network scan with dozens of silent addresses would block everything else on the page.
type window struct {
	ctx  context.Context
	out  chan []byte
	mu   sync.Mutex
	jobs map[int]context.CancelFunc
}
type startIn struct {
	Win string
	ID  int
	httpIn
}

func (s *server) startHTTP(_ context.Context, q startIn) (any, error) {
	s.winMu.Lock()
	w := s.wins[q.Win]
	s.winMu.Unlock()
	if w == nil {
		return nil, errors.New("Окно устарело, обновите страницу")
	}
	ctx, cancel := context.WithCancel(w.ctx)
	w.mu.Lock()
	w.jobs[q.ID] = cancel
	w.mu.Unlock()
	go func() {
		defer func() { cancel(); w.mu.Lock(); delete(w.jobs, q.ID); w.mu.Unlock() }()
		line := struct {
			ID    int    `json:"id"`
			Res   any    `json:"res,omitempty"`
			Error string `json:"error,omitempty"`
		}{ID: q.ID}
		res, err := s.proxy(ctx, q.httpIn)
		if line.Res = res; err != nil {
			line.Error = err.Error()
		}
		b, err := json.Marshal(line)
		if err != nil {
			return
		}
		select {
		case w.out <- append(b, '\n'):
		case <-ctx.Done():
		}
	}()
	return nil, nil
}

func (s *server) cancelHTTP(win string, id int) {
	s.winMu.Lock()
	w := s.wins[win]
	s.winMu.Unlock()
	if w == nil {
		return
	}
	w.mu.Lock()
	if c := w.jobs[id]; c != nil {
		c()
	}
	w.mu.Unlock()
}

func (s *server) aliveStream(w http.ResponseWriter, r *http.Request) {
	f, ok := w.(http.Flusher)
	if !ok {
		return
	}
	var q struct{ Win string }
	_ = json.NewDecoder(r.Body).Decode(&q)
	win := &window{ctx: r.Context(), out: make(chan []byte, 64), jobs: map[int]context.CancelFunc{}}
	if q.Win != "" {
		s.winMu.Lock()
		s.wins[q.Win] = win
		s.winMu.Unlock()
		defer func() { s.winMu.Lock(); delete(s.wins, q.Win); s.winMu.Unlock() }()
	}
	s.mu.Lock()
	s.alive++
	s.seen = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.alive--
		s.goneAt = time.Now()
		s.mu.Unlock()
	}()
	w.WriteHeader(200)
	t := time.NewTicker(20 * time.Second)
	defer t.Stop()
	line := []byte("\n") // an empty line only shows that we are here
	for {
		if _, err := w.Write(line); err != nil {
			return
		}
		f.Flush()
		select {
		case <-r.Context().Done():
			return
		case <-s.quit:
			return
		case <-t.C:
			line = []byte("\n")
		case line = <-win.out:
		}
	}
}

func (s *server) stop() { s.quitOnce.Do(func() { close(s.quit) }) }

// watch quits when no window has been open for a while. A running external player keeps the app alive.
func (s *server) watch(first, grace time.Duration) {
	start := time.Now()
	for {
		select {
		case <-s.quit:
			return
		case <-time.After(time.Second):
		}
		s.mu.Lock()
		idle := s.alive == 0 && ((s.seen && time.Since(s.goneAt) > grace) || (!s.seen && time.Since(start) > first))
		s.mu.Unlock()
		if idle && !s.players.active() {
			s.stop()
			return
		}
	}
}

// ---- http for the UI ----

type httpIn struct {
	URL, Method, Body string
	Headers           map[string]string
	TimeoutMs         int
}
type httpOut struct {
	Status   int               `json:"status"`
	Headers  map[string]string `json:"headers"`
	Text     string            `json:"text"`
	FinalURL string            `json:"finalUrl"`
	NetError string            `json:"netError,omitempty"`
}

func webURL(s string) bool {
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != ""
}

func (s *server) proxy(ctx context.Context, q httpIn) (any, error) {
	if !webURL(q.URL) {
		return nil, errors.New("Неверный адрес: нужен http:// или https://")
	}
	if u, _ := url.Parse(q.URL); u.Port() == fmt.Sprint(s.port) && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost") {
		return nil, errors.New("Это адрес самого приложения")
	}
	if q.TimeoutMs <= 0 || q.TimeoutMs > 180000 {
		q.TimeoutMs = 15000
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(q.TimeoutMs)*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, strings.ToUpper(q.Method), q.URL, strings.NewReader(q.Body))
	if err != nil {
		return nil, errors.New("Неверный запрос")
	}
	req.Header.Set("User-Agent", "HomeBoxLampa/1.0")
	for k, v := range q.Headers {
		if !strings.EqualFold(k, "Host") && !strings.EqualFold(k, "Accept-Encoding") {
			req.Header.Set(k, v)
		}
	}
	res, err := s.client.Do(req)
	if err != nil {
		return netFail(err), nil
	}
	defer res.Body.Close()
	const max = 48 << 20
	b, err := io.ReadAll(io.LimitReader(res.Body, max+1))
	if err != nil {
		return netFail(err), nil
	}
	if len(b) > max {
		return nil, errors.New("Ответ слишком большой")
	}
	out := httpOut{Status: res.StatusCode, Headers: map[string]string{}, Text: strings.ToValidUTF8(string(b), "\uFFFD"), FinalURL: res.Request.URL.String()}
	for k, v := range res.Header {
		sep := ", "
		if k == "Set-Cookie" {
			sep = "\n"
		}
		out.Headers[strings.ToLower(k)] = strings.Join(v, sep)
	}
	if loc := res.Header.Get("Location"); res.StatusCode >= 300 && res.StatusCode < 400 && strings.HasPrefix(loc, "magnet:") {
		out.FinalURL = loc
	}
	return out, nil
}

func netFail(err error) httpOut {
	var ne net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &ne) && ne.Timeout()) {
		return httpOut{NetError: "timeout"}
	}
	return httpOut{NetError: "network"}
}

func localIPs() []string {
	out := []string{}
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		// utun/awdl/bridge are VPN, AirDrop and VM interfaces, not the home network
		if i.Flags&net.FlagUp == 0 || i.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 || strings.HasPrefix(i.Name, "awdl") || strings.HasPrefix(i.Name, "bridge") || strings.HasPrefix(i.Name, "docker") {
			continue
		}
		as, _ := i.Addrs()
		for _, a := range as {
			if n, ok := a.(*net.IPNet); ok {
				if v4 := n.IP.To4(); v4 != nil && v4.IsPrivate() {
					out = append(out, v4.String())
				}
			}
		}
	}
	return out
}

func deviceName() string {
	h, _ := os.Hostname()
	if h = strings.TrimSuffix(h, ".local"); h == "" {
		h = "Mac"
	}
	return h
}

// revealPath accepts only existing, visible files inside the given roots. They are shown in Finder, never opened.
func revealPath(p string, roots ...string) (string, error) {
	bad := errors.New("Этот путь открыть нельзя")
	if !filepath.IsAbs(p) {
		return "", bad
	}
	real, err := filepath.EvalSymlinks(filepath.Clean(p))
	if err != nil {
		return "", errors.New("Файл не найден на этом Mac")
	}
	for _, root := range roots {
		r, err := filepath.EvalSymlinks(root)
		if err != nil {
			continue
		}
		rel, err := filepath.Rel(r, real)
		if err != nil || rel == ".." || strings.HasPrefix(rel, "../") || strings.HasPrefix(rel, ".") && rel != "." || strings.Contains(rel, "/.") {
			continue
		}
		return real, nil
	}
	return "", bad
}

// ---- finished downloads on this Mac ----

var videoExt = map[string]bool{".mkv": true, ".mp4": true, ".m4v": true, ".avi": true, ".mov": true, ".ts": true, ".m2ts": true, ".webm": true, ".wmv": true, ".mpg": true, ".mpeg": true, ".vob": true, ".flv": true, ".ogv": true, ".3gp": true}

// videoPath turns a file:// link into a real path and accepts only visible video files in the home folder or on external disks.
func videoPath(link string) (string, error) {
	u, err := url.Parse(link)
	if err != nil || u.Scheme != "file" || (u.Host != "" && u.Host != "localhost") {
		return "", errors.New("Неверная ссылка на файл")
	}
	home, _ := os.UserHomeDir()
	p, err := revealPath(u.Path, home, "/Volumes")
	if err != nil {
		return "", err
	}
	st, err := os.Stat(p)
	if err != nil || !st.Mode().IsRegular() || !videoExt[strings.ToLower(filepath.Ext(p))] {
		return "", errors.New("Это не видеофайл")
	}
	return p, nil
}

func (s *server) serveLocal(path string) string {
	s.localMu.Lock()
	defer s.localMu.Unlock()
	if len(s.local) > 5000 {
		s.local = map[string]string{}
	}
	id := randomToken()
	s.local[id] = path
	return "/media/" + id
}

func (s *server) media(w http.ResponseWriter, r *http.Request) {
	f := r.Header.Get("Sec-Fetch-Site")
	s.localMu.Lock()
	p := s.local[strings.TrimPrefix(r.URL.Path, "/media/")]
	s.localMu.Unlock()
	if !s.hostOK(r) || p == "" || (f != "" && f != "same-origin") || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
		http.NotFound(w, r)
		return
	}
	file, err := os.Open(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	st, err := file.Stat()
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", "video/mp4")
	if strings.EqualFold(filepath.Ext(p), ".webm") {
		w.Header().Set("Content-Type", "video/webm")
	} else if strings.EqualFold(filepath.Ext(p), ".mkv") {
		w.Header().Set("Content-Type", "video/x-matroska")
	}
	http.ServeContent(w, r, "", st.ModTime(), file)
}
