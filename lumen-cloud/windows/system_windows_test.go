package main

import (
	"bytes"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// Exercise real DPAPI on Windows. Never open the user's clipboard or profile.
func TestPrivateSession(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("LOCALAPPDATA", dir)
	path, err := stateFile()
	if err != nil || path != filepath.Join(dir, "Lumen", "Relay", "session.dat") {
		t.Fatal("expected isolated storage")
	}
	s := session{Site: "https://test.example.workers.dev", Seed: strings.Repeat("X", 43), Cursor: 42, Paused: true}
	if save(s) != nil {
		t.Fatal("could not save")
	}
	buf, err := os.ReadFile(path)
	if err != nil || bytes.Contains(buf, []byte(s.Seed)) {
		t.Fatal("plaintext in state")
	}
	if got, err := load(); err != nil || !reflect.DeepEqual(s, got) {
		t.Fatal("could not reopen")
	}
	s.Cursor++
	if save(s) != nil {
		t.Fatal("could not replace")
	}
	if got, err := load(); err != nil || got.Cursor != s.Cursor {
		t.Fatal("cursor not updated")
	}
	if save(session{}) != nil {
		t.Fatal("could not disconnect")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("credentials left behind")
	}
}
