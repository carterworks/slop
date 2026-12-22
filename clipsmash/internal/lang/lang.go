// Package lang normalizes the language codes and names found in subtitle
// filenames and media metadata to canonical two-letter language codes.
package lang

import (
	"strings"
	"unicode"
)

// language is one supported language. code is the canonical ISO 639-1
// two-letter code (or the conventional two-letter code where ISO 639-1 has
// none, e.g. "sh" for Serbo-Croatian); aliases lists the ISO 639-2/B,
// ISO 639-2/T and notable ISO 639-3 codes that map onto it.
type language struct {
	code    string
	name    string
	aliases []string
}

// languages is the supported language set. English names are additionally
// accepted by Normalize and Label.
var languages = []language{
	{code: "en", name: "English", aliases: []string{"eng"}},
	{code: "es", name: "Spanish", aliases: []string{"spa"}},
	{code: "pt", name: "Portuguese", aliases: []string{"por"}},
	{code: "fr", name: "French", aliases: []string{"fre", "fra"}},
	{code: "de", name: "German", aliases: []string{"ger", "deu"}},
	{code: "it", name: "Italian", aliases: []string{"ita"}},
	{code: "nl", name: "Dutch", aliases: []string{"dut", "nld"}},
	{code: "zh", name: "Chinese", aliases: []string{"chi", "zho"}},
	{code: "ja", name: "Japanese", aliases: []string{"jpn"}},
	{code: "ko", name: "Korean", aliases: []string{"kor"}},
	{code: "ar", name: "Arabic", aliases: []string{"ara"}},
	{code: "bg", name: "Bulgarian", aliases: []string{"bul"}},
	{code: "cs", name: "Czech", aliases: []string{"cze", "ces"}},
	{code: "da", name: "Danish", aliases: []string{"dan"}},
	{code: "el", name: "Greek", aliases: []string{"gre", "ell"}},
	{code: "et", name: "Estonian", aliases: []string{"est"}},
	{code: "fi", name: "Finnish", aliases: []string{"fin"}},
	{code: "he", name: "Hebrew", aliases: []string{"heb"}},
	{code: "hr", name: "Croatian", aliases: []string{"hrv"}},
	{code: "hu", name: "Hungarian", aliases: []string{"hun"}},
	{code: "id", name: "Indonesian", aliases: []string{"ind"}},
	{code: "lt", name: "Lithuanian", aliases: []string{"lit"}},
	{code: "lv", name: "Latvian", aliases: []string{"lav"}},
	{code: "mk", name: "Macedonian", aliases: []string{"mac", "mkd"}},
	{code: "nb", name: "Norwegian Bokmål", aliases: []string{"nob"}},
	{code: "no", name: "Norwegian", aliases: []string{"nor"}},
	{code: "pl", name: "Polish", aliases: []string{"pol"}},
	{code: "ro", name: "Romanian", aliases: []string{"rum", "ron"}},
	{code: "ru", name: "Russian", aliases: []string{"rus"}},
	{code: "sk", name: "Slovak", aliases: []string{"slo", "slk"}},
	{code: "sl", name: "Slovenian", aliases: []string{"slv"}},
	{code: "sr", name: "Serbian", aliases: []string{"srp", "scc"}},
	{code: "sv", name: "Swedish", aliases: []string{"swe"}},
	{code: "tr", name: "Turkish", aliases: []string{"tur"}},
	{code: "uk", name: "Ukrainian", aliases: []string{"ukr"}},
	{code: "vi", name: "Vietnamese", aliases: []string{"vie"}},
	{code: "th", name: "Thai", aliases: []string{"tha"}},
	{code: "ta", name: "Tamil", aliases: []string{"tam"}},
	{code: "te", name: "Telugu", aliases: []string{"tel"}},
	{code: "ms", name: "Malay", aliases: []string{"may", "msa"}},
	{code: "tl", name: "Filipino", aliases: []string{"fil"}},
	{code: "gl", name: "Galician", aliases: []string{"glg"}},
	{code: "eu", name: "Basque", aliases: []string{"baq", "eus"}},
	{code: "ca", name: "Catalan", aliases: []string{"cat"}},
	{code: "kn", name: "Kannada", aliases: []string{"kan"}},
	{code: "ml", name: "Malayalam", aliases: []string{"mal"}},
	{code: "hi", name: "Hindi", aliases: []string{"hin"}},
	{code: "bn", name: "Bengali", aliases: []string{"ben"}},
	{code: "ur", name: "Urdu", aliases: []string{"urd"}},
	{code: "fa", name: "Persian", aliases: []string{"per", "fas"}},
	{code: "sw", name: "Swahili", aliases: []string{"swa"}},
	{code: "af", name: "Afrikaans", aliases: []string{"afr"}},
	{code: "sq", name: "Albanian", aliases: []string{"sqi", "alb"}},
	{code: "hy", name: "Armenian", aliases: []string{"arm", "hye"}},
	{code: "az", name: "Azerbaijani", aliases: []string{"aze"}},
	{code: "be", name: "Belarusian", aliases: []string{"bel"}},
	{code: "bs", name: "Bosnian", aliases: []string{"bos"}},
	{code: "my", name: "Burmese", aliases: []string{"bur", "mya"}},
	{code: "cy", name: "Welsh", aliases: []string{"cym", "wel"}},
	{code: "eo", name: "Esperanto", aliases: []string{"epo"}},
	{code: "ka", name: "Georgian", aliases: []string{"geo", "kat"}},
	{code: "gu", name: "Gujarati", aliases: []string{"guj"}},
	{code: "is", name: "Icelandic", aliases: []string{"ice", "isl"}},
	{code: "kk", name: "Kazakh", aliases: []string{"kaz"}},
	{code: "km", name: "Khmer", aliases: []string{"khm"}},
	{code: "lo", name: "Lao", aliases: []string{"lao"}},
	{code: "la", name: "Latin", aliases: []string{"lat"}},
	{code: "mr", name: "Marathi", aliases: []string{"mar"}},
	{code: "mn", name: "Mongolian", aliases: []string{"mon"}},
	{code: "ne", name: "Nepali", aliases: []string{"nep"}},
	{code: "pa", name: "Punjabi", aliases: []string{"pan"}},
	{code: "si", name: "Sinhala", aliases: []string{"sin"}},
	{code: "uz", name: "Uzbek", aliases: []string{"uzb"}},
	{code: "yi", name: "Yiddish", aliases: []string{"yid"}},
	{code: "zu", name: "Zulu", aliases: []string{"zul"}},
	{code: "am", name: "Amharic", aliases: []string{"amh"}},
	{code: "sh", name: "Serbo-Croatian", aliases: []string{"hbs"}},
}

