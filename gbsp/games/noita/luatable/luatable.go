// Package luatable reads the data tables in Noita's Lua scripts without running them: a global
// assigned a table of tables, such as the list of spells, and top-level number constants. It
// tokenizes the whole source, so that comments, strings and function bodies are skipped exactly,
// and refuses a source whose brackets or blocks do not balance. It does not follow a function the
// source defines and calls at the top level, so a table such a call changes reads as built.
package luatable

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// The limits, each a few times what the game's own scripts need, keep a crafted source from
// taking memory out of proportion to them.
const (
	maxTokens  = 1 << 18
	maxDepth   = 64
	maxRecords = 1 << 13
)

// Record holds one element's fields whose value is a single string literal or a single name, such
// as `id = "X"` or `type = SOME_CONSTANT`. Any other field is skipped.
type Record struct {
	Strings map[string]string
	Names   map[string]string
}

// Records returns the elements of the table assigned to global at the top level. It is an error
// when global is not assigned exactly once, when its value is not a table constructor, when an
// element is not one, or when global is used again outside a function body, where it could
// change the table after it is built.
func Records(src []byte, global string) ([]Record, error) {
	toks, err := tokenize(src)
	if err != nil {
		return nil, err
	}
	at := -1
	err = walkTopLevel(toks, func(i int) {
		if !toks[i].is(name, global) || afterMember(toks, i) {
			return
		}
		plain := toks[i+1].is(punct, "=") && !(i > 0 && (toks[i-1].is(punct, ",") || toks[i-1].is(name, "local")))
		if plain && at == -1 {
			at = i + 2
		} else {
			at = -2
		}
	})
	switch {
	case err != nil:
		return nil, err
	case at == -1:
		return nil, fmt.Errorf("%s is not assigned", global)
	case at == -2:
		return nil, fmt.Errorf("%s is used at the top level other than in one plain assignment", global)
	}
	p := parser{toks: toks, i: at}
	records, err := p.table()
	if err != nil {
		return nil, err
	}
	if i := usedOutside(toks, global, at-2, p.i); i >= 0 {
		return nil, fmt.Errorf("%s is used again at byte %d, so the table may change after it is built", global, toks[i].at)
	}
	return records, nil
}

// usedOutside returns the index of a use of global outside function bodies and outside the
// tokens from start to end, or -1 when there is none. A use inside a function runs only when
// called, as the game's helpers that take the table as an argument do.
func usedOutside(toks []token, global string, start, end int) int {
	var open []byte
	var isFunction []bool
	inFunction := 0
	for i, t := range toks {
		if t.is(name, global) && inFunction == 0 && (i < start || i >= end) && (!afterMember(toks, i) || viaG(toks, i)) {
			return i
		}
		before := len(open)
		open, _ = step(open, t)
		switch {
		case len(open) > before:
			isFunction = append(isFunction, t.is(name, "function"))
			if t.is(name, "function") {
				inFunction++
			}
		case len(open) < before:
			if isFunction[len(isFunction)-1] {
				inFunction--
			}
			isFunction = isFunction[:len(isFunction)-1]
		}
	}
	return -1
}

// Numbers returns each global assigned at the top level once, to a single number, as in `NAME = 3`.
func Numbers(src []byte) (map[string]float64, error) {
	toks, err := tokenize(src)
	if err != nil {
		return nil, err
	}
	out := map[string]float64{}
	assigned := map[string]int{}
	err = walkTopLevel(toks, func(i int) {
		if toks[i].kind == name && toks[i+1].is(punct, "=") && !afterMember(toks, i) {
			assigned[toks[i].text]++
		}
		if toks[i].kind != name || keywords[toks[i].text] || !toks[i+1].is(punct, "=") || afterMember(toks, i) {
			return
		}
		j, sign := i+2, 1.0
		if toks[j].is(punct, "-") {
			j, sign = j+1, -1
		}
		if toks[j].kind == number && statementStart(toks[j+1]) && !(i > 0 && toks[i-1].is(punct, ",")) {
			v, _ := parseNumber(toks[j].text)
			out[toks[i].text] = sign * v
		}
	})
	for k, n := range assigned {
		if n > 1 {
			delete(out, k)
		}
	}
	return out, err
}

