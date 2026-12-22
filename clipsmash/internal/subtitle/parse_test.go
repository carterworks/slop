package subtitle

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func mustParse(t *testing.T, parse func(io.Reader) ([]Cue, error), name string) []Cue {
	t.Helper()
	f, err := os.Open(filepath.Join("testdata", name))
	if err != nil {
		t.Fatalf("open fixture %s: %v", name, err)
	}
	defer f.Close()
	cues, err := parse(f)
	if err != nil {
		t.Fatalf("parse %s: %v", name, err)
	}
	return cues
}

func mustFail(t *testing.T, parse func(io.Reader) ([]Cue, error), name string) {
	t.Helper()
	f, err := os.Open(filepath.Join("testdata", name))
	if err != nil {
		t.Fatalf("open fixture %s: %v", name, err)
	}
	defer f.Close()
	if cues, err := parse(f); err == nil {
		t.Fatalf("parse %s: got %d cues, want error", name, len(cues))
	}
}

func mustParseString(t *testing.T, parse func(io.Reader) ([]Cue, error), in string) []Cue {
	t.Helper()
	cues, err := parse(strings.NewReader(in))
	if err != nil {
		t.Fatalf("parse string: %v", err)
	}
	return cues
}

func checkCues(t *testing.T, got, want []Cue) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("cues mismatch:\n got: %+v\nwant: %+v", got, want)
	}
}

func TestParseSRTBasic(t *testing.T) {
	checkCues(t, mustParse(t, ParseSRT, "basic.srt"), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 3500, Text: "Hello there."},
		{Ord: 1, StartMS: 4000, EndMS: 6000, Text: "General Kenobi.\nYou are a bold one."},
	})
}

func TestParseSRTBOMCRLFTags(t *testing.T) {
	checkCues(t, mustParse(t, ParseSRT, "tagged.srt"), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "I have a bad feeling"},
		{Ord: 1, StartMS: 3000, EndMS: 4500, Text: "about this."},
		{Ord: 2, StartMS: 7000, EndMS: 8000, Text: "café — naïve"},
	})
}

func TestParseSRTCrossCueNormalization(t *testing.T) {
	cues := mustParse(t, ParseSRT, "crosscue.srt")
	if len(cues) != 2 {
		t.Fatalf("got %d cues, want 2", len(cues))
	}
	joined := strings.Join([]string{
		NormalizeText(cues[0].Text),
		NormalizeText(cues[1].Text),
	}, " ")
	if joined != "i have a bad feeling about this" {
		t.Fatalf("cross-cue normalized text = %q, want %q", joined, "i have a bad feeling about this")
	}
	if cues[0].StartMS != 12030 || cues[1].EndMS != 16000 {
		t.Fatalf("unexpected timestamps: %+v", cues)
	}
}

func TestParseMalformedInputs(t *testing.T) {
	tests := []struct {
		name  string
		parse func(io.Reader) ([]Cue, error)
		file  string
		input string
	}{
		{"srt empty", ParseSRT, "", ""},
		{"srt garbage", ParseSRT, "garbage.srt", ""},
		{"srt no timestamps", ParseSRT, "notimestamps.srt", ""},
		{"srt all text stripped", ParseSRT, "", "1\n00:00:01,000 --> 00:00:02,000\n{\\an8}\n\n2\n00:00:03,000 --> 00:00:04,000\n<i></i>\n"},
		{"ass empty", ParseASS, "", ""},
		{"ass garbage", ParseASS, "garbage.ass", ""},
		{"vtt empty", ParseVTT, "", ""},
		{"vtt header only", ParseVTT, "", "WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000\n"},
		{"vtt garbage", ParseVTT, "garbage.vtt", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var reader io.Reader = strings.NewReader(tt.input)
			if tt.file != "" {
				f, err := os.Open(filepath.Join("testdata", tt.file))
				if err != nil {
					t.Fatalf("open fixture: %v", err)
				}
				defer f.Close()
				reader = f
			}
			if cues, err := tt.parse(reader); err == nil {
				t.Fatalf("got %d cues, want error", len(cues))
			}
		})
	}
}

