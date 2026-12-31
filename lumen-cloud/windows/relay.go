// The receiver implements the same wire format as src/relay/protocol.ts.
// It never needs a board, an Android installation or access to clipboard data.
package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Optional at build time. An unpinned build accepts a host field or a full invite.
var defaultSite, previousSite string
var sitePattern = regexp.MustCompile("^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.){2}workers\\.dev$")
var seedPattern = regexp.MustCompile("^[a-zA-Z0-9_-]{43}$")
var codePattern = regexp.MustCompile("^[23456789A-HJ-NP-Z]{20}$")
var idPattern = regexp.MustCompile("^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$")
var (
	errBusy    = errors.New("剪贴板暂时被占用")
	errFormat  = errors.New("无法识别快传，请在网页检查")
	errCode    = errors.New("请输入有效的连接码或连接链接")
	errExpired = errors.New("连接码已失效，请生成新码")
	errAuth    = errors.New("凭据已失效，请断开后重新连接")
	errNetwork = errors.New("暂时无法连接")
)

func validSite(site string) bool {
	return sitePattern.MatchString(site) && (defaultSite == "" || site == defaultSite || site == previousSite)
}

func invitation(value, address string) (site, code string, err error) {
	site, code = defaultSite, strings.TrimSpace(value)
	if site == "" {
		site = strings.TrimSuffix(strings.TrimSpace(address), "/")
	}
	if origin, raw, ok := strings.Cut(code, "/#pair="); ok {
		site, code = origin, raw
	}
	code = strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '-' {
			return -1
		}
		return unicode.ToUpper(r)
	}, code)
	if !validSite(site) || (!codePattern.MatchString(code) && !shortPattern.MatchString(code)) {
		return "", "", errCode
	}
	return site, code, nil
}

func digest(purpose, value string) [32]byte {
	return sha256.Sum256([]byte("lumen-" + purpose + "-v1:" + value))
}

func proof(purpose, value string) string {
	sum := digest(purpose, value)
	return hex.EncodeToString(sum[:])
}

func openBox(purpose, key, ad, box string) (string, error) {
	raw, err := base64.RawURLEncoding.DecodeString(box)
	if err != nil || len(raw) < 28 {
		return "", errFormat
	}
	k := digest(purpose, key)
	block, err := aes.NewCipher(k[:])
	if err != nil {
		return "", errFormat
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return "", errFormat
	}
	text, err := aead.Open(nil, raw[:12], raw[12:], []byte(ad))
	if err != nil || !utf8.Valid(text) || len(text) > 24576 {
		return "", errFormat
	}
	return string(text), nil
}

// One send keeps the phone's selection order. Multiple sends are numbered
// separately in order of arrival, matching Lumen on Mac.
func organize(parts []string) (string, error) {
	if len(parts) < 1 || len(parts) > 50 {
		return "", errFormat
	}
	digits := []rune("零一二三四五六七八九")
	lines := make([]string, len(parts))
	for i, part := range parts {
		if strings.TrimSpace(part) == "" || strings.ContainsRune(part, 0) {
			return "", errFormat
		}
		if len(parts) == 1 {
			return part, nil
		}
		n := i + 1
		count := ""
		if n >= 20 {
			count += string(digits[n/10])
		}
		if n >= 10 {
			count += "十"
		}
		if n%10 != 0 {
			count += string(digits[n%10])
		}
		lines[i] = "第" + count + "点：" + part
	}
	return strings.Join(lines, "\n\n"), nil
}

type session struct {
	Site, Seed string
	Cursor     int64 // -1 means establish a baseline without replaying history
	Paused     bool
	Receipts   []string // IDs only, for retrying a lost /copied response
}
type row struct {
	ID, Body string
	Seq      int64
}
type page struct {
	Version int64
	Notes   []row
}
type delivery struct {
	version, cursor int64
	ids             []string
	text            string
	skipped         int
}

