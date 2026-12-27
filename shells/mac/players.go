package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

type playItem struct {
	URL, Title string
	StartAt    float64
}
type playRequest struct {
	Player string
	Index  int
	Items  []playItem
}
type playState struct {
	Position float64 `json:"position"`
	Duration float64 `json:"duration"`
	Ended    bool    `json:"ended"`
	Closed   bool    `json:"closed"`
	Error    string  `json:"error,omitempty"`
	Index    int     `json:"index"`
	Tracked  bool    `json:"tracked"`
}
type player struct{ id, name, path string }
type session struct {
	mu  sync.Mutex
	st  playState
	eof bool
}
type players struct {
	mu   sync.Mutex
	runs map[string]*session
	find func() []player
}

func newPlayers() *players { return &players{runs: map[string]*session{}, find: detectPlayers} }

func detectPlayers() []player {
	home, _ := os.UserHomeDir()
	apps := []string{"/Applications", filepath.Join(home, "Applications")}
	first := func(paths ...string) string {
		for _, p := range paths {
			if st, err := os.Stat(p); err == nil && !st.IsDir() {
				return p
			}
		}
		return ""
	}
	in := func(rel string) []string {
		r := []string{}
		for _, a := range apps {
			r = append(r, filepath.Join(a, rel))
		}
		return r
	}
	out := []player{}
	if p := first(in("IINA.app/Contents/MacOS/iina-cli")...); p != "" {
		out = append(out, player{"iina", "IINA", p})
	}
	mpv := first(append([]string{"/opt/homebrew/bin/mpv", "/usr/local/bin/mpv", "/opt/local/bin/mpv"}, in("mpv.app/Contents/MacOS/mpv")...)...)
	if mpv == "" {
		mpv, _ = exec.LookPath("mpv")
	}
	if mpv != "" {
		out = append(out, player{"mpv", "mpv", mpv})
	}
	if p := first(in("VLC.app/Contents/MacOS/VLC")...); p != "" {
		out = append(out, player{"vlc", "VLC", p})
	}
	return out
}

func (p *players) list() []map[string]string {
	out := []map[string]string{}
	for _, x := range p.find() {
		out = append(out, map[string]string{"id": x.id, "name": x.name})
	}
	return out
}

func (p *players) active() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, s := range p.runs {
		s.mu.Lock()
		c := s.st.Closed
		s.mu.Unlock()
		if !c {
			return true
		}
	}
	return false
}