func TestParseSRTMalformedTimestampEndsBlock(t *testing.T) {
	checkCues(t, mustParse(t, ParseSRT, "malformed.srt"), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "First cue"},
		{Ord: 1, StartMS: 6000, EndMS: 7000, Text: "Third cue"},
	})
}

func TestParseSRTEndBeforeStart(t *testing.T) {
	checkCues(t, mustParse(t, ParseSRT, "endbeforestart.srt"), []Cue{
		{Ord: 0, StartMS: 5000, EndMS: 5000, Text: "Backwards cue"},
		{Ord: 1, StartMS: 7000, EndMS: 8000, Text: "Forward cue"},
	})
}

func TestParseSRTTimestampAndLineEndings(t *testing.T) {
	// CR-only line endings, one-digit hour, dot millisecond separator, an
	// optional missing index line, and no trailing newline.
	in := "1\r0:00:01.5 --> 00:00:02.250\rDot separator\r\r2\r00:00:03,000 --> 00:00:04,000\rCR only\r\r00:00:05,000 --> 00:00:06,000\rNo index, no trailing newline"
	checkCues(t, mustParseString(t, ParseSRT, in), []Cue{
		{Ord: 0, StartMS: 1500, EndMS: 2250, Text: "Dot separator"},
		{Ord: 1, StartMS: 3000, EndMS: 4000, Text: "CR only"},
		{Ord: 2, StartMS: 5000, EndMS: 6000, Text: "No index, no trailing newline"},
	})
}

func TestParseSRTBlankLinesInsideBlock(t *testing.T) {
	// The optional index line is recognized, text lines are trimmed, and the
	// block ends at a blank line.
	in := "1\r\n00:00:01,000 --> 00:00:02,000\r\n   spaced text   \r\nsecond line\r\n"
	checkCues(t, mustParseString(t, ParseSRT, in), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "spaced text\nsecond line"},
	})
}

func TestParseSRTStrayLineBeforeIndex(t *testing.T) {
	// A stray line before an otherwise valid index + timestamp block is
	// skipped rather than losing the cue.
	in := "junk\n1\n00:00:01,000 --> 00:00:02,000\nTolerant text\n"
	checkCues(t, mustParseString(t, ParseSRT, in), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "Tolerant text"},
	})
}

func TestParseASSNonDefaultFormat(t *testing.T) {
	checkCues(t, mustParse(t, ParseASS, "events.ass"), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 3500, Text: "Hello, there."},
		{Ord: 1, StartMS: 4000, EndMS: 6000, Text: "Second line\nwith a break."},
		{Ord: 2, StartMS: 9000, EndMS: 10000, Text: "Comma, comma, comma."},
		{Ord: 3, StartMS: 12000, EndMS: 13000, Text: "non breaking space"},
	})
}

func TestParseASSDefaultFormat(t *testing.T) {
	checkCues(t, mustParse(t, ParseASS, "noformat.ass"), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2500, Text: "Default order works."},
		{Ord: 1, StartMS: 3000, EndMS: 4000, Text: "Second default cue."},
	})
}

func TestParseASSMalformed(t *testing.T) {
	mustFail(t, ParseASS, "garbage.ass")
}

func TestParseASSEscapes(t *testing.T) {
	in := `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,one\Ntwo\nthree\hfour
`
	checkCues(t, mustParseString(t, ParseASS, in), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "one\ntwo\nthree four"},
	})
}

func TestParseVTT(t *testing.T) {
	checkCues(t, mustParse(t, ParseVTT, "cues.vtt"), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 3000, Text: "Hello there."},
		{Ord: 1, StartMS: 2000, EndMS: 4000, Text: "Second cue\nwith two lines"},
	})
}

func TestParseVTTMalformed(t *testing.T) {
	mustFail(t, ParseVTT, "garbage.vtt")
}

