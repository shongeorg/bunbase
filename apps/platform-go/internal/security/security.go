package security

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/alexedwards/argon2id"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
)

const RefreshCookieName = "bb_refresh"

type JwtClaims map[string]any

func (c JwtClaims) String(key string) string {
	if v, ok := c[key].(string); ok {
		return v
	}
	return ""
}

func (c JwtClaims) Subject() string {
	if s := c.String("sub"); s != "" {
		return s
	}
	return c.String("uid")
}

func RandomToken(numBytes int) string {
	buf := make([]byte, numBytes)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(buf)
}

func Sha256Hex(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

// BunBase-compatible Argon2id parameters (match Bun.password defaults used by apps/platform).
var argonParams = &argon2id.Params{
	Memory:      19456,
	Iterations:  2,
	Parallelism: 1,
	SaltLength:  16,
	KeyLength:   32,
}

func HashPassword(password string) (string, error) {
	return argon2id.CreateHash(password, argonParams)
}

func VerifyPassword(password, hash string) bool {
	ok, err := argon2id.ComparePasswordAndHash(password, hash)
	if err != nil {
		return false
	}
	return ok
}

func b64url(data []byte) string { return base64.RawURLEncoding.EncodeToString(data) }

// SignJWT creates an HS256 JWT compatible with the Bun implementation.
func SignJWT(secret string, payload map[string]any, ttlSeconds int) (string, int64, error) {
	now := time.Now().Unix()
	claims := map[string]any{}
	for k, v := range payload {
		claims[k] = v
	}
	if _, ok := claims["sub"]; !ok {
		claims["sub"] = ""
	}
	if _, ok := claims["typ"]; !ok {
		claims["typ"] = "platform"
	}
	claims["iat"] = now
	claims["exp"] = now + int64(ttlSeconds)

	headerJSON, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	bodyJSON, err := json.Marshal(claims)
	if err != nil {
		return "", 0, err
	}
	signingInput := b64url(headerJSON) + "." + b64url(bodyJSON)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(signingInput))
	signature := b64url(mac.Sum(nil))
	return signingInput + "." + signature, claims["exp"].(int64), nil
}

func VerifyJWT(secret, token string) (JwtClaims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, apperr.Unauthorized("Malformed token", "INVALID_TOKEN")
	}
	signingInput := parts[0] + "." + parts[1]
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return nil, apperr.Unauthorized("Invalid token", "INVALID_TOKEN")
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(signingInput))
	expected := mac.Sum(nil)
	if subtle.ConstantTimeCompare(sig, expected) != 1 {
		return nil, apperr.Unauthorized("Invalid token signature", "INVALID_TOKEN")
	}
	body, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, apperr.Unauthorized("Invalid token", "INVALID_TOKEN")
	}
	var claims JwtClaims
	if err := json.Unmarshal(body, &claims); err != nil {
		return nil, apperr.Unauthorized("Invalid token", "INVALID_TOKEN")
	}
	exp, ok := claims["exp"].(float64)
	if !ok || int64(exp) <= time.Now().Unix() {
		return nil, apperr.Unauthorized("Token expired", "TOKEN_EXPIRED")
	}
	return claims, nil
}

// BuildRefreshCookie mirrors refreshCookieHeader() from apps/platform.
func BuildRefreshCookie(value string, maxAge int, secure bool) string {
	parts := []string{
		RefreshCookieName + "=" + value,
		"Path=/v1/auth",
		"HttpOnly",
		"SameSite=Lax",
		fmt.Sprintf("Max-Age=%d", maxAge),
	}
	if secure {
		parts = append(parts, "Secure")
	}
	return strings.Join(parts, "; ")
}

func ClearRefreshCookie(secure bool) string {
	return BuildRefreshCookie("", 0, secure)
}

func ParseCookies(header string) map[string]string {
	out := map[string]string{}
	for _, part := range strings.Split(header, ";") {
		idx := strings.Index(part, "=")
		if idx == -1 {
			continue
		}
		name := strings.TrimSpace(part[:idx])
		value := strings.TrimSpace(part[idx+1:])
		if name == "" {
			continue
		}
		// net/url.QueryUnescape turns '+' into space; cookie values should not do that.
		if unescaped, err := urlUnescapeCookie(value); err == nil {
			out[name] = unescaped
		} else {
			out[name] = value
		}
	}
	return out
}

func urlUnescapeCookie(value string) (string, error) {
	// Percent-decode only, matching decodeURIComponent in the Bun implementation.
	var b strings.Builder
	for i := 0; i < len(value); i++ {
		if value[i] == '%' && i+2 < len(value) {
			var v int
			if _, err := fmt.Sscanf(value[i+1:i+3], "%02x", &v); err == nil {
				b.WriteByte(byte(v))
				i += 2
				continue
			}
		}
		b.WriteByte(value[i])
	}
	return b.String(), nil
}

func ExtractBearer(header string) string {
	header = strings.TrimSpace(header)
	if len(header) < 7 || !strings.EqualFold(header[:7], "Bearer ") {
		return ""
	}
	return strings.TrimSpace(header[7:])
}

func RefreshCookieFromResponse(resp *http.Response) string {
	for _, c := range resp.Cookies() {
		if c.Name == RefreshCookieName {
			return c.Value
		}
	}
	return ""
}

var ErrNotFound = errors.New("not found")
