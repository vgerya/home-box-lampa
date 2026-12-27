//go:build !windows

package main

import (
	"log"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

const (
	osName     = "mac"
	thisDevice = "Mac" // "…на этом Mac"
)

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

// reveal shows the file in Finder.
func reveal(p string) error { return exec.Command(opener(), "-R", p).Run() }

// fileRoots are the places local videos may come from: the home folder and external disks.
func fileRoots() []string {
	home, _ := os.UserHomeDir()
	return []string{home, "/Volumes"}
}

// localPath turns the path of a file:// link into a path on this machine.
func localPath(p string) string { return p }

// fileURL is how a player is given a local file.
func fileURL(p string) string { return (&url.URL{Scheme: "file", Path: p}).String() }

// ---- players ----

func prepare(*exec.Cmd) {}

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

// ipcPath is the mpv control socket, inside a private directory.
func ipcPath(dir string) string { return filepath.Join(dir, "s") }

func dialIPC(path string) (ipcConn, error) { return net.DialTimeout("unix", path, 2*time.Second) }
