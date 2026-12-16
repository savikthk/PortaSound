// Package staff holds the local SSH identity store. No private client key is
// ever required on the server. Account files live outside PostgreSQL backups.
package staff

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"encoding/base32"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"golang.org/x/crypto/ssh"
)

type Directory string
type Account struct {
	Name   string `json:"name"`
	Role   string `json:"role"`
	Key    string `json:"public_key"`
	Secret []byte `json:"secret"`
}

var validName = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,30}$`)

func validRole(r string) bool { return r == "owner" || r == "viewer" || r == "manager" }

func (d Directory) file(name string) string { return filepath.Join(string(d), name+".json") }

func (d Directory) Lookup(name string) (Account, error) {
	var a Account
	if !validName.MatchString(name) {
		return a, errors.New("invalid login")
	}
	b, err := os.ReadFile(d.file(name))
	if err != nil {
		return a, err
	}
	if json.Unmarshal(b, &a) != nil || a.Name != name || !validRole(a.Role) || len(a.Secret) != 20 || a.Key == "" {
		return Account{}, errors.New("invalid account")
	}
	return a, nil
}

func (d Directory) Current(a Account) bool {
	now, err := d.Lookup(a.Name)
	return err == nil && now.Role == a.Role && now.Key == a.Key && string(now.Secret) == string(a.Secret)
}

func writeNew(path string, b []byte) error {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	return closeErr
}

func (d Directory) HostKey() (ssh.Signer, error) {
	path := filepath.Join(string(d), "host.key")
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		_, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return nil, err
		}
		raw, err := x509.MarshalPKCS8PrivateKey(priv)
		if err != nil {
			return nil, err
		}
		b = pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: raw})
		if err = writeNew(path, b); err != nil {
			return nil, err
		}
	} else if err != nil {
		return nil, err
	}
	return ssh.ParsePrivateKey(b)
}

func (d Directory) Manage(args []string, in io.Reader, out io.Writer) error {
	if len(args) == 1 && args[0] == "host-key" {
		k, err := d.HostKey()
		if err != nil {
			return err
		}
		_, err = out.Write(ssh.MarshalAuthorizedKey(k.PublicKey()))
		return err
	}
	if len(args) < 2 || !validName.MatchString(args[1]) {
		return errors.New("expected a short lowercase login")
	}
	name := args[1]
	if len(args) == 2 && args[0] == "staff-revoke" {
		return os.Remove(d.file(name))
	}
	if len(args) != 3 || args[0] != "staff-add" || !validRole(args[2]) {
		return errors.New("usage: staff-add LOGIN owner|manager|viewer < key.pub or staff-revoke LOGIN")
	}
	raw, err := io.ReadAll(io.LimitReader(in, 4097))
	if err != nil || len(raw) > 4096 {
		return errors.New("invalid public key length")
	}
	key, _, opts, rest, err := ssh.ParseAuthorizedKey(raw)
	if err != nil || len(opts) > 0 || len(strings.TrimSpace(string(rest))) != 0 || key.Type() != ssh.KeyAlgoED25519 {
		return errors.New("provide one plain ssh-ed25519 public key")
	}
	a := Account{Name: name, Role: args[2], Key: ssh.FingerprintSHA256(key), Secret: make([]byte, 20)}
	rand.Read(a.Secret)
	b, err := json.Marshal(a)
	if err != nil {
		return err
	}
	if err = writeNew(d.file(name), b); err != nil {
		return fmt.Errorf("cannot create account (existing logins must first be revoked): %w", err)
	}
	_, err = fmt.Fprintf(out, "PortaSound / %s (%s)\nTOTP · SHA1 · 6 digits · 30s\n%s\n", name, a.Role, base32.StdEncoding.EncodeToString(a.Secret))
	return err
}
