package core

import (
	"testing"
	"time"
)

func SetLocateRetry(t testing.TB, d time.Duration) {
	old := locateRetry
	locateRetry = d
	t.Cleanup(func() { locateRetry = old })
}

func SetOutsideResponseHeaderTimeout(t testing.TB, d time.Duration) {
	old := outsideTransport.ResponseHeaderTimeout
	outsideTransport.ResponseHeaderTimeout = d
	t.Cleanup(func() { outsideTransport.ResponseHeaderTimeout = old })
}

func SetDocumentIntervals(t testing.TB, poll, keepalive time.Duration) {
	oldPoll, oldKeepalive := pollInterval, keepaliveInterval
	pollInterval, keepaliveInterval = poll, keepalive
	t.Cleanup(func() { pollInterval, keepaliveInterval = oldPoll, oldKeepalive })
}

func LookupDone(t testing.TB) <-chan struct{} {
	done := make(chan struct{}, 64)
	old := lookupDone
	lookupDone = func() {
		select {
		case done <- struct{}{}:
		default:
		}
	}
	t.Cleanup(func() { lookupDone = old })
	return done
}

var WithOwnProfile = withOwnProfile
