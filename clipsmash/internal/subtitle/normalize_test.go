package subtitle

import (
	"reflect"
	"testing"
)

func TestNormalizeText(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{"sentence", "I have a bad feeling about this.", "i have a bad feeling about this"},
		{"straight apostrophe", "Don't", "don t"},
		{"curly apostrophe", "don’t", "don t"},
		{"accent acute", "café", "cafe"},
		{"diaeresis", "naïve", "naive"},
		{"uppercase umlaut", "Über", "uber"},
		{"cyrillic", "Привет, мир!", "привет мир"},
		{"cjk ideographs", "日本語", "日 本 語"},
		{"empty", "", ""},
		{"punctuation only", "...!?---", ""},
		{"whitespace only", " \t\n ", ""},
		{"collapses separators", "  Hello,,,   world!!  ", "hello world"},
		{"digits stay", "Route 66, 10:30", "route 66 10 30"},
		{"mixed scripts", "Café Привет 世界", "cafe привет 世 界"},
		{"smart quotes", "“Quoted” — dash", "quoted dash"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := NormalizeText(tt.in); got != tt.want {
				t.Fatalf("NormalizeText(%q) = %q, want %q", tt.in, got, tt.want)
			}
		})
	}
}

func TestNormalizeTextIdempotent(t *testing.T) {
	for _, in := range []string{
		"I have a bad feeling about this.",
		"Don’t stop—believing!",
		"café naïve Über",
		"日本語 mixed with English",
	} {
		once := NormalizeText(in)
		if twice := NormalizeText(once); twice != once {
			t.Fatalf("NormalizeText not idempotent for %q: %q -> %q", in, once, twice)
		}
	}
}

func TestTokens(t *testing.T) {
	tests := []struct {
		in   string
		want []string
	}{
		{"", nil},
		{"single", []string{"single"}},
		{"hello world", []string{"hello", "world"}},
		{"don t", []string{"don", "t"}},
		{"i have a bad feeling about this", []string{"i", "have", "a", "bad", "feeling", "about", "this"}},
	}
	for _, tt := range tests {
		got := Tokens(tt.in)
		if !reflect.DeepEqual(got, tt.want) {
			t.Fatalf("Tokens(%q) = %#v, want %#v", tt.in, got, tt.want)
		}
		if got := TokenCount(tt.in); got != len(tt.want) {
			t.Fatalf("TokenCount(%q) = %d, want %d", tt.in, got, len(tt.want))
		}
	}
}