func TestParseVTTMinimal(t *testing.T) {
	// No WEBVTT header, no cue identifier, no trailing newline.
	in := "00:00:01.000 --> 00:00:02.000\nNo header, no identifier"
	checkCues(t, mustParseString(t, ParseVTT, in), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "No header, no identifier"},
	})
}

func TestParseVTTSkipsNoteWithArrow(t *testing.T) {
	in := "WEBVTT\n\nNOTE 1.0 --> 2.0\nignored\n\n00:00:03.000 --> 00:00:04.000\nkept\n"
	checkCues(t, mustParseString(t, ParseVTT, in), []Cue{
		{Ord: 0, StartMS: 3000, EndMS: 4000, Text: "kept"},
	})
}

func TestParseVTTEndBeforeStart(t *testing.T) {
	in := "WEBVTT\n\n00:00:05.000 --> 00:00:03.000\nBackwards\n"
	checkCues(t, mustParseString(t, ParseVTT, in), []Cue{
		{Ord: 0, StartMS: 5000, EndMS: 5000, Text: "Backwards"},
	})
}

// errReader always fails, exercising reader error propagation.
type errReader struct{}

func (errReader) Read([]byte) (int, error) { return 0, errors.New("boom") }

func TestParseReadError(t *testing.T) {
	for name, parse := range map[string]func(io.Reader) ([]Cue, error){
		"srt": ParseSRT,
		"ass": ParseASS,
		"vtt": ParseVTT,
	} {
		if cues, err := parse(errReader{}); err == nil {
			t.Fatalf("Parse %s: got %d cues, want read error", name, len(cues))
		}
	}
}

func TestParseSRTUnclosedDelimiters(t *testing.T) {
	// Unclosed braces and angle brackets are ordinary text, not tags.
	in := "00:00:01,000 --> 00:00:02,000\nkeep {this\nand 2 < 3\n"
	checkCues(t, mustParseString(t, ParseSRT, in), []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "keep {this\nand 2 < 3"},
	})
}

func TestParseASSSkipsShortDialogue(t *testing.T) {
	// A Dialogue line with fewer fields than the Format line is malformed.
	in := "[Events]\nFormat: Layer, Start, End, Text\nDialogue: 0,0:00:01.00,0:00:02.00\n"
	if cues, err := ParseASS(strings.NewReader(in)); err == nil {
		t.Fatalf("got %d cues, want error", len(cues))
	}
}

func TestParseASSSingleDigitCentiseconds(t *testing.T) {
	in := "[Events]\nDialogue: 0,0:00:01.5,0:00:02.55,Default,,0,0,0,,Deciseconds\n"
	checkCues(t, mustParseString(t, ParseASS, in), []Cue{
		{Ord: 0, StartMS: 1500, EndMS: 2550, Text: "Deciseconds"},
	})
}

func TestParseDispatch(t *testing.T) {
	srt := "00:00:01,000 --> 00:00:02,000\nHi\n"
	for _, format := range []string{"srt", "SRT", "SubRip", "sUbRiP", " subrip "} {
		cues, err := Parse(format, strings.NewReader(srt))
		if err != nil || len(cues) != 1 {
			t.Fatalf("Parse(%q) = %d cues, %v", format, len(cues), err)
		}
	}

	ass := "[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hi\n"
	for _, format := range []string{"ass", "SSA", "Ass"} {
		cues, err := Parse(format, strings.NewReader(ass))
		if err != nil || len(cues) != 1 {
			t.Fatalf("Parse(%q) = %d cues, %v", format, len(cues), err)
		}
	}

	vtt := "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n"
	for _, format := range []string{"vtt", "WebVTT", "VTT"} {
		cues, err := Parse(format, strings.NewReader(vtt))
		if err != nil || len(cues) != 1 {
			t.Fatalf("Parse(%q) = %d cues, %v", format, len(cues), err)
		}
	}

	for _, format := range []string{"lrc", "", "srt2", "txt"} {
		if cues, err := Parse(format, strings.NewReader("")); err == nil {
			t.Fatalf("Parse(%q) = %d cues, want error", format, len(cues))
		}
	}
}