// afterMember reports whether the name at i is a field or method, or a local, rather than a
// global.
func afterMember(toks []token, i int) bool {
	return i > 0 && (toks[i-1].is(punct, ".") || toks[i-1].is(punct, ":") || toks[i-1].is(name, "local"))
}

// viaG reports whether the name at i is reached through the table of globals, as in _G.name.
func viaG(toks []token, i int) bool {
	return i > 1 && toks[i-1].is(punct, ".") && toks[i-2].is(name, "_G")
}

// statementStart reports whether t can only begin a new statement, so that what came before it
// was a whole expression.
func statementStart(t token) bool {
	switch {
	case t.kind == eof, t.is(punct, ";"):
		return true
	case t.kind != name:
		return false
	}
	switch t.text {
	case "local", "function", "if", "for", "while", "do", "return", "repeat", "break", "goto":
		return true
	}
	return !keywords[t.text]
}

// walkTopLevel calls visit with the index of each token outside any bracket or block. The token
// list ends with eof, so visit may look one past i, and two past i when toks[i+1] is not eof.
func walkTopLevel(toks []token, visit func(i int)) error {
	var open []byte
	for i, t := range toks {
		if len(open) == 0 && t.kind != eof && i+2 < len(toks) {
			visit(i)
		}
		var err error
		if open, err = step(open, t); err != nil {
			return err
		}
	}
	if len(open) > 0 {
		return fmt.Errorf("%q is not closed", open[len(open)-1])
	}
	return nil
}

// step tracks the brackets and blocks open before t, each by a byte naming what closes it: the
// bracket itself, 'e' for end or 'u' for until.
func step(open []byte, t token) ([]byte, error) {
	var opens, closes byte
	switch {
	case t.kind == punct:
		switch t.text {
		case "(":
			opens = ')'
		case "{":
			opens = '}'
		case "[":
			opens = ']'
		case ")", "}", "]":
			closes = t.text[0]
		}
	case t.kind == name:
		switch t.text {
		case "function", "if", "do":
			opens = 'e'
		case "repeat":
			opens = 'u'
		case "end":
			closes = 'e'
		case "until":
			closes = 'u'
		}
	}
	switch {
	case opens != 0 && len(open) >= maxDepth:
		return nil, fmt.Errorf("nested more than %d deep at byte %d", maxDepth, t.at)
	case opens != 0:
		return append(open, opens), nil
	case closes != 0:
		if len(open) == 0 || open[len(open)-1] != closes {
			return nil, fmt.Errorf("unexpected %q at byte %d", t.text, t.at)
		}
		return open[:len(open)-1], nil
	}
	return open, nil
}

type parser struct {
	toks []token
	i    int
}

func (p *parser) peek() token { return p.toks[p.i] }

func (p *parser) expect(text string) error {
	if t := p.peek(); !t.is(punct, text) {
		return fmt.Errorf("want %q at byte %d, found %q", text, t.at, t.text)
	}
	p.i++
	return nil
}

// list reads a table constructor's elements, calling element for each; element must consume it.
func (p *parser) list(element func() error) error {
	if err := p.expect("{"); err != nil {
		return err
	}
	for !p.peek().is(punct, "}") {
		if err := element(); err != nil {
			return err
		}
		if t := p.peek(); t.is(punct, ",") || t.is(punct, ";") {
			p.i++
		} else if !t.is(punct, "}") {
			return fmt.Errorf("want a separator at byte %d, found %q", t.at, t.text)
		}
	}
	p.i++
	return nil
}

func (p *parser) table() ([]Record, error) {
	var out []Record
	err := p.list(func() error {
		if !p.peek().is(punct, "{") {
			return fmt.Errorf("element at byte %d is not a table", p.peek().at)
		}
		if len(out) == maxRecords {
			return fmt.Errorf("more than %d entries", maxRecords)
		}
		r, err := p.record()
		out = append(out, r)
		return err
	})
	return out, err
}

