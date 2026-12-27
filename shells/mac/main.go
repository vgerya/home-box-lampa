// Home Box Lampa for macOS and Windows: a small local web server that shows the bundled UI in a browser app window.
package main

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

//go:embed all:web
var webFS embed.FS

// The port must stay the same between launches: the browser keeps settings and history per origin.
const basePort, portTries = 48620, 8

func randomToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func listen(from, tries int) (net.Listener, int, error) {
	var last error
	for p := from; p < from+tries; p++ {
		l, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", p))
		if err == nil {
			return l, p, nil
		}
		last = err
		if running, other := alreadyRunning(p); running {
			// An older build is still serving this port: ask it to step aside so the new UI loads, keeping the port (and the settings saved for it).
			if other && handover(p) {
				for i := 0; i < 30; i++ {
					time.Sleep(100 * time.Millisecond)
					if l, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", p)); err == nil {
						return l, p, nil
					}
				}
			}
			return nil, p, errRunning
		}
	}
	return nil, 0, last
}

var errRunning = errors.New("already running")

// build identifies this binary; package.mjs sets it so that every new build replaces a running older one.
var build = "dev"

// handover asks a running instance of another build to quit. Only the old build's own port answers it.
func handover(port int) bool {
	c := http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{Proxy: nil}}
	r, err := c.Post(fmt.Sprintf("http://127.0.0.1:%d/homebox-handover", port), "text/plain", strings.NewReader(build))
	if err != nil {
		return false
	}
	r.Body.Close()
	return r.StatusCode == 200
}

// alreadyRunning reports whether our app serves the port, and whether it is a different build.
func alreadyRunning(port int) (bool, bool) {
	c := http.Client{Timeout: 700 * time.Millisecond, Transport: &http.Transport{Proxy: nil}}
	r, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/homebox-mac", port))
	if err != nil {
		return false, false
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 64))
	ok := r.StatusCode == 200 && string(b) == "homebox-mac"
	return ok, ok && r.Header.Get("X-Homebox-Build") != build
}

func main() {
	noOpen := flag.Bool("no-window", false, "only start the server")
	port := flag.Int("port", basePort, "first port to try")
	// Finder may add -psn_… on old systems; ignore anything unknown.
	args := []string{}
	for _, a := range os.Args[1:] {
		if !strings.HasPrefix(a, "-psn_") {
			args = append(args, a)
		}
	}
	_ = flag.CommandLine.Parse(args)
	setupLog()
	l, p, err := listen(*port, portTries)
	url := fmt.Sprintf("http://127.0.0.1:%d/", p)
	if errors.Is(err, errRunning) {
		openWindow(url)
		return
	}
	if err != nil {
		log.Fatal("no free port: ", err)
	}
	if p != *port {
		log.Printf("port %d is busy, using %d: settings saved in the browser belong to the usual port", *port, p)
	}
	web, _ := fs.Sub(webFS, "web")
	s := newServer(web, p, randomToken())
	s.fallback = p != *port
	srv := &http.Server{Handler: s.handler(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-s.quit
		s.pair.Stop()
		ctx, c := context.WithTimeout(context.Background(), time.Second)
		defer c()
		_ = srv.Shutdown(ctx)
		_ = srv.Close()
	}()
	go s.watch(3*time.Minute, 8*time.Second)
	if !*noOpen {
		go openWindow(url)
	}
	if err := srv.Serve(l); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	time.Sleep(200 * time.Millisecond)
}
