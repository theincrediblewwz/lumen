package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

func TestInvitation(t *testing.T) {
	saved, old := defaultSite, previousSite
	defer func() { defaultSite = saved; previousSite = old }()
	defaultSite, previousSite = "https://short.example.workers.dev", "https://old.example.workers.dev"
	code := "ABCD2345EFGHJKLMNPQR"
	for _, v := range []string{"abcd-2345 efgh jklm npqr", defaultSite + "/#pair=" + code, previousSite + "/#pair=" + code} {
		if _, got, err := invitation(v, ""); err != nil || got != code {
			t.Error("valid invitation was rejected")
		}
	}
	for _, v := range []string{"http://short.example.workers.dev", "https://unrelated.example.workers.dev", defaultSite + "?bad", "https://name@short.example.workers.dev", defaultSite + ":445", defaultSite + "/path"} {
		if _, _, err := invitation(v+"/#pair="+code, ""); err == nil {
			t.Error("unexpected destination accepted")
		}
	}
	if _, digits, err := invitation("019 572", ""); err != nil || digits != "019572" {
		t.Error("PIN input rejected")
	}
	defaultSite = ""
	if site, _, err := invitation("000001", previousSite+"/"); err != nil || site != previousSite {
		t.Error("missing server field")
	}
	if _, _, err := invitation("000001", "https://name@bad.example.workers.dev"); err == nil {
		t.Error("bad origin accepted")
	}
	if _, _, err := invitation(code, ""); err == nil {
		t.Error("generic build must require a URL")
	}
	if _, _, err := invitation(previousSite+"/#pair="+code, ""); err != nil {
		t.Error(err)
	}
}

func TestClipboardLines(t *testing.T) {
	if windowsText("甲\n\n乙\r\n🚀\n") != "甲\r\n\r\n乙\r\n🚀\r\n" {
		t.Error("lost line breaks")
	}
}

func TestNumbering(t *testing.T) {
	single := " 🤍\n\nline 2\n"
	if v, err := organize([]string{single}); err != nil || v != single {
		t.Fatal("modified single message")
	}
	if v, err := organize(strings.Split(strings.Repeat("x", 50), "")); err != nil || !strings.Contains(v, "第十点：x\n\n第十一点：x") || !strings.HasSuffix(v, "第五十点：x") {
		t.Fatal("wrong order")
	}
	for _, v := range [][]string{nil, {" "}, {"cut\x00off"}, strings.Split(strings.Repeat("a", 51), "")} {
		if _, err := organize(v); err == nil {
			t.Fatal("invalid parcel accepted")
		}
	}
}

func TestNeverFollowRedirect(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("followed redirect") }))
	defer target.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL, http.StatusTemporaryRedirect)
	}))
	defer server.Close()
	if _, err := (session{Site: server.URL, Seed: "test"}).receive(2, true, false); !errors.Is(err, errNetwork) {
		t.Fatal("expected network failure")
	}
}

func TestClipboardBusyAndLostReceipt(t *testing.T) {
	s := session{Cursor: 1}
	d := delivery{cursor: 2, ids: []string{"a"}, text: "hello"}
	if s.apply(d, func(string) bool { return false }) == nil || s.Cursor != 1 || len(s.Receipts) > 0 {
		t.Fatal("advanced before copy")
	}
	if s.apply(d, func(text string) bool { return text == "hello" }) != nil || s.Cursor != 2 || !slices.Equal(s.Receipts, d.ids) {
		t.Fatal("copy failed")
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) }))
	defer srv.Close()
	s.Site = srv.URL
	if s.confirm() == nil || s.Cursor != 2 || len(s.Receipts) != 1 {
		t.Fatal("lost receipt would replay or forget a copy")
	}
	buf, _ := json.Marshal(s)
	if strings.Contains(string(buf), "hello") {
		t.Fatal("message persisted")
	}
}