func (p *parser) record() (Record, error) {
	r := Record{Strings: map[string]string{}, Names: map[string]string{}}
	err := p.list(func() error {
		if k := p.peek(); k.is(punct, "[") {
			return fmt.Errorf("field at byte %d is named in brackets, which could name any field", k.at)
		}
		if k, eq := p.peek(), p.toks[p.i+1]; k.kind == name && eq.is(punct, "=") {
			// As in Lua, a field given twice takes its last value.
			delete(r.Strings, k.text)
			delete(r.Names, k.text)
			p.i += 2
			v := p.peek()
			if next := p.toks[p.i+1]; separator(next) {
				switch v.kind {
				case str:
					r.Strings[k.text] = v.text
				case name:
					r.Names[k.text] = v.text
				}
			}
		}
		return p.skipValue()
	})
	return r, err
}

func separator(t token) bool { return t.is(punct, ",") || t.is(punct, ";") || t.is(punct, "}") }

// skipValue moves past one field, stopping at the separator or the closing brace that ends it.
func (p *parser) skipValue() error {
	var open []byte
	for {
		t := p.peek()
		if t.kind == eof {
			return errors.New("table is not closed")
		}
		if len(open) == 0 && separator(t) {
			return nil
		}
		var err error
		if open, err = step(open, t); err != nil {
			return err
		}
		p.i++
	}
}

type kind uint8

const (
	eof kind = iota
	name
	str
	number
	punct
)

type token struct {
	text string
	at   int32
	kind kind
}

func (t token) is(k kind, text string) bool { return t.kind == k && t.text == text }

var keywords = map[string]bool{
	"and": true, "break": true, "do": true, "else": true, "elseif": true, "end": true, "false": true,
	"for": true, "function": true, "goto": true, "if": true, "in": true, "local": true, "nil": true,
	"not": true, "or": true, "repeat": true, "return": true, "then": true, "true": true, "until": true, "while": true,
}

// tokenize returns src's tokens followed by two eof tokens, so that a reader may look two ahead.
func tokenize(src []byte) ([]token, error) {
	// A token takes at least one byte, so this is never outgrown and never doubled.
	toks := make([]token, 0, min(len(src), maxTokens)+2)
	s := string(src)
	for i := 0; i < len(s); {
		if len(toks) == maxTokens {
			return nil, fmt.Errorf("more than %d tokens", maxTokens)
		}
		c := s[i]
		switch {
		case c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f' || c == '\v':
			i++
		case strings.HasPrefix(s[i:], "--"):
			if level, ok := longOpen(s[i+2:]); ok {
				end := strings.Index(s[i+2+level+2:], "]"+strings.Repeat("=", level)+"]")
				if end < 0 {
					return nil, fmt.Errorf("comment at byte %d is not closed", i)
				}
				i += 2 + level + 2 + end + level + 2
			} else if nl := strings.IndexByte(s[i:], '\n'); nl >= 0 {
				i += nl + 1
			} else {
				i = len(s)
			}
		case c == '"' || c == '\'':
			text, n, err := quoted(s[i:])
			if err != nil {
				return nil, fmt.Errorf("string at byte %d: %w", i, err)
			}
			toks = append(toks, token{kind: str, text: text, at: int32(i)})
			i += n
		case c == '[':
			if level, ok := longOpen(s[i:]); ok {
				body := s[i+level+2:]
				end := strings.Index(body, "]"+strings.Repeat("=", level)+"]")
				if end < 0 {
					return nil, fmt.Errorf("string at byte %d is not closed", i)
				}
				text := body[:end]
				if strings.HasPrefix(text, "\r\n") {
					text = text[2:]
				} else if strings.HasPrefix(text, "\n") {
					text = text[1:]
				}
				toks = append(toks, token{kind: str, text: text, at: int32(i)})
				i += level + 2 + end + level + 2
			} else {
				toks = append(toks, token{kind: punct, text: "[", at: int32(i)})
				i++
			}
		case isDigit(c) || (c == '.' && i+1 < len(s) && isDigit(s[i+1])):
			j := i + 1
			for j < len(s) && (isNameByte(s[j]) || s[j] == '.' || ((s[j] == '+' || s[j] == '-') && strings.ContainsRune("eEpP", rune(s[j-1])))) {
				j++
			}
			if _, err := parseNumber(s[i:j]); err != nil {
				return nil, fmt.Errorf("number at byte %d: %w", i, err)
			}
			toks = append(toks, token{kind: number, text: s[i:j], at: int32(i)})
			i = j
		case isNameByte(c):
			j := i + 1
			for j < len(s) && isNameByte(s[j]) {
				j++
			}
			toks = append(toks, token{kind: name, text: s[i:j], at: int32(i)})
			i = j
		default:
			n := 1
			for _, op := range []string{"...", "..", "==", "~=", "<=", ">=", "::", "//", "<<", ">>"} {
				if strings.HasPrefix(s[i:], op) {
					n = len(op)
					break
				}
			}
			toks = append(toks, token{kind: punct, text: s[i : i+n], at: int32(i)})
			i += n
		}
	}
	return append(toks, token{kind: eof, at: int32(len(s))}, token{kind: eof, at: int32(len(s))}), nil
}