func (p *players) status(id string) (any, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	s := p.runs[id]
	if s == nil {
		return nil, errors.New("Плеер уже закрыт")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	st := s.st
	if st.Closed {
		delete(p.runs, id)
	}
	return st, nil
}

func (p *players) play(q playRequest) (any, error) {
	if q.Index < 0 || q.Index >= len(q.Items) || len(q.Items) > 2000 {
		return nil, errors.New("Нечего воспроизводить")
	}
	for n, i := range q.Items {
		if webURL(i.URL) {
			continue
		}
		p, err := videoPath(i.URL)
		if err != nil {
			return nil, err
		}
		q.Items[n].URL = (&url.URL{Scheme: "file", Path: p}).String()
	}
	var pl *player
	for _, x := range p.find() {
		if x.id == q.Player {
			x := x
			pl = &x
		}
	}
	if pl == nil {
		return nil, errors.New("Этот плеер не установлен. Выберите другой в настройках")
	}
	s := &session{st: playState{Index: q.Index, Position: q.Items[q.Index].StartAt}}
	// A private directory: the socket gives control over the player.
	dir, err := os.MkdirTemp("", "hb")
	if err != nil {
		return nil, err
	}
	var cmd *exec.Cmd
	var track func(done <-chan struct{})
	switch pl.id {
	case "mpv":
		sock := filepath.Join(dir, "s")
		cmd = exec.Command(pl.path, mpvArgs(q, sock)...)
		track = func(d <-chan struct{}) { s.trackMPV(sock, d) }
	case "iina":
		sock := filepath.Join(dir, "s")
		cmd = exec.Command(pl.path, iinaArgs(q.Items[q.Index], sock)...)
		track = func(d <-chan struct{}) { s.trackMPV(sock, d) }
	case "vlc":
		port, err := freePort()
		if err != nil {
			return nil, err
		}
		pass := randomToken()
		cmd = exec.Command(pl.path, vlcArgs(q.Items[q.Index], port, pass)...)
		track = func(d <-chan struct{}) { s.trackVLC(port, pass, d) }
	}
	if err := cmd.Start(); err != nil {
		_ = os.RemoveAll(dir)
		return nil, errors.New("Не удалось запустить " + pl.name)
	}
	id := randomToken()[:16]
	p.mu.Lock()
	p.runs[id] = s
	p.mu.Unlock()
	go func() {
		done, tracked, exited := make(chan struct{}), make(chan struct{}), make(chan error, 1)
		began := time.Now()
		go func() { track(done); close(tracked) }()
		go func() { exited <- cmd.Wait() }()
		var err error
		select {
		case err = <-exited:
		case <-tracked: // IINA stays open after its video window is closed; the lost socket tells us
			if pl.id != "iina" {
				err = <-exited
			}
		}
		close(done)
		<-tracked
		_ = os.RemoveAll(dir)
		s.mu.Lock()
		if err != nil && !s.st.Tracked && time.Since(began) < 5*time.Second {
			s.st.Error = pl.name + " закрылся с ошибкой"
			log.Printf("%s: %v", pl.id, err)
		}
		if s.eof || (s.st.Duration > 0 && s.st.Position > s.st.Duration*0.97) {
			s.st.Ended = true
		}
		s.st.Closed = true
		s.mu.Unlock()
	}()
	return map[string]any{"id": id, "playlist": pl.id == "mpv"}, nil
}

func secs(f float64) string { return strconv.FormatFloat(f, 'f', 1, 64) }

func mpvArgs(q playRequest, sock string) []string {
	a := []string{"--force-window=immediate", "--input-ipc-server=" + sock, "--playlist-start=" + strconv.Itoa(q.Index), "--cache=yes", "--demuxer-max-bytes=300MiB", "--alang=ru,rus", "--no-resume-playback",
		"--osd-on-seek=msg-bar", "--osd-status-msg=${time-pos} / ${duration} · осталось ${playtime-remaining}"} // chapters come from the file itself
	for _, i := range q.Items { // --{ … --} keeps the options with one file
		a = append(a, "--{", "--force-media-title="+i.Title)
		if i.StartAt > 0 {
			a = append(a, "--start="+secs(i.StartAt))
		}
		a = append(a, i.URL, "--}")
	}
	return a
}

func iinaArgs(i playItem, sock string) []string {
	a := []string{"--no-stdin", "--keep-running", "--mpv-input-ipc-server=" + sock, "--mpv-force-media-title=" + i.Title}
	if i.StartAt > 0 {
		a = append(a, "--mpv-start="+secs(i.StartAt))
	}
	return append(a, i.URL)
}

func vlcArgs(i playItem, port int, pass string) []string {
	a := []string{"--extraintf=http", "--http-host=127.0.0.1", "--http-port=" + strconv.Itoa(port), "--http-password=" + pass, "--play-and-exit", "--no-qt-privacy-ask", i.URL, ":meta-title=" + i.Title}
	if i.StartAt > 0 {
		a = append(a, ":start-time="+secs(i.StartAt))
	}
	return a
}

func freePort() (int, error) {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

// trackMPV follows mpv (or IINA, which embeds it) through the JSON IPC socket.
func (s *session) trackMPV(sock string, done <-chan struct{}) {
	var c net.Conn
	for i := 0; ; i++ {
		var err error
		if c, err = net.Dial("unix", sock); err == nil {
			break
		}
		select {
		case <-done:
			return
		case <-time.After(300 * time.Millisecond):
		}
	}
	defer c.Close()
	go func() { <-done; _ = c.SetReadDeadline(time.Now().Add(500 * time.Millisecond)) }()
	for i, p := range []string{"time-pos", "duration", "playlist-pos"} {
		fmt.Fprintf(c, `{"command":["observe_property",%d,"%s"]}`+"\n", i+1, p)
	}
	r := bufio.NewScanner(c)
	r.Buffer(make([]byte, 64<<10), 4<<20)
	for r.Scan() {
		var m struct {
			Event, Name, Reason string
			Data                any
		}
		if json.Unmarshal(r.Bytes(), &m) != nil {
			continue
		}
		s.mpvEvent(m.Event, m.Name, m.Reason, m.Data)
	}
}

func (s *session) mpvEvent(event, name, reason string, data any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch event {
	case "property-change":
		v, ok := data.(float64)
		if !ok {
			return
		}
		switch name {
		case "time-pos":
			s.st.Position, s.st.Tracked = v, true
			s.eof = false
		case "duration":
			s.st.Duration = v
		case "playlist-pos":
			if int(v) >= 0 && int(v) != s.st.Index {
				s.st.Index, s.st.Position, s.st.Duration = int(v), 0, 0
			}
		}
	case "end-file":
		if reason == "eof" {
			s.eof = true
		}
		if reason == "error" {
			s.st.Error = "Плеер не смог открыть видео. Проверьте TorrServer и раздачу"
		}
	case "file-loaded":
		s.eof, s.st.Error = false, ""
	}
}

// trackVLC polls VLC's own web interface, bound to loopback with a random password.
func (s *session) trackVLC(port int, pass string, done <-chan struct{}) {
	c := http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{Proxy: nil}}
	for {
		select {
		case <-done:
			return
		case <-time.After(time.Second):
		}
		req, _ := http.NewRequest("GET", fmt.Sprintf("http://127.0.0.1:%d/requests/status.json", port), nil)
		req.SetBasicAuth("", pass)
		r, err := c.Do(req)
		if err != nil {
			continue
		}
		var v struct {
			Length, Position float64
			State            string
		}
		err = json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&v)
		r.Body.Close()
		if err != nil || r.StatusCode != 200 || v.Length <= 0 || v.State == "stopped" {
			continue
		}
		s.mu.Lock()
		s.st.Duration, s.st.Position, s.st.Tracked = v.Length, v.Position*v.Length, true
		s.mu.Unlock()
	}
}
