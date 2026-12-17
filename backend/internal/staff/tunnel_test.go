package staff

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"io"
	"net"
	"net/http"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

func TestConfinedSSH(t *testing.T) {
	dir := Directory(t.TempDir())
	host, err := dir.HostKey()
	if err != nil {
		t.Fatal(err)
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	key, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	if err = dir.Manage([]string{"staff-add", "alex", "viewer"}, bytes.NewReader(ssh.MarshalAuthorizedKey(key)), io.Discard); err != nil {
		t.Fatal(err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go dir.Serve(t.Context(), ln, func(a Account) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(a.Name)) })
	})
	config := &ssh.ClientConfig{User: "alex", Auth: []ssh.AuthMethod{ssh.PublicKeys(host)}, HostKeyCallback: ssh.FixedHostKey(host.PublicKey()), Timeout: 5 * time.Second}
	if c, err := ssh.Dial("tcp", ln.Addr().String(), config); err == nil {
		c.Close()
		t.Fatal("unknown key accepted")
	}
	config.Auth = []ssh.AuthMethod{ssh.PublicKeys(signer)}
	c, err := ssh.Dial("tcp", ln.Addr().String(), config)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if _, err = c.NewSession(); err == nil {
		t.Fatal("shell sessions should be disabled")
	}
	if _, err = c.Dial("tcp", "127.0.0.1:8080"); err == nil {
		t.Fatal("unexpected port forwarding")
	}
	conn, err := c.Dial("tcp", "127.0.0.1:3100")
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
}