var (
	codeByAlias = map[string]string{}
	nameByCode  = map[string]string{}
)

func init() {
	for _, l := range languages {
		codeByAlias[l.code] = l.code
		codeByAlias[strings.ToLower(l.name)] = l.code
		nameByCode[l.code] = l.name
		for _, alias := range l.aliases {
			codeByAlias[alias] = l.code
		}
	}
}

// Normalize maps an ISO 639-1/639-2 code or English language name to its
// canonical two-letter code: "eng", "English", "EN" and "en-US" all
// normalize to "en". Input is trimmed and lowercased; the whole value is
// tried first ("Serbo-Croatian"), then its first run of letters, which makes
// region/script subtags and trailing annotations irrelevant ("English [SDH]"
// yields "en"). Empty, "und", "unknown" and unrecognized values return "".
func Normalize(code string) string {
	trimmed := strings.ToLower(strings.TrimSpace(code))
	if canonical := codeByAlias[trimmed]; canonical != "" {
		return canonical
	}
	token := firstWord(code)
	if token == "" || token == "und" || token == "unknown" {
		return ""
	}
	return codeByAlias[token]
}

// IsEnglish reports whether code normalizes to English.
func IsEnglish(code string) bool {
	return Normalize(code) == "en"
}

// Label returns the English name of a recognized language ("English",
// "German", ...). Unrecognized non-empty input is returned trimmed; empty,
// "und" and "unknown" input returns "".
func Label(code string) string {
	trimmed := strings.TrimSpace(code)
	if trimmed == "" {
		return ""
	}
	if canonical := codeByAlias[strings.ToLower(trimmed)]; canonical != "" {
		return nameByCode[canonical]
	}
	token := firstWord(code)
	if token == "und" || token == "unknown" {
		return ""
	}
	if canonical := codeByAlias[token]; canonical != "" {
		return nameByCode[canonical]
	}
	return trimmed
}

// firstWord returns the first run of letters in s, lowercased. It is what
// lets "en-US", "pt_BR" and "English [SDH]" resolve to their language token.
func firstWord(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	start := -1
	for i, r := range s {
		if unicode.IsLetter(r) {
			if start < 0 {
				start = i
			}
			continue
		}
		if start >= 0 {
			return s[start:i]
		}
	}
	if start >= 0 {
		return s[start:]
	}
	return ""
}
