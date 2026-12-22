package main

import (
	"bufio"
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"gbsp/core"
)

const timeout = 100 * time.Millisecond

func shortTimeouts(t *testing.T) {
	oldHeader, oldIdle := headerTimeout, idleTimeout
	headerTimeout, idleTimeout = timeout, timeout
	t.Cleanup(func() { headerTimeout, idleTimeout = oldHeader, oldIdle })
}

func serve(t *testing.T, h http.Handler) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := newServer(h)
	go srv.Serve(listener)
	t.Cleanup(func() { srv.Close() })
	return listener.Addr().String()
}

func TestSilentConnectionIsClosed(t *testing.T) {
	shortTimeouts(t)
	conn, err := net.Dial("tcp", serve(t, http.NotFoundHandler()))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(20 * timeout))
	if _, err := conn.Read(make([]byte, 1)); err == nil || errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("connection that sent nothing was not closed by the hub: %v", err)
	}
}

func TestEventStreamOutlivesTimeouts(t *testing.T) {
	shortTimeouts(t)
	install := t.TempDir()
	handler, err := core.Hub{Games: games, Folders: map[string]core.Folders{"big-walk": {Install: install}}}.Handler()
	if err != nil {
		t.Fatal(err)
	}
	client := http.Client{Timeout: 50 * timeout}
	res, err := client.Get("http://" + serve(t, handler) + "/big-walk/events")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()

	time.Sleep(10 * timeout)
	dir := filepath.Join(install, "BepInEx", "config", "minimap")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "stations.json"), []byte("[]"), 0o644); err != nil {
		t.Fatal(err)
	}
	lines := bufio.NewScanner(res.Body)
	for lines.Scan() {
		if lines.Text() == "data: stations" {
			return
		}
	}
	t.Fatalf("stream ended before the event: %v", lines.Err())
}

func TestQRCodeIsForAHomeNetworkAddress(t *testing.T) {
	for _, c := range []struct {
		ips  []string
		want string
	}{
		{[]string{"172.17.0.1", "100.64.0.9", "192.168.0.20"}, "192.168.0.20"},
		{[]string{"172.17.0.1", "10.0.0.7"}, "10.0.0.7"},
		{[]string{"172.17.0.1"}, "172.17.0.1"},
	} {
		var ips []net.IP
		for _, ip := range c.ips {
			ips = append(ips, net.ParseIP(ip))
		}
		if got := scanAddress(ips); !got.Equal(net.ParseIP(c.want)) {
			t.Errorf("%v: got %v, want %s", c.ips, got, c.want)
		}
	}
}
