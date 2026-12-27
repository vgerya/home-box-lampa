package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"
)

// A network scan sends dozens of requests to silent addresses. They must not hold back other requests of the page.
func TestWindowAnswersShareOneStream(t *testing.T) {
	var cancelled atomic.Int32
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/slow" {
			select {
			case <-r.Context().Done():
				cancelled.Add(1)
			case <-time.After(4 * time.Second):
			}
			return
		}
		fmt.Fprint(w, "привет\nмир")
	}))
	defer up.Close()
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	s := newServer(fstest.MapFS{}, port, tok)
	srv := &http.Server{Handler: s.handler()}
	go func() { _ = srv.Serve(l) }()
	defer srv.Close()
	base := fmt.Sprintf("http://127.0.0.1:%d", port)
	post := func(path string, v any) *http.Response {
		b, _ := json.Marshal(v)
		r, _ := http.NewRequest("POST", base+"/api/"+path, bytes.NewReader(b))
		r.Header.Set("Origin", base)
		r.Header.Set("X-HomeBox-Token", tok)
		x, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		return x
	}
	stream := post("alive", map[string]any{"win": "w1"})
	defer stream.Body.Close()
	in := bufio.NewReader(stream.Body)
	if line, _ := in.ReadString('\n'); line != "\n" {
		t.Fatalf("first line %q", line)
	}
	start := func(id int, path string) {
		x := post("http/start", map[string]any{"win": "w1", "id": id, "url": up.URL + path, "method": "GET", "timeoutMs": 3000})
		_, _ = io.Copy(io.Discard, x.Body)
		x.Body.Close()
		if x.StatusCode != 200 {
			t.Fatal("start", x.StatusCode)
		}
	}
	for i := 1; i <= 60; i++ {
		start(i, "/slow")
	}
	began := time.Now()
	start(99, "/fast")
	line, _ := in.ReadString('\n')
	var m struct {
		ID  int
		Res httpOut
	}
	if json.Unmarshal([]byte(line), &m) != nil || m.ID != 99 || m.Res.Text != "привет\nмир" || time.Since(began) > time.Second {
		t.Fatalf("%q after %v", line, time.Since(began))
	}
	post("http/cancel", map[string]any{"win": "w1", "id": 5}).Body.Close()
	for i := 0; i < 50 && cancelled.Load() == 0; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if cancelled.Load() != 1 {
		t.Error("cancel did not stop exactly one request:", cancelled.Load())
	}
	if x := post("http/start", map[string]any{"win": "gone", "id": 1, "url": up.URL}); x.StatusCode != 422 {
		t.Error("unknown window:", x.StatusCode)
	}
}

// Prowlarr's key travels in X-Api-Key. A redirect must not carry it to another host.
func TestProxyKeepsApiKeyAtHome(t *testing.T) {
	var got string
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { got = "seen:" + r.Header.Get("X-Api-Key") }))
	defer other.Close()
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Api-Key") != "k" {
			t.Error("the first host needs the key")
		}
		http.Redirect(w, r, other.URL, http.StatusFound)
	}))
	defer first.Close()
	_, h := app(t)
	b, _ := json.Marshal(map[string]any{"url": first.URL, "headers": map[string]string{"X-Api-Key": "k"}})
	call(h, "POST", "/api/http", "127.0.0.1:48620", "http://127.0.0.1:48620", tok, string(b))
	if got != "seen:" {
		t.Errorf("other host got %q", got)
	}
}
