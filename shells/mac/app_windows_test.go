//go:build windows

package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsPaths(t *testing.T) {
	if p := localPath("/C:/Users/Ира/Видео/a b.mkv"); p != `C:\Users\Ира\Видео\a b.mkv` {
		t.Fatal(p)
	}
	if u := fileURL(`D:\Фильмы\a b.mkv`); u != "file:///D:/%D0%A4%D0%B8%D0%BB%D1%8C%D0%BC%D1%8B/a%20b.mkv" {
		t.Fatal(u)
	}
	home := t.TempDir()
	film := filepath.Join(home, "film.mkv")
	_ = os.WriteFile(film, nil, 0o600)
	if _, err := revealPath(localPath("/"+filepath.ToSlash(film)), home); err != nil {
		t.Fatal(err)
	}
	for _, r := range fileRoots()[1:] {
		if filepath.VolumeName(r) == filepath.VolumeName(os.Getenv("SystemRoot")) {
			t.Fatal("system drive is open", r)
		}
	}
	if ipcPath("") == ipcPath("") {
		t.Fatal("pipe names must be random")
	}
}
