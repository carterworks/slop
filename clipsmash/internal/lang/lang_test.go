package lang

import "testing"

// TestNormalizeMappings covers every language required by the package brief,
// in every code/name spelling ("ISO 639-1", "ISO 639-2/B", "ISO 639-2/T",
// English name).
func TestNormalizeMappings(t *testing.T) {
	groups := []struct {
		want string
		in   []string
	}{
		{"en", []string{"en", "eng", "English", "EN", "en-US"}},
		{"es", []string{"es", "spa", "Spanish", "ES", "es-419"}},
		{"pt", []string{"pt", "por", "Portuguese", "pt-BR"}},
		{"fr", []string{"fr", "fre", "fra", "French"}},
		{"de", []string{"de", "ger", "deu", "German"}},
		{"it", []string{"it", "ita", "Italian"}},
		{"nl", []string{"nl", "dut", "nld", "Dutch"}},
		{"zh", []string{"zh", "chi", "zho", "Chinese", "zh-Hans"}},
		{"ja", []string{"ja", "jpn", "Japanese"}},
		{"ko", []string{"ko", "kor", "Korean"}},
		{"ar", []string{"ar", "ara", "Arabic"}},
		{"bg", []string{"bg", "bul", "Bulgarian"}},
		{"cs", []string{"cs", "cze", "ces", "Czech"}},
		{"da", []string{"da", "dan", "Danish"}},
		{"el", []string{"el", "gre", "ell", "Greek"}},
		{"et", []string{"et", "est", "Estonian"}},
		{"fi", []string{"fi", "fin", "Finnish"}},
		{"he", []string{"he", "heb", "Hebrew"}},
		{"hr", []string{"hr", "hrv", "Croatian"}},
		{"hu", []string{"hu", "hun", "Hungarian"}},
		{"id", []string{"id", "ind", "Indonesian"}},
		{"lt", []string{"lt", "lit", "Lithuanian"}},
		{"lv", []string{"lv", "lav", "Latvian"}},
		{"mk", []string{"mk", "mac", "mkd", "Macedonian"}},
		{"nb", []string{"nb", "nob"}},
		{"no", []string{"no", "nor", "Norwegian"}},
		{"pl", []string{"pl", "pol", "Polish"}},
		{"ro", []string{"ro", "rum", "ron", "Romanian"}},
		{"ru", []string{"ru", "rus", "Russian"}},
		{"sk", []string{"sk", "slo", "slk", "Slovak"}},
		{"sl", []string{"sl", "slv", "Slovenian"}},
		{"sr", []string{"sr", "srp", "scc", "Serbian"}},
		{"sv", []string{"sv", "swe", "Swedish"}},
		{"tr", []string{"tr", "tur", "Turkish"}},
		{"uk", []string{"uk", "ukr", "Ukrainian"}},
		{"vi", []string{"vi", "vie", "Vietnamese"}},
		{"th", []string{"th", "tha", "Thai"}},
		{"ta", []string{"ta", "tam", "Tamil"}},
		{"te", []string{"te", "tel", "Telugu"}},
		{"ms", []string{"ms", "may", "msa", "Malay"}},
		{"tl", []string{"tl", "fil"}},
		{"gl", []string{"gl", "glg", "Galician"}},
		{"eu", []string{"eu", "baq", "eus", "Basque"}},
		{"ca", []string{"ca", "cat", "Catalan"}},
		{"kn", []string{"kn", "kan", "Kannada"}},
		{"ml", []string{"ml", "mal", "Malayalam"}},
		{"hi", []string{"hi", "hin", "Hindi"}},
		{"bn", []string{"bn", "ben", "Bengali"}},
		{"ur", []string{"ur", "urd", "Urdu"}},
		{"fa", []string{"fa", "per", "fas", "Persian"}},
		{"sw", []string{"sw", "swa", "Swahili"}},
		{"af", []string{"af", "afr", "Afrikaans"}},
		{"sq", []string{"sq", "sqi", "alb", "Albanian"}},
		{"hy", []string{"hy", "arm", "hye", "Armenian"}},
		{"az", []string{"az", "aze", "Azerbaijani"}},
		{"be", []string{"be", "bel", "Belarusian"}},
		{"bs", []string{"bs", "bos", "Bosnian"}},
		{"my", []string{"my", "bur", "mya", "Burmese"}},
		{"cy", []string{"cy", "cym", "wel", "Welsh"}},
		{"eo", []string{"eo", "epo", "Esperanto"}},
		{"ka", []string{"ka", "geo", "kat", "Georgian"}},
		{"gu", []string{"gu", "guj", "Gujarati"}},
		{"is", []string{"is", "ice", "isl", "Icelandic"}},
		{"kk", []string{"kk", "kaz", "Kazakh"}},
		{"km", []string{"km", "khm", "Khmer"}},
		{"lo", []string{"lo", "lao", "Lao"}},
		{"la", []string{"la", "lat", "Latin"}},
		{"mr", []string{"mr", "mar", "Marathi"}},
		{"mn", []string{"mn", "mon", "Mongolian"}},
		{"ne", []string{"ne", "nep", "Nepali"}},
		{"pa", []string{"pa", "pan", "Punjabi"}},
		{"si", []string{"si", "sin", "Sinhala"}},
		{"uz", []string{"uz", "uzb", "Uzbek"}},
		{"yi", []string{"yi", "yid", "Yiddish"}},
		{"zu", []string{"zu", "zul", "Zulu"}},
		{"am", []string{"am", "amh", "Amharic"}},
		{"sh", []string{"sh", "hbs", "Serbo-Croatian"}},
	}

	for _, g := range groups {
		for _, in := range g.in {
			if got := Normalize(in); got != g.want {
				t.Errorf("Normalize(%q) = %q, want %q", in, got, g.want)
			}
		}
	}
}

