package staff

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"golang.org/x/crypto/ssh"
	"io"
	"testing"
	"time"
)

func TestOTP(t *testing.T) {
	a := Account{Secret: []byte("12345678901234567890")}
	// RFC 6238, appendix B. Compare the last six digits.
	for _, tc := range []struct {
		ts   int64
		code string
	}{{59, "287082"}, {1111111109, "081804"}, {1234567890, "005924"}} {
		if step, ok := a.Match(tc.code, time.Unix(tc.ts, 0)); !ok || step != tc.ts/30 {
			t.Fatal("wrong TOTP counter")
		}
	}
	if _, ok := a.Match("287082", time.Unix(150, 0)); ok {
		t.Fatal("expired code accepted")
	}
}
func TestEnroll(t *testing.T) {
	d := Directory(t.TempDir())
	pk, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	key, err := ssh.NewPublicKey(pk)
	if err != nil {
		t.Fatal(err)
	}
	add := func(name, role string) error {
		return d.Manage([]string{"staff-add", name, role}, bytes.NewReader(ssh.MarshalAuthorizedKey(key)), io.Discard)
	}
	if add("../alice", "owner") == nil || add("alice", "badrole") == nil {
		t.Fatal("invalid account accepted")
	}
	if err := add("alice", "manager"); err != nil {
		t.Fatal(err)
	}
	if add("alice", "owner") == nil {
		t.Fatal("account overwritten")
	}
	a, err := d.Lookup("alice")
	if err != nil || !d.Current(a) || a.Role != "manager" {
		t.Fatal("account not persisted")
	}
	if err = d.Manage([]string{"staff-revoke", "alice"}, nil, nil); err != nil {
		t.Fatal(err)
	}
	if d.Current(a) {
		t.Fatal("revoked account is active")
	}
}
