package staff

import (
	"encoding/base32"
	"encoding/json"
	"errors"
	"io"
	"os"
	"time"

	"golang.org/x/crypto/ssh"
)

var ErrConfirmationCode = errors.New("неверный код, настройки не изменены")

// ResetOwner is only available to operators of the local Docker console.
// Verify enrollment before atomically replacing the file. The SSH fingerprint
// prevents overwriting an unrelated owner's record on a different deployment.
func (d Directory) ResetOwner(in io.Reader) error {
	var request struct{ PublicKey, Secret, Code string }
	if json.NewDecoder(io.LimitReader(in, 8192)).Decode(&request) != nil {
		return errors.New("invalid enrollment request")
	}
	a, err := d.Lookup("owner")
	if err != nil || a.Role != "owner" {
		return errors.New("владелец не найден, проверьте make admin-setup")
	}
	k, _, _, _, err := ssh.ParseAuthorizedKey([]byte(request.PublicKey))
	if err != nil || ssh.FingerprintSHA256(k) != a.Key {
		return errors.New("ключ не совпадает с ключом владельца")
	}
	next := a
	next.Secret, err = base32.StdEncoding.DecodeString(request.Secret)
	if err != nil || len(next.Secret) != 20 {
		return errors.New("invalid enrollment secret")
	}
	if _, ok := next.Match(request.Code, time.Now()); !ok {
		return ErrConfirmationCode
	}
	data, err := json.Marshal(next)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(string(d), ".enroll-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if !d.Current(a) {
		return errors.New("учётная запись изменилась, повторите настройку")
	}
	return os.Rename(f.Name(), d.file(a.Name))
}