func TestNormalizeTrimmingAndAnnotations(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"  eng  ", "en"},
		{"EN", "en"},
		{"en-US", "en"},
		{"pt-BR", "pt"},
		{"zh-Hans", "zh"},
		{"en_US", "en"},
		{"English [SDH]", "en"},
		{"Spanish (Latin America)", "es"},
	}
	for _, tc := range cases {
		if got := Normalize(tc.in); got != tc.want {
			t.Errorf("Normalize(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestNormalizeUnknown(t *testing.T) {
	for _, in := range []string{
		"", "   ", "und", "UND", "und ", "unknown", "Unknown",
		"xx", "zz", "qaa", "klingon", "123", "!!!", "enya", "s01e01",
	} {
		if got := Normalize(in); got != "" {
			t.Errorf("Normalize(%q) = %q, want \"\"", in, got)
		}
	}
}

func TestIsEnglish(t *testing.T) {
	for _, in := range []string{"en", "eng", "English", "EN", "en-US", " English [SDH] "} {
		if !IsEnglish(in) {
			t.Errorf("IsEnglish(%q) = false, want true", in)
		}
	}
	for _, in := range []string{"", "und", "unknown", "de", "ger", "fre", "es", "enya"} {
		if IsEnglish(in) {
			t.Errorf("IsEnglish(%q) = true, want false", in)
		}
	}
}

func TestLabel(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"en", "English"},
		{"eng", "English"},
		{"English", "English"},
		{"EN", "English"},
		{"en-US", "English"},
		{"English [SDH]", "English"},
		{"de", "German"},
		{"ger", "German"},
		{"deu", "German"},
		{"fr", "French"},
		{"", ""},
		{"   ", ""},
		{"und", ""},
		{"UND", ""},
		{"unknown", ""},
		{"Unknown [SDH]", ""},
		{"Klingon", "Klingon"},
		{"  xx  ", "xx"},
		{"qaa", "qaa"},
	}
	for _, tc := range cases {
		if got := Label(tc.in); got != tc.want {
			t.Errorf("Label(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

// TestLabelEveryCanonicalHasName guards against a language being added to the
// table without an English label.
func TestLabelEveryCanonicalHasName(t *testing.T) {
	for _, l := range languages {
		if name := Label(l.code); name != l.name || name == "" {
			t.Errorf("Label(%q) = %q, want %q", l.code, name, l.name)
		}
	}
}
