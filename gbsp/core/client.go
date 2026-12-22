package core

import (
	"embed"
	"io/fs"
)

//go:embed notbuilt
var notBuilt embed.FS

// BuiltClient returns the client a game plugin embeds under client/dist, or a page saying it was
// not built when the embed holds only the tracked .gitignore a fresh clone has.
func BuiltClient(embedded fs.FS) fs.FS {
	built, err := fs.Sub(embedded, "client/dist")
	if err != nil {
		panic(err)
	}
	if _, err := fs.Stat(built, "index.html"); err == nil {
		return built
	}
	placeholder, err := fs.Sub(notBuilt, "notbuilt")
	if err != nil {
		panic(err)
	}
	return placeholder
}
