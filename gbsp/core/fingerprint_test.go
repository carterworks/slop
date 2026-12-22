package core_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"gbsp/core"
)

func TestFingerprint(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	a, b := write("a", "aa"), write("b", "bb")
	files := func(paths ...string) map[string]string {
		m := map[string]string{}
		for _, p := range paths {
			m[p] = p
		}
		return m
	}
	fingerprint := func(m map[string]string, extra ...string) string {
		t.Helper()
		got, err := core.Fingerprint(m, extra...)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	base := fingerprint(files(a, b), "v1")

	if got := fingerprint(files(a, b), "v1"); got != base {
		t.Error("the same files changed the digest")
	}
	if got := fingerprint(map[string]string{b: b, a: a}, "v1"); got != base {
		t.Error("the order changed the digest")
	}
	if got := fingerprint(files(a, b), "v2"); got == base {
		t.Error("another extra kept the digest")
	}
	if got := fingerprint(map[string]string{"x": a, "y": b}, "v1"); got == base {
		t.Error("other names kept the digest")
	}
	if got := fingerprint(files(a), "v1"); got == base {
		t.Error("a removed file kept the digest")
	}
	if got := fingerprint(files(a, b, write("c", "")), "v1"); got == base {
		t.Error("an added file kept the digest")
	}
	renamed := filepath.Join(dir, "renamed")
	if err := os.Rename(b, renamed); err != nil {
		t.Fatal(err)
	}
	if got := fingerprint(files(a, renamed), "v1"); got == base {
		t.Error("a renamed file kept the digest")
	}
	if err := os.Rename(renamed, b); err != nil {
		t.Fatal(err)
	}

	later := time.Now().Add(time.Hour)
	if err := os.Chtimes(b, later, later); err != nil {
		t.Fatal(err)
	}
	if got := fingerprint(files(a, b), "v1"); got == base {
		t.Error("a touched file kept the digest")
	}

	write("b", "bbb")
	if got := fingerprint(files(a, b), "v1"); got == base {
		t.Error("a resized file kept the digest")
	}

	if _, err := core.Fingerprint(files(a, filepath.Join(dir, "missing"))); err == nil {
		t.Error("a missing file was not an error")
	}
}
