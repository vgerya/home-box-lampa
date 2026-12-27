package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const pairPort, pairTTL, pairTries = 8097, 5 * time.Minute, 5

// pairing hands the settings to a TV or phone once, after it sends the code shown on this Mac.
type pairing struct {
	name string
	addr string // tests use a loopback port
	mu   sync.Mutex
	cur  *pairSession
}
type pairSession struct {
	code, payload string
	expires       time.Time
	wrong         int
	srv           *http.Server
	timer         *time.Timer
}
type pairInfo struct {
	Code      string `json:"code"`
	ExpiresAt int64  `json:"expiresAt"`
}

func newPairing(name string) *pairing {
	return &pairing{name: name, addr: fmt.Sprintf("0.0.0.0:%d", pairPort)}
}

func newCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n), nil
}

func (p *pairing) Start(payload string) (pairInfo, error) {
	p.Stop()
	p.mu.Lock()
	defer p.mu.Unlock()
	code, err := newCode()
	if err != nil {
		return pairInfo{}, err
	}
	var l net.Listener
	for i := 0; i < 5; i++ { // the previous session may still be letting the port go
		if l, err = net.Listen("tcp4", p.addr); err == nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if err != nil {
		return pairInfo{}, errors.New("Порт 8097 занят другой программой. Закройте её и попробуйте снова, либо перенесите настройки файлом")
	}
	s := &pairSession{code: code, payload: payload, expires: time.Now().Add(pairTTL)}
	s.srv = &http.Server{Handler: p.handler(s), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 20 * time.Second, MaxHeaderBytes: 16 << 10}
	s.timer = time.AfterFunc(pairTTL, func() { p.end(s) })
	p.cur = s
	go func() { _ = s.srv.Serve(l) }()
	return pairInfo{Code: code, ExpiresAt: s.expires.UnixMilli()}, nil
}

func (p *pairing) Stop() {
	p.mu.Lock()
	s := p.cur
	p.mu.Unlock()
	if s != nil {
		p.end(s)
	}
}

func (p *pairing) end(s *pairSession) {
	p.mu.Lock()
	if p.cur == s {
		p.cur = nil
	}
	s.payload = ""
	p.mu.Unlock()
	s.timer.Stop()
	ctx, c := context.WithTimeout(context.Background(), 3*time.Second)
	defer c()
	if s.srv.Shutdown(ctx) != nil {
		_ = s.srv.Close()
	}
}

func (p *pairing) handler(s *pairSession) http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("/homebox/hello", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			fail(w, 405, "GET")
			return
		}
		reply(w, 200, map[string]string{"app": "homebox", "name": p.name})
	})
	m.HandleFunc("/homebox/pair", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			fail(w, 405, "POST")
			return
		}
		var q struct{ Code string }
		if json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&q) != nil {
			fail(w, 400, "Неверный запрос")
			return
		}
		p.mu.Lock()
		if p.cur != s || time.Now().After(s.expires) || s.payload == "" {
			p.mu.Unlock()
			fail(w, 410, "Код больше не действует. Создайте новый на Mac")
			return
		}
		if subtle.ConstantTimeCompare([]byte(q.Code), []byte(s.code)) != 1 {
			s.wrong++
			left := pairTries - s.wrong
			p.mu.Unlock()
			if left <= 0 {
				go p.end(s)
				fail(w, 410, "Слишком много неверных попыток. Создайте новый код на Mac")
				return
			}
			reply(w, 403, map[string]any{"error": "Неверный код", "left": left})
			return
		}
		payload := s.payload
		s.payload = "" // single use
		p.mu.Unlock()
		reply(w, 200, map[string]string{"payload": payload})
		go p.end(s)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Only devices in the home network, only by IP address (a web page cannot rebind a name to us).
		ip, _, _ := net.SplitHostPort(r.RemoteAddr)
		a := net.ParseIP(ip)
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		if a == nil || !(a.IsPrivate() || a.IsLoopback() || a.IsLinkLocalUnicast()) || net.ParseIP(host) == nil || foreignSite(r.Header.Get("Origin")) {
			fail(w, 403, "Запрос отклонён")
			return
		}
		m.ServeHTTP(w, r)
	})
}

// Our own shells send no Origin, "null", "file://" or the app origin; ordinary web pages send http(s)://site.
func foreignSite(o string) bool {
	return strings.HasPrefix(o, "http") && o != "https://appassets.androidplatform.net"
}