var client = &http.Client{
	Timeout:       12 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func windowsText(text string) string {
	return strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\n", "\r\n")
}

func (s session) request(path string, payload any, out any) error {
	method := http.MethodGet
	var data []byte
	if payload != nil {
		method = http.MethodPost
		var err error
		data, err = json.Marshal(payload)
		if err != nil {
			return errFormat
		}
	}
	req, err := http.NewRequest(method, s.Site+"/api/"+path, bytes.NewReader(data))
	if err != nil {
		return errNetwork
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if s.Seed != "" {
		req.Header.Set("Authorization", "Bearer "+proof("auth", s.Seed))
	}
	res, err := client.Do(req)
	if err != nil {
		return errNetwork
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 204:
		if path == "wait" || strings.HasPrefix(path, "notes?v=") {
			return nil
		}
		return errFormat
	case 401:
		return errAuth
	case 404:
		if path == "request" {
			return errors.New("数字不匹配或已使用，请重新生成连接码")
		}
		if path == "wait" {
			return errors.New("请求已取消或过期，请重新生成连接码")
		}
		if path == "claim" {
			return errExpired
		}
		return errNetwork
	case 200:
	default:
		return errNetwork
	}
	buf, err := io.ReadAll(io.LimitReader(res.Body, 5<<20+1))
	if err != nil || len(buf) > 5<<20 {
		return errNetwork
	}
	if json.Unmarshal(buf, out) != nil {
		return errFormat
	}
	return nil
}

func claim(site, code string) (session, error) {
	s := session{Site: site, Cursor: -1}
	p := proof("claim", code)
	var response struct{ Box string }
	if err := s.request("claim", map[string]string{"proof": p}, &response); err != nil {
		return session{}, err
	}
	seed, err := openBox("pair", code, p, response.Box)
	if err != nil || !seedPattern.MatchString(seed) {
		return session{}, errCode
	}
	s.Seed = seed
	return s, nil
}

func (s session) receive(version int64, continuous, manual bool) (delivery, error) {
	if manual {
		version = -1
	}
	var p *page
	if err := s.request("notes?v="+strconv.FormatInt(version, 10), nil, &p); err != nil {
		return delivery{}, err
	}
	if p == nil {
		if version < 0 {
			return delivery{}, errFormat
		}
		return delivery{cursor: s.Cursor, version: version}, nil
	}
	if p.Version < 0 || p.Notes == nil || len(p.Notes) > 128 {
		return delivery{}, errFormat
	}
	d := delivery{cursor: max(s.Cursor, 0), version: p.Version}
	var incoming []row
	last := int64(0)
	// Worker returns most recent first. Reject unexpected order instead of
	// advancing the cursor past a message that we didn't actually receive.
	for _, r := range p.Notes {
		if !idPattern.MatchString(r.ID) || r.Seq <= 0 || (last > 0 && r.Seq >= last) {
			return delivery{}, errFormat
		}
		last = r.Seq
		d.cursor = max(d.cursor, r.Seq)
		if (manual && len(incoming) == 0) || (!manual && s.Cursor >= 0 && r.Seq > s.Cursor) {
			incoming = append(incoming, r)
		}
	}
	if len(incoming) == 0 {
		return d, nil
	}
	if len(incoming) > 50 || (!continuous && len(incoming) > 1) {
		d.skipped = len(incoming)
		return d, nil
	}
	slices.Reverse(incoming)
	texts := make([]string, 0, len(incoming))
	for _, r := range incoming {
		plain, err := openBox("note", s.Seed, "note:"+r.ID, r.Body)
		if err != nil {
			return delivery{}, errFormat
		}
		var note struct {
			V     int
			From  *string
			Parts []string
		}
		if json.Unmarshal([]byte(plain), &note) != nil || note.V != 1 || note.From == nil {
			return delivery{}, errFormat
		}
		text, err := organize(note.Parts)
		if err != nil {
			return delivery{}, err
		}
		texts = append(texts, text)
		d.ids = append(d.ids, r.ID)
	}
	text, err := organize(texts)
	d.text = text
	return d, err
}

func (s session) confirm() error {
	if len(s.Receipts) == 0 {
		return nil
	}
	var ack struct{ Changed *int }
	if err := s.request("copied", map[string][]string{"ids": s.Receipts}, &ack); err != nil {
		return err
	}
	if ack.Changed == nil {
		return errFormat
	}
	return nil
}

// Called only on the message thread. If Windows has the clipboard locked,
// keep the cursor unchanged and fetch again. Never replay just for a lost ack.
func (s *session) apply(d delivery, write func(string) bool) error {
	if d.text != "" {
		if !write(d.text) {
			return errBusy
		}
		for _, id := range d.ids {
			if !slices.Contains(s.Receipts, id) {
				s.Receipts = append(s.Receipts, id)
			}
		}
		if len(s.Receipts) > 128 {
			s.Receipts = s.Receipts[len(s.Receipts)-128:]
		}
	}
	s.Cursor = d.cursor
	return nil
}
