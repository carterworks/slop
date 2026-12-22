package main

import (
	"image"
	"image/color"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// terminalPNG draws QR text as a terminal shows it: blocks in a light colour on a dark
// background, which also lies all around the code.
func terminalPNG(t *testing.T, text string) string {
	t.Helper()
	const scale, margin = 4, 8
	lines := strings.Split(strings.TrimSuffix(text, "\n"), "\n")
	width := len([]rune(lines[0]))
	img := image.NewGray(image.Rect(0, 0, (width+2*margin)*scale, (2*len(lines)+2*margin)*scale))
	for y, line := range lines {
		for x, r := range []rune(line) {
			top, bottom := r == '█' || r == '▀', r == '█' || r == '▄'
			for _, half := range []struct {
				light bool
				row   int
			}{{top, 2 * y}, {bottom, 2*y + 1}} {
				if !half.light {
					continue
				}
				for dy := range scale {
					for dx := range scale {
						img.SetGray((x+margin)*scale+dx, (half.row+margin)*scale+dy, color.Gray{255})
					}
				}
			}
		}
	}
	path := filepath.Join(t.TempDir(), "qr.png")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := png.Encode(f, img); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestQRDecodes(t *testing.T) {
	if _, err := exec.LookPath("zbarimg"); err != nil {
		t.Skip("zbarimg is not on PATH; run inside nix develop to decode the QR codes")
	}
	for _, url := range []string{
		"http://a.b:1/",
		"http://10.0.0.2:8787/",
		"http://192.168.1.20:8787/",
		"http://192.168.100.200:65535/big-walk/",
		"http://gaming-pc.local:8787/cyberpunk-2077/?with=a-query&and=more",
		"http://" + strings.Repeat("x", 89) + ".lan:8787/",
	} {
		text, err := qrCode(url)
		if err != nil {
			t.Fatalf("%s: %v", url, err)
		}
		out, err := exec.Command("zbarimg", "--quiet", "--raw", terminalPNG(t, text)).Output()
		if got := strings.TrimSuffix(string(out), "\n"); err != nil || got != url {
			t.Errorf("%s: zbarimg read %q (%v)\n%s", url, got, err, text)
		}
	}
}

func TestQRUsesTheSmallestVersion(t *testing.T) {
	for text, modules := range map[string]int{
		strings.Repeat("x", 14):  21,
		strings.Repeat("x", 15):  25,
		strings.Repeat("x", 106): 41,
	} {
		qr, err := qrCode(text)
		if err != nil {
			t.Fatal(err)
		}
		if width := len([]rune(strings.SplitN(qr, "\n", 2)[0])); width != modules+8 {
			t.Errorf("%d bytes: %d columns, want %d modules and a quiet zone of 4 each side", len(text), width, modules)
		}
	}
	if _, err := qrCode(strings.Repeat("x", 107)); err == nil {
		t.Error("107 bytes encoded, want an error past version 6")
	}
}
