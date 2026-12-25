package channel

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/carterworks/podmaker/internal/store"
)

const (
	channelA = "UCaaaaaaaaaaaaaaaaaaaaaa"
	channelB = "UCbbbbbbbbbbbbbbbbbbbbbb"
)

func newTestClient(t *testing.T, handler http.HandlerFunc) *Client {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	c := NewClient("test")
	c.base = srv.URL
	return c
}

func newTestPoller(t *testing.T, client *Client) (*Poller, *store.Store, *[]string) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var queued []string
	p := NewPoller(st, client, func(id string) { queued = append(queued, id) }, time.Hour, slog.New(slog.NewTextHandler(io.Discard, nil)))
	p.gap = 0
	return p, st, &queued
}

func subscribe(t *testing.T, st *store.Store, c *Client, channelID, feedID string, since time.Time) {
	t.Helper()
	_, err := st.Subscribe(store.Channel{
		ID: channelID, Title: channelID, FeedURL: c.base + "/feeds/videos.xml?channel_id=" + channelID,
	}, store.Subscription{FeedID: feedID, Since: since})
	if err != nil {
		t.Fatal(err)
	}
}

func makeDue(t *testing.T, st *store.Store, id string) {
	t.Helper()
	if _, err := st.UpdateChannel(id, func(ch *store.Channel) { ch.NextCheck = time.Time{} }); err != nil {
		t.Fatal(err)
	}
}

func entry(id, path string, published time.Time) string {
	return fmt.Sprintf(`<entry><yt:videoId>%s</yt:videoId><title>Video %s</title>
<link rel="alternate" href="https://www.youtube.com/%s%s"/><published>%s</published>
<media:group><media:title>other</media:title></media:group></entry>`, id, id, path, id, published.Format(time.RFC3339))
}

func atom(entries ...string) string {
	return `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom"><title>A Channel</title>` +
		strings.Join(entries, "") + `</feed>`
}

func TestPath(t *testing.T) {
	tests := map[string]string{
		"https://www.youtube.com/@jawed":                       "/@jawed",
		"https://m.youtube.com/@jawed/videos?view=0":           "/@jawed",
		" https://youtube.com/channel/" + channelA + "/about ": "/channel/" + channelA,
		"https://www.youtube.com/c/SomeName":                   "/c/SomeName",
		"https://www.youtube.com/user/SomeName/":               "/user/SomeName",
		"https://www.youtube.com/channel/nope":                 "",
		"https://www.youtube.com/@":                            "",
		"https://www.youtube.com/c/..":                         "/c/..",
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ":          "",
		"https://www.youtube.com/playlist?list=PL1":            "",
		"https://evil.example/@jawed":                          "",
		"https://www.youtube.com.evil.example/@jawed":          "",
		"youtube": "",
	}
	for in, want := range tests {
		if got, ok := Path(in); got != want || ok != (want != "") {
			t.Errorf("Path(%q) = %q, %v; want %q", in, got, ok, want)
		}
	}
}

func TestDiscover(t *testing.T) {
	page := `<meta property="og:title" content="Q &amp; A"><meta property="og:image" content="https://yt3.googleusercontent.com/x=s900-c">
<link rel="alternate" type="application/rss+xml" title="RSS" href="https://www.youtube.com/feeds/videos.xml?channel_id=` + channelA + `">`
	client := newTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.UserAgent(), "PodMaker/") {
			t.Errorf("unexpected user agent %q", r.UserAgent())
		}
		switch r.URL.Path {
		case "/@qa", "/channel/" + channelA:
			io.WriteString(w, page)
		case "/oembed":
			if strings.Contains(r.URL.Query().Get("url"), "noembed0000") {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			io.WriteString(w, `{"author_url":"https://www.youtube.com/@qa"}`)
		case "/watch":
			io.WriteString(w, `{"channelId":"`+channelA+`"}`)
		case "/@nofeed":
			io.WriteString(w, "<html></html>")
		default:
			http.NotFound(w, r)
		}
	})
	for _, link := range []string{
		"https://www.youtube.com/@qa/videos",
		"https://youtu.be/dQw4w9WgXcQ",
		"https://youtu.be/noembed0000",
	} {
		info, err := client.Discover(context.Background(), link)
		if err != nil {
			t.Fatalf("Discover(%q): %v", link, err)
		}
		if info.ID != channelA || info.Title != "Q & A" || info.FeedURL != client.base+"/feeds/videos.xml?channel_id="+channelA {
			t.Fatalf("Discover(%q) = %+v", link, info)
		}
	}
	for _, link := range []string{"https://www.youtube.com/@missing", "https://www.youtube.com/@nofeed"} {
		if _, err := client.Discover(context.Background(), link); err == nil {
			t.Errorf("Discover(%q) succeeded", link)
		}
	}
	if _, err := client.Discover(context.Background(), "https://vimeo.com/1"); !errors.Is(err, ErrNotYouTube) {
		t.Errorf("unexpected error for another site: %v", err)
	}
}

func TestAvatarHosts(t *testing.T) {
	for host, want := range map[string]bool{
		"yt3.googleusercontent.com": true, "yt3.ggpht.com": true,
		"localhost": false, "evilggpht.com": false, "yt3.ggpht.com.evil.example": false,
	} {
		if isAvatarHost(host) != want {
			t.Errorf("isAvatarHost(%q) != %v", host, want)
		}
	}
}

