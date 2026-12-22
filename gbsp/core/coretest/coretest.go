// Package coretest holds what the tests of core and of every game plugin share.
package coretest

import (
	"io"
	"net/http"
)

// GetTwice asks for url again at the same moment, on a second connection, so that the race
// detector sees a reader's state used by two requests at once. It returns the first reply once the
// second has ended, so it is not for an event stream, which never does.
func GetTwice(url string) (*http.Response, error) {
	done := make(chan struct{})
	go func() {
		defer close(done)
		if res, err := http.Get(url); err == nil {
			io.Copy(io.Discard, res.Body)
			res.Body.Close()
		}
	}()
	defer func() { <-done }()
	return http.Get(url)
}
