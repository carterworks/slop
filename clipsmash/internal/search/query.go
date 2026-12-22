// Package search implements query parsing, passage construction, FTS
// candidate retrieval, and Go-side match verification.
package search

import (
	"errors"
	"fmt"
	"strings"
	"unicode"

	"clipsmash/internal/subtitle"
)

// Sentinel errors for query parsing.
var (
	ErrEmptyQuery      = errors.New("empty query")
	ErrUnbalancedQuote = errors.New("unbalanced quote")
	ErrQueryTooLarge   = errors.New("query has too many terms (max 16)")
)

// ElementKind distinguishes proximity terms from exact phrases.
type ElementKind int

const (
	ElementTerm ElementKind = iota
	ElementPhrase
)

// Element is one query term or phrase.
type Element struct {
	Kind   ElementKind
	Tokens []string
}

// Query is a parsed search query.
type Query struct {
	Raw      string
	Elements []Element
}

// ParseQuery parses words and quoted phrases into normalized elements.
func ParseQuery(raw string) (Query, error) {
	q := Query{Raw: strings.TrimSpace(raw)}
	var current []rune
	inQuote := false
	var quoteClose rune

	flushTerm := func() {
		text := string(current)
		current = current[:0]
		for _, tok := range subtitle.Tokens(subtitle.NormalizeText(text)) {
			q.Elements = append(q.Elements, Element{Kind: ElementTerm, Tokens: []string{tok}})
		}
	}
	flushPhrase := func() {
		text := string(current)
		current = current[:0]
		toks := subtitle.Tokens(subtitle.NormalizeText(text))
		if len(toks) > 0 {
			q.Elements = append(q.Elements, Element{Kind: ElementPhrase, Tokens: toks})
		}
	}

	for _, r := range q.Raw {
		switch {
		case !inQuote && (r == '"' || r == '\u201c'):
			flushTerm()
			inQuote = true
			if r == '\u201c' {
				quoteClose = '\u201d'
			} else {
				quoteClose = '"'
			}
		case inQuote && r == quoteClose:
			flushPhrase()
			inQuote = false
		case unicode.IsSpace(r):
			if inQuote {
				current = append(current, r)
			} else {
				flushTerm()
			}
		default:
			current = append(current, r)
		}
	}
	if inQuote {
		return q, ErrUnbalancedQuote
	}
	flushTerm()
	if len(q.Elements) == 0 {
		return q, ErrEmptyQuery
	}
	if len(q.Elements) > 16 {
		return q, ErrQueryTooLarge
	}
	return q, nil
}

// BuildFTS renders an AND-of-phrases FTS5 MATCH expression. Normalized tokens
// are alphanumeric only, so quoting is safe.
func (q Query) BuildFTS() string {
	parts := make([]string, 0, len(q.Elements))
	for _, el := range q.Elements {
		parts = append(parts, `"`+strings.Join(el.Tokens, " ")+`"`)
	}
	return strings.Join(parts, " AND ")
}

// HasPhrase reports whether the query contains an exact quoted phrase.
func (q Query) HasPhrase() bool {
	for _, el := range q.Elements {
		if el.Kind == ElementPhrase {
			return true
		}
	}
	return false
}

// TokenCount returns the number of normalized tokens in a query.
func (q Query) TokenCount() int {
	n := 0
	for _, el := range q.Elements {
		n += len(el.Tokens)
	}
	return n
}

// Validate enforces implementation limits before hitting FTS.
func (q Query) Validate(maxTokens int) error {
	if q.TokenCount() > maxTokens {
		return fmt.Errorf("query spans %d tokens; the supported limit is %d", q.TokenCount(), maxTokens)
	}
	return nil
}
