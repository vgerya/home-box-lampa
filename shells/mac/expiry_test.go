package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// The code lives five minutes even if the clock ran while the Mac slept and the timer came late.
func TestPairExpires(t *testing.T) {
	p := newPairing("Mac")
	p.addr = "127.0.0.1:0"
	info, err := p.Start(`{"a":1}`)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Stop()
	if d := time.Until(time.UnixMilli(info.ExpiresAt)); d < 299*time.Second || d > 300*time.Second {
		t.Fatal("lifetime", d)
	}
	p.mu.Lock()
	s := p.cur
	s.expires = time.Now().Add(-time.Second)
	p.mu.Unlock()
	r := httptest.NewRequest(http.MethodPost, "/homebox/pair", strings.NewReader(`{"code":"`+info.Code+`"}`))
	r.Host, r.RemoteAddr = "127.0.0.1", "127.0.0.1:5"
	w := httptest.NewRecorder()
	s.srv.Handler.ServeHTTP(w, r)
	if w.Code != http.StatusGone || strings.Contains(w.Body.String(), "payload") {
		t.Fatal(w.Code, w.Body.String())
	}
}
