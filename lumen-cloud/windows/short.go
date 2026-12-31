package main

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"regexp"
	"time"
)

var shortPattern = regexp.MustCompile("^[0-9]{6}$")

// A PIN registers a pending request only. The one-use invitation is delivered
// to this temporary key after an already paired device approves its fingerprint.
func link(site, code string, show func(string)) (session, error) {
	if codePattern.MatchString(code) {
		return claim(site, code)
	}
	if !shortPattern.MatchString(code) {
		return session{}, errCode
	}
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return session{}, errFormat
	}
	spki, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return session{}, errFormat
	}
	publicKey := base64.RawURLEncoding.EncodeToString(spki)
	remote := session{Site: site}
	var answer struct{ Pending bool }
	err = remote.request("request", map[string]string{"pinHash": proof("pin", code), "publicKey": publicKey, "client": "windows"}, &answer)
	if err != nil {
		return session{}, err
	}
	if !answer.Pending {
		return session{}, errFormat
	}
	check := digest("check", publicKey)
	show(fmt.Sprintf("%04d", binary.BigEndian.Uint32(check[:4])%10000))
	deadline := time.Now().Add(3 * time.Minute)
	for time.Now().Before(deadline) {
		time.Sleep(1500 * time.Millisecond)
		var reply struct{ Sealed string }
		err = remote.request("wait", map[string]string{"publicKey": publicKey}, &reply)
		if errors.Is(err, errNetwork) {
			continue
		}
		if err != nil {
			return session{}, err
		}
		if reply.Sealed == "" {
			continue
		}
		ciphertext, err := base64.RawURLEncoding.DecodeString(reply.Sealed)
		if err != nil {
			return session{}, errFormat
		}
		raw, err := rsa.DecryptOAEP(sha256.New(), rand.Reader, key, ciphertext, nil)
		if err != nil || !codePattern.Match(raw) {
			return session{}, errFormat
		}
		return claim(site, string(raw))
	}
	return session{}, errExpired
}