// longOpen reports whether s starts a long bracket, [[ or [=[ and so on, and its level.
func longOpen(s string) (int, bool) {
	if !strings.HasPrefix(s, "[") {
		return 0, false
	}
	level := 0
	for 1+level < len(s) && s[1+level] == '=' {
		level++
	}
	return level, 1+level < len(s) && s[1+level] == '['
}

// quoted decodes the quoted string at the start of s, returning it and the bytes it took.
func quoted(s string) (string, int, error) {
	q := s[0]
	var b strings.Builder
	for i := 1; i < len(s); i++ {
		c := s[i]
		switch {
		case c == q:
			return b.String(), i + 1, nil
		case c == '\n':
			return "", 0, errors.New("not closed before the end of the line")
		case c == '\\' && i+1 < len(s):
			i++
			e := s[i]
			switch {
			case strings.IndexByte("abfnrtv", e) >= 0:
				b.WriteByte("\a\b\f\n\r\t\v"[strings.IndexByte("abfnrtv", e)])
			case e == '\\' || e == '"' || e == '\'' || e == '\n':
				b.WriteByte(e)
			case e == 'x':
				if i+2 >= len(s) {
					return "", 0, errors.New("escape cut short")
				}
				v, err := strconv.ParseUint(s[i+1:i+3], 16, 8)
				if err != nil {
					return "", 0, errors.New("bad hexadecimal escape")
				}
				b.WriteByte(byte(v))
				i += 2
			case e == 'z':
				for i+1 < len(s) && strings.IndexByte(" \t\r\n\f\v", s[i+1]) >= 0 {
					i++
				}
			case isDigit(e):
				j := i
				for j < len(s) && j < i+3 && isDigit(s[j]) {
					j++
				}
				v, _ := strconv.Atoi(s[i:j])
				if v > 255 {
					return "", 0, errors.New("escape out of range")
				}
				b.WriteByte(byte(v))
				i = j - 1
			default:
				return "", 0, fmt.Errorf("unknown escape \\%c", e)
			}
		default:
			b.WriteByte(c)
		}
	}
	return "", 0, errors.New("not closed")
}

func parseNumber(s string) (float64, error) {
	if v, err := strconv.ParseFloat(s, 64); err == nil {
		return v, nil
	}
	v, err := strconv.ParseInt(s, 0, 64)
	return float64(v), err
}

func isDigit(c byte) bool { return '0' <= c && c <= '9' }

func isNameByte(c byte) bool {
	return c == '_' || isDigit(c) || ('a' <= c && c <= 'z') || ('A' <= c && c <= 'Z')
}
