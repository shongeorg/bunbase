package ids

import (
	"crypto/rand"
	"math/big"
	"time"
)

const base62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

// Generate produces a prefixed, URL-safe, non-sequential identifier such as `proj_3fk...`.
func Generate(prefix string, length int) string {
	out := make([]byte, length)
	max := big.NewInt(int64(len(base62)))
	for i := range out {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			out[i] = base62[i%len(base62)]
			continue
		}
		out[i] = base62[n.Int64()]
	}
	return prefix + "_" + string(out)
}

func NewAccountID() string      { return Generate("acc", 20) }
func NewWorkspaceID() string    { return Generate("ws", 20) }
func NewProjectID() string      { return Generate("proj", 20) }
func NewAPIKeyID() string       { return Generate("key", 20) }
func NewRefreshTokenID() string { return Generate("rt", 20) }
func NewCollectionID() string   { return Generate("col", 20) }
func NewDocumentID() string     { return Generate("doc", 20) }
func NewProjectUserID() string  { return Generate("usr", 20) }
func NewEventID() string        { return Generate("evt", 24) }

const base36Alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"

func Base36(n int64) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	buf := make([]byte, 0, 12)
	for n > 0 {
		buf = append(buf, base36Alphabet[n%36])
		n /= 36
	}
	if neg {
		buf = append(buf, '-')
	}
	for i, j := 0, len(buf)-1; i < j; i, j = i+1, j-1 {
		buf[i], buf[j] = buf[j], buf[i]
	}
	return string(buf)
}

func NowMillis() int64 { return time.Now().UnixMilli() }