func TestPollAddsOnlyNewFullVideosOnce(t *testing.T) {
	since := time.Now().Add(-time.Hour)
	body := atom(
		entry("newvideo001", "watch?v=", since.Add(time.Minute)),
		entry("newshort001", "shorts/", since.Add(time.Minute)),
		entry("oldvideo001", "watch?v=", since.Add(-time.Minute)),
	)
	requests := 0
	client := newTestClient(t, func(w http.ResponseWriter, _ *http.Request) {
		requests++
		io.WriteString(w, body)
	})
	p, st, queued := newTestPoller(t, client)
	subscribe(t, st, client, channelA, "feed1", since)
	subscribe(t, st, client, channelA, "feed2", since)
	subscribe(t, st, client, channelB, "feed1", time.Now())

	p.checkDue(context.Background())
	if requests != 2 {
		t.Fatalf("made %d requests for 2 channels", requests)
	}
	if len(*queued) != 2 {
		t.Fatalf("queued %d episodes, want one per following feed", len(*queued))
	}
	ep := st.ListByFeed("feed1")[0]
	if ep.SourceURL != "https://www.youtube.com/watch?v=newvideo001" || ep.Title != "Video newvideo001" || ep.Status != store.StatusQueued {
		t.Fatalf("unexpected episode %+v", ep)
	}

	if _, err := st.Delete(ep.ID); err != nil {
		t.Fatal(err)
	}
	makeDue(t, st, channelA)
	p.checkDue(context.Background())
	if len(*queued) != 2 {
		t.Fatal("a removed episode was added again")
	}
}

func TestPollSendsValidatorsAndHonorsFreshness(t *testing.T) {
	requests := 0
	client := newTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		requests++
		w.Header().Set("Cache-Control", "public, max-age=18000")
		if requests == 1 {
			w.Header().Set("ETag", `"v1"`)
			w.Header().Set("Last-Modified", "Thu, 24 Dec 2026 00:00:00 GMT")
			io.WriteString(w, atom())
			return
		}
		if r.Header.Get("If-None-Match") != `"v1"` || r.Header.Get("If-Modified-Since") != "Thu, 24 Dec 2026 00:00:00 GMT" {
			t.Errorf("request was not conditional: %v", r.Header)
		}
		w.WriteHeader(http.StatusNotModified)
	})
	p, st, _ := newTestPoller(t, client)
	subscribe(t, st, client, channelA, "feed1", time.Now())

	p.checkDue(context.Background())
	p.checkDue(context.Background())
	if requests != 1 {
		t.Fatalf("made %d requests while the feed was fresh", requests)
	}
	for range 2 {
		makeDue(t, st, channelA)
		p.checkDue(context.Background())
	}
	ch, _ := st.GetChannel(channelA)
	if requests != 3 || ch.Error != "" || ch.ETag != `"v1"` {
		t.Fatalf("after 304s: requests=%d channel=%+v", requests, ch)
	}
	if wait := time.Until(ch.NextCheck); wait < 4*time.Hour+59*time.Minute {
		t.Fatalf("next check in %v ignores max-age of 5h", wait)
	}

	reopened, err := store.Open(st.Dir())
	if err != nil {
		t.Fatal(err)
	}
	if saved, _ := reopened.GetChannel(channelA); !saved.NextCheck.Equal(ch.NextCheck) || saved.ETag != ch.ETag {
		t.Fatalf("restart would check early: %+v", saved)
	}
}

func TestThrottlingPausesEveryChannel(t *testing.T) {
	requests := 0
	client := newTestClient(t, func(w http.ResponseWriter, _ *http.Request) {
		requests++
		w.Header().Set("Retry-After", "36000")
		w.WriteHeader(http.StatusTooManyRequests)
	})
	p, st, _ := newTestPoller(t, client)
	subscribe(t, st, client, channelA, "feed1", time.Now())
	subscribe(t, st, client, channelB, "feed1", time.Now())

	p.checkDue(context.Background())
	if requests != 1 {
		t.Fatalf("made %d requests after being told to slow down", requests)
	}
	for _, ch := range st.ListChannels() {
		if wait := time.Until(ch.NextCheck); wait < 9*time.Hour+59*time.Minute {
			t.Errorf("%s next check in %v ignores Retry-After of 10h", ch.ID, wait)
		}
	}
}

func TestFailuresBackOffAndRecover(t *testing.T) {
	status := http.StatusNotFound
	client := newTestClient(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		io.WriteString(w, atom())
	})
	p, st, _ := newTestPoller(t, client)
	subscribe(t, st, client, channelA, "feed1", time.Now())

	for i, want := range []time.Duration{2, 4, 8, 16, 24, 24} {
		makeDue(t, st, channelA)
		p.checkDue(context.Background())
		ch, _ := st.GetChannel(channelA)
		if wait := time.Until(ch.NextCheck); wait < want*time.Hour-time.Minute || wait > want*time.Hour*11/10+time.Minute {
			t.Errorf("failure %d: next check in %v, want about %dh", i+1, wait, want)
		}
	}
	status = http.StatusOK
	makeDue(t, st, channelA)
	p.checkDue(context.Background())
	if ch, _ := st.GetChannel(channelA); ch.Failures != 0 || ch.Error != "" {
		t.Fatalf("did not recover: %+v", ch)
	}
}