func TestWorker(t *testing.T) {
	fixture := os.Getenv("LUMEN_SYNTHETIC")
	if fixture == "" {
		t.Skip("run npm run test:windows to start an isolated Worker")
	}
	var f struct {
		Site, Code string
		Packets    []map[string]string
	}
	if json.Unmarshal([]byte(fixture), &f) != nil || !regexp.MustCompile("^http://127\\.0\\.0\\.1:[0-9]+$").MatchString(f.Site) || len(f.Packets) != 4 {
		t.Fatal("requires a local test Worker")
	}
	s, err := claim(f.Site, f.Code)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = claim(f.Site, f.Code); !errors.Is(err, errExpired) {
		t.Fatal("code was not single-use")
	}
	var written string
	count := 0
	write := func(text string) bool { written = text; count++; return true }
	d, err := s.receive(-1, false, false)
	if err != nil || d.cursor != 1 || s.apply(d, write) != nil || count != 0 {
		t.Fatal("history must never be auto-copied", err)
	}
	var seq [4]int64
	post := func(i int) {
		var ack struct{ Seq int64 }
		if e := s.request("notes", f.Packets[i], &ack); e != nil || ack.Seq <= 1 || (i > 0 && ack.Seq <= seq[i-1]) || (seq[i] != 0 && seq[i] != ack.Seq) {
			t.Fatal("sender receipt mismatch", e)
		}
		seq[i] = ack.Seq
	}
	post(0)
	post(0)
	d, err = s.receive(d.version, true, false)
	if err != nil || s.apply(d, write) != nil || count != 1 || written != "第一点：丙\n\n第二点：甲\n\n保留这一段\n\n第三点：乙" {
		t.Fatal("ordered batch", err)
	}
	if s.confirm() != nil || s.confirm() != nil {
		t.Fatal("receipt not idempotent")
	}
	if _, e := openBox("note", s.Seed, "note:wrong", f.Packets[0]["body"]); e == nil {
		t.Fatal("ID mismatch accepted")
	}
	bytes, _ := json.Marshal(s)
	s = session{}
	if json.Unmarshal(bytes, &s) != nil {
		t.Fatal("reload")
	}
	d, err = s.receive(-1, false, false)
	if err != nil || s.apply(d, write) != nil || count != 1 {
		t.Fatal("replayed on restart")
	}
	post(1)
	post(2)
	d, err = s.receive(d.version, true, false)
	if err != nil || s.apply(d, write) != nil || count != 2 || written != "第一点： A 🚀\n\n\n第二点：B" {
		t.Fatal("arrival order", err)
	}
	v := d.version
	d, err = s.receive(v, true, false)
	if err != nil || d.version != v || s.apply(d, write) != nil || count != 2 {
		t.Fatal("unchanged poll replays clipboard")
	}
	post(3)
	d, err = s.receive(v, false, false)
	if err != nil || s.apply(d, write) != nil || count != 3 || written != "C" {
		t.Fatal("single new message on reconnect", err)
	}
	s.Cursor = 1
	d, err = s.receive(-1, false, false)
	if err != nil || d.skipped != 4 || s.apply(d, write) != nil || count != 3 {
		t.Fatal("burst on reconnect")
	}
	d, err = s.receive(-1, false, true)
	if err != nil || s.apply(d, write) != nil || count != 4 || written != "C" {
		t.Fatal("manual copy")
	}
}

func TestShortLink(t *testing.T) {
	fixture := os.Getenv("LUMEN_SYNTHETIC")
	if fixture == "" {
		t.Skip("run npm run test:windows to start the approval client")
	}
	var f struct{ Site, Digits string }
	if json.Unmarshal([]byte(fixture), &f) != nil || !regexp.MustCompile("^http://127\\.0\\.0\\.1:[0-9]+$").MatchString(f.Site) || !shortPattern.MatchString(f.Digits) {
		t.Fatal("local approval fixture required")
	}
	s, err := link(f.Site, f.Digits, func(check string) { t.Log("CHECK " + check) })
	if err != nil || s.Cursor != -1 || !seedPattern.MatchString(s.Seed) {
		t.Fatal("short link failed", err)
	}
	if _, err = s.receive(-1, false, false); err != nil {
		t.Fatal("inbox access", err)
	}
}
