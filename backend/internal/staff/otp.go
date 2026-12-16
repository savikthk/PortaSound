package staff

import (
	"crypto/hmac"
	"crypto/sha1" // RFC 6238, compatible with authenticator apps
	"crypto/subtle"
	"encoding/binary"
	"fmt"
	"time"
)

func codeAt(secret []byte, step int64) string {
	h := hmac.New(sha1.New, secret)
	h.Write(binary.BigEndian.AppendUint64(nil, uint64(step)))
	b := h.Sum(nil)
	offset := b[len(b)-1] & 15
	number := binary.BigEndian.Uint32(b[offset:]) & 0x7fffffff
	return fmt.Sprintf("%06d", number%1000000)
}

// Match returns the actual counter, which must be consumed atomically before
// issuing a session. Allow one 30-second step for clock drift.
func (a Account) Match(code string, now time.Time) (int64, bool) {
	step := now.Unix() / 30
	var match int64
	for i := step - 1; i <= step+1; i++ {
		if subtle.ConstantTimeCompare([]byte(codeAt(a.Secret, i)), []byte(code)) == 1 {
			match = i
		}
	}
	return match, match != 0
}
