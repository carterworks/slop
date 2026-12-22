package subtitle

import (
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// NormalizeText converts arbitrary subtitle text into the canonical search
// representation: NFKD, combining marks removed, lowercased, non letter/digit
// characters become separators, tokens joined by single spaces. It returns an
// empty string when s contains no tokens.
func NormalizeText(s string) string {
	return strings.Join(tokenize(s), " ")
}

// Tokens splits a string produced by NormalizeText into its tokens.
func Tokens(norm string) []string {
	if norm == "" {
		return nil
	}
	return strings.Fields(norm)
}

// TokenCount returns the number of tokens in a string produced by
// NormalizeText.
func TokenCount(norm string) int {
	return len(Tokens(norm))
}

// tokenize decomposes, lowercases, and splits text into canonical tokens.
func tokenize(s string) []string {
	var tokens []string
	var word []rune
	flush := func() {
		if len(word) > 0 {
			tokens = append(tokens, string(word))
			word = word[:0]
		}
	}
	for _, r := range strings.ToLower(norm.NFKD.String(s)) {
		switch {
		case unicode.IsMark(r):
			// Drop combining marks so decomposed accents fold to their
			// base letters ("café" -> "cafe", "Über" -> "uber").
		case unicode.Is(unicode.Han, r):
			// CJK ideographs are not space-separated, so each one becomes
			// its own token.
			flush()
			tokens = append(tokens, string(r))
		case unicode.IsLetter(r) || unicode.IsNumber(r):
			word = append(word, r)
		default:
			flush()
		}
	}
	flush()
	return tokens
}
