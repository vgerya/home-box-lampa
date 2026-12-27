// Home Box Lampa for macOS: a small local web server that shows the bundled UI in a browser app window.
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
	"os/exec"
	"path/filepath"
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
		if alreadyRunning(p) {
			return nil, p, errRunning
		}
	}
	return nil, 0, last
}

var errRunning = errors.New("already running")

func alreadyRunning(port int) bool {
	c := http.Client{Timeout: 700 * time.Millisecond, Transport: &http.Transport{Proxy: nil}}
	r, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/homebox-mac", port))
	if err != nil {
		return false
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 64))
	return r.StatusCode == 200 && string(b) == "homebox-mac"
}

// openWindow prefers a Chromium browser in app mode, otherwise the default browser.
func openWindow(url string) {
	home, _ := os.UserHomeDir()
	for _, name := range []string{"Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium", "Vivaldi"} {
		for _, dir := range []string{"/Applications", filepath.Join(home, "Applications")} {
			app := filepath.Join(dir, name+".app")
			if _, err := os.Stat(app); err != nil {
				continue
			}
			if exec.Command("/usr/bin/open", "-n", "-a", app, "--args", "--app="+url, "--window-size=1360,860").Run() == nil {
				return
			}
		}
	}
	openURL(url)
}

func openURL(url string) { _ = exec.Command(opener(), url).Run() }

func opener() string {
	if _, err := os.Stat("/usr/bin/open"); err == nil {
		return "/usr/bin/open"
	}
	return "xdg-open"
}

func setupLog() {
	home, err := os.UserHomeDir()
	if err != nil {
		return
	}
	dir := filepath.Join(home, "Library", "Logs")
	if _, err := os.Stat(dir); err != nil {
		return
	}
	if f, err := os.OpenFile(filepath.Join(dir, "HomeBoxLampa.log"), os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600); err == nil {
		log.SetOutput(f)
	}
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
