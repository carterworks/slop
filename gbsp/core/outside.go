package core

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Outside is a game plugin that runs as its own program, in any language, outside this repo.
// The hub forwards each GET and HEAD under /<ID>/ to it with the prefix stripped; its author starts it.
type Outside struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Address is where the program listens, as host:port.
	Address string `json:"address"`
}

// UnmarshalJSON rejects an address that is not host:port at startup, where a typo would otherwise
// read as "program not running".
func (o *Outside) UnmarshalJSON(data []byte) error {
	type plain Outside
	if err := json.Unmarshal(data, (*plain)(o)); err != nil {
		return err
	}
	host, port, err := net.SplitHostPort(o.Address)
	if _, numeric := strconv.ParseUint(port, 10, 16); err != nil || host == "" || numeric != nil {
		return fmt.Errorf("outside plugin %q: address %q: want host:port", o.ID, o.Address)
	}
	return nil
}

// The default transport would wait 30 seconds on a machine that is off before saying so.
var outsideTransport = &http.Transport{
	DialContext: (&net.Dialer{Timeout: 3 * time.Second}).DialContext,
	// Event streams send their headers at once, so only a program that never answers waits this long.
	ResponseHeaderTimeout: 30 * time.Second,
}

func (o Outside) proxy() http.Handler {
	target := &url.URL{Scheme: "http", Host: o.Address}
	prefix := "/" + o.ID
	var down atomic.Bool
	return &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(target)
			r.SetXForwarded()
			r.Out.Header.Set("X-Forwarded-Prefix", prefix)
		},
		Transport: outsideTransport,
		ModifyResponse: func(res *http.Response) error {
			down.Store(false)
			if location := res.Header.Get("Location"); strings.HasPrefix(location, "/") && !strings.HasPrefix(location, "//") {
				res.Header.Set("Location", prefix+location)
			}
			if cookies := res.Cookies(); len(cookies) > 0 {
				res.Header.Del("Set-Cookie")
				for _, c := range cookies {
					if strings.HasPrefix(c.Path, "/") {
						c.Path = prefix + c.Path
					}
					res.Header.Add("Set-Cookie", c.String())
				}
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if r.Context().Err() != nil {
				return
			}
			// A browser's EventSource retries every few seconds while the program is down.
			if !down.Swap(true) {
				log.Printf("%s: program is down: %v", o.ID, err)
			}
			status := http.StatusBadGateway
			message := "%[1]s did not answer properly at %[2]s. Reload this page."
			var dialErr *net.OpError
			var timeout interface{ Timeout() bool }
			switch {
			case errors.As(err, &dialErr) && dialErr.Op == "dial":
				message = "%[1]s is not answering at %[2]s. Start it, then reload this page."
			case errors.As(err, &timeout) && timeout.Timeout():
				status = http.StatusGatewayTimeout
				message = "%[1]s did not answer in time at %[2]s. Reload this page, or restart it."
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(status)
			fmt.Fprintf(w, "<!doctype html>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width\">\n<title>%[1]s is unavailable</title>\n<p>"+message+"</p>\n",
				html.EscapeString(o.Name), html.EscapeString(o.Address))
		},
	}
}
