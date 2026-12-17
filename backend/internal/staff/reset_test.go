package staff

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base32"
	"encoding/json"
	"io"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

func TestResetOwner(t *testing.T) {
	dir := Directory(t.TempDir())
	pk, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	key, err := ssh.NewPublicKey(pk)
	if err != nil {
		t.Fatal(err)
	}
	pub := ssh.MarshalAuthorizedKey(key)
	if err := dir.Manage([]string{"staff-add", "owner", "owner"}, bytes.NewReader(pub), io.Discard); err != nil {
		t.Fatal(err)
	}
	before, err := dir.Lookup("owner")
	if err != nil {
		t.Fatal(err)
	}
	seed := make([]byte, 20)
	rand.Read(seed)
	reset := func(public, code string) error {
		body, err := json.Marshal(map[string]string{"PublicKey": public, "Secret": base32.StdEncoding.EncodeToString(seed), "Code": code})
		if err != nil {
			t.Fatal(err)
		}
		return dir.ResetOwner(bytes.NewReader(body))
	}
	code := codeAt(seed, time.Now().Unix()/30)
	if reset("wrong", code) == nil || reset(string(pub), "invalid") != ErrConfirmationCode || !dir.Current(before) {
		t.Fatal("failed setup changed owner")
	}
	if err = reset(string(pub), code); err != nil {
		t.Fatal(err)
	}
	after, err := dir.Lookup("owner")
	if err != nil || after.Key != before.Key || after.Role != before.Role || !bytes.Equal(after.Secret, seed) || dir.Current(before) {
		t.Fatal("rotation failed")
	}
}
