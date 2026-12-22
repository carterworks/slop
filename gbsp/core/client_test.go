package core_test

import (
	"io/fs"
	"strings"
	"testing"
	"testing/fstest"

	"gbsp/core"
)

func TestBuiltClientServesTheBuildWhenThereIsOne(t *testing.T) {
	embedded := fstest.MapFS{
		"client/dist/index.html": {Data: []byte("built")},
		"client/dist/app.js":     {Data: []byte("js")},
	}
	got, err := fs.ReadFile(core.BuiltClient(embedded), "index.html")
	if err != nil || string(got) != "built" {
		t.Fatalf("got %q, %v", got, err)
	}
}

func TestBuiltClientServesAPlaceholderOnAFreshClone(t *testing.T) {
	embedded := fstest.MapFS{"client/dist/.gitignore": {Data: []byte("*\n!.gitignore\n")}}
	got, err := fs.ReadFile(core.BuiltClient(embedded), "index.html")
	if err != nil || !strings.Contains(string(got), "pnpm build") {
		t.Fatalf("got %q, %v", got, err)
	}
}
