package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"unsafe"

	"github.com/lxn/win"
	"golang.org/x/sys/windows"
)

// No connection information next to the portable executable. Protect even
// the delivery cursor with this Windows user's DPAPI key.
func protect(data []byte, enc bool) ([]byte, error) {
	if len(data) == 0 || len(data) > 65536 {
		return nil, errFormat
	}
	input := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var output windows.DataBlob
	var err error
	if enc {
		err = windows.CryptProtectData(&input, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &output)
	} else {
		err = windows.CryptUnprotectData(&input, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &output)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(output.Data)))
	return append([]byte(nil), unsafe.Slice(output.Data, output.Size)...), nil
}

func stateFile() (string, error) {
	local, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(local, "Lumen", "Relay", "session.dat"), nil
}

func load() (session, error) {
	path, err := stateFile()
	if err != nil {
		return session{}, err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return session{}, nil
	}
	if err != nil {
		return session{}, err
	}
	raw, err := protect(data, false)
	if err != nil {
		return session{}, err
	}
	var s session
	if json.Unmarshal(raw, &s) != nil || !validSite(s.Site) || !seedPattern.MatchString(s.Seed) || s.Cursor < -1 || len(s.Receipts) > 128 {
		return session{}, errFormat
	}
	return s, nil
}

func save(s session) error {
	path, err := stateFile()
	if err != nil {
		return err
	}
	if s.Seed == "" {
		err = os.Remove(path)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return err
	}
	data, err := protect(raw, true)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".pending-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	closed := f.Close()
	if err != nil {
		return err
	}
	if closed != nil {
		return closed
	}
	return os.Rename(f.Name(), path)
}

func putClipboard(hwnd win.HWND, text string) bool {
	// Allocate and populate before opening the clipboard. If another program
	// owns the lock leave the old contents alone and retry on the next poll.
	text = windowsText(text)
	u, err := windows.UTF16FromString(text)
	if err != nil || hwnd == 0 {
		return false
	}
	h := win.GlobalAlloc(win.GMEM_MOVEABLE, uintptr(len(u)*2))
	if h == 0 {
		return false
	}
	defer func() {
		if h != 0 {
			win.GlobalFree(h)
		}
	}()
	p := win.GlobalLock(h)
	if p == nil {
		return false
	}
	copy(unsafe.Slice((*uint16)(p), len(u)), u)
	win.GlobalUnlock(h)
	if !win.OpenClipboard(hwnd) {
		return false
	}
	defer win.CloseClipboard()
	if !win.EmptyClipboard() || win.SetClipboardData(win.CF_UNICODETEXT, win.HANDLE(h)) == 0 {
		return false
	}
	h = 0 // Windows now owns the moveable memory.
	return true
}
