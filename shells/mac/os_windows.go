//go:build windows

package main

import (
	"log"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

const (
	osName     = "windows"
	thisDevice = "компьютере"
)

// createNoWindow starts console programs without a console window; GUI programs ignore it.
const createNoWindow = 0x08000000

func env(k string) string { return os.Getenv(k) }

// firstFile returns the first path that is an existing regular file.
func firstFile(paths ...string) string {
	for _, p := range paths {
		if p == "" || !filepath.IsAbs(p) {
			continue
		}
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return ""
}

func under(base string, rel ...string) string {
	if base == "" {
		return ""
	}
	return filepath.Join(append([]string{base}, rel...)...)
}

// openWindow prefers Edge (always installed) or Chrome in app mode, otherwise the default browser.
func openWindow(url string) {
	pf, pf86, local := env("ProgramFiles"), env("ProgramFiles(x86)"), env("LocalAppData")
	edge := []string{"Microsoft", "Edge", "Application", "msedge.exe"}
	chrome := []string{"Google", "Chrome", "Application", "chrome.exe"}
	browser := firstFile(under(pf86, edge...), under(pf, edge...), under(local, edge...),
		under(pf, chrome...), under(pf86, chrome...), under(local, chrome...))
	if browser != "" {
		c := exec.Command(browser, "--app="+url, "--window-size=1360,860")
		if c.Start() == nil {
			_ = c.Process.Release()
			return
		}
	}
	openURL(url)
}

// openURL hands a web or magnet link to its default program. rundll32 does not parse & and ^ like cmd does.
func openURL(u string) {
	c := exec.Command(filepath.Join(sysDir(), "rundll32.exe"), "url.dll,FileProtocolHandler", u)
	if c.Run() == nil {
		return
	}
	c = exec.Command(filepath.Join(sysDir(), "cmd.exe"), "/c", "start", "", strings.NewReplacer("^", "^^", "&", "^&", "|", "^|", "<", "^<", ">", "^>").Replace(u))
	prepare(c)
	_ = c.Run()
}

func sysDir() string {
	if r := env("SystemRoot"); r != "" {
		return filepath.Join(r, "System32")
	}
	return `C:\Windows\System32`
}

func setupLog() {
	base := env("LocalAppData")
	if base == "" {
		return
	}
	dir := filepath.Join(base, "HomeBoxLampa")
	if os.MkdirAll(dir, 0o700) != nil {
		return
	}
	if f, err := os.OpenFile(filepath.Join(dir, "HomeBoxLampa.log"), os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600); err == nil {
		log.SetOutput(f)
	}
}

// reveal selects the file in Explorer. Explorer wants /select,"path" as one raw piece of the command line
// and returns 1 even when it worked, so the exit code is not checked.
func reveal(p string) error {
	if strings.ContainsRune(p, '"') {
		return nil
	}
	c := exec.Command(filepath.Join(filepath.Dir(sysDir()), "explorer.exe"))
	c.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + p + `"`}
	if err := c.Start(); err != nil {
		return err
	}
	go func() { _ = c.Wait() }()
	return nil
}

// fileRoots are the home folder and every drive except the system one (C:\Windows and Program Files stay closed).
func fileRoots() []string {
	home, _ := os.UserHomeDir()
	roots := []string{home}
	sys := strings.ToUpper(filepath.VolumeName(env("SystemRoot")))
	if sys == "" {
		sys = "C:"
	}
	for d := 'A'; d <= 'Z'; d++ {
		v := string(d) + ":"
		if v == sys {
			continue
		}
		if st, err := os.Stat(v + `\`); err == nil && st.IsDir() {
			roots = append(roots, v+`\`)
		}
	}
	return roots
}

// localPath turns /C:/Users/… from a file:// link (or C:/Users/…) into C:\Users\…
func localPath(p string) string {
	if len(p) >= 3 && p[0] == '/' && p[2] == ':' {
		p = p[1:]
	}
	return filepath.FromSlash(p)
}

// fileURL gives the players file:///C:/… links.
func fileURL(p string) string {
	return (&url.URL{Scheme: "file", Path: "/" + filepath.ToSlash(p)}).String()
}

// ---- players ----

func detectPlayers() []player {
	pf, pf86, local, home := env("ProgramFiles"), env("ProgramFiles(x86)"), env("LocalAppData"), env("USERPROFILE")
	out := []player{}
	mpv := firstFile(under(home, "scoop", "apps", "mpv", "current", "mpv.exe"), under(home, "scoop", "shims", "mpv.exe"),
		under(env("ChocolateyInstall"), "bin", "mpv.exe"), under(env("ProgramData"), "chocolatey", "bin", "mpv.exe"),
		under(pf, "mpv", "mpv.exe"), under(local, "Programs", "mpv", "mpv.exe"), under(pf, "MPV Player", "mpv.exe"))
	if mpv == "" {
		mpv, _ = exec.LookPath("mpv.exe")
	}
	if mpv != "" {
		out = append(out, player{"mpv", "mpv", mpv})
	}
	vlc := firstFile(under(pf, "VideoLAN", "VLC", "vlc.exe"), under(pf86, "VideoLAN", "VLC", "vlc.exe"))
	if vlc == "" {
		vlc, _ = exec.LookPath("vlc.exe")
	}
	if vlc != "" {
		out = append(out, player{"vlc", "VLC", vlc})
	}
	return out
}

// ipcPath is a named pipe with a random name: mpv creates it, we connect to it.
func ipcPath(string) string { return `\\.\pipe\homebox-` + randomToken()[:20] }

// dialIPC opens the client end of mpv's pipe. os.File works for named pipes; closing it cancels a pending read.
func dialIPC(path string) (ipcConn, error) {
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return nil, err
	}
	return f, nil
}

// prepare keeps a console player (a scoop shim, mpv.com) from opening a black console window next to the video.
func prepare(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: createNoWindow} }
