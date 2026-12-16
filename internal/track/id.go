package track

import (
	"crypto/rand"
	"regexp"
	"strconv"
	"time"
)

// idPattern is the contract's id shape: `tr-<unix ms in base36>-<6 random>`.
//
// It is the **only** thing standing between a string from the wire (or from a
// hand-edited session file) and a filesystem path, so every function that builds
// a path validates with it first. The alphabet has no separators and no dots,
// which is what makes `../` unrepresentable.
var idPattern = regexp.MustCompile(`^tr-[a-z0-9]{4,16}-[a-z0-9]{6}$`)

// ValidID reports whether id has the shape of a Track id.
func ValidID(id string) bool { return idPattern.MatchString(id) }

const idAlphabet = "abcdefghijklmnopqrstuvwxyz0123456789"

// NewID mints an id from the clock and 6 random characters.
//
// The time prefix keeps ids sortable by creation; the random tail is what keeps
// two Tracks created in the same millisecond (by two processes) apart.
func NewID(now time.Time) string {
	return "tr-" + strconv.FormatInt(now.UnixMilli(), 36) + "-" + randomString(6)
}

func randomString(n int) string {
	out := make([]byte, 0, n)
	buffer := make([]byte, 16)
	// 252 is the largest multiple of 36 below 256: bytes at or above it are
	// dropped so every letter is equally likely.
	const limit = 252
	for len(out) < n {
		if _, err := rand.Read(buffer); err != nil {
			// crypto/rand does not fail on supported platforms; falling back to
			// the clock keeps the id valid, and uniqueness is still enforced by
			// the directory rename in Create.
			now := time.Now().UnixNano()
			for len(out) < n {
				out = append(out, idAlphabet[int(now%36)])
				now /= 7
				if now == 0 {
					now = time.Now().UnixNano()
				}
			}
			break
		}
		for _, b := range buffer {
			if len(out) == n {
				break
			}
			if b < limit {
				out = append(out, idAlphabet[int(b)%36])
			}
		}
	}
	return string(out)
}
