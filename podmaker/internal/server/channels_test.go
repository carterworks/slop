package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/carterworks/podmaker/internal/store"
)

func TestChannelSubscriptionLifecycle(t *testing.T) {
	s, st, feed := newTestServer(t)
	other, err := st.AddFeed(store.Feed{Title: "Other"})
	if err != nil {
		t.Fatal(err)
	}
	ch := store.Channel{ID: "UC1", Title: "Chan", ImageFile: "channel-UC1.jpg"}
	if _, err := st.Subscribe(ch, store.Subscription{FeedID: feed.ID, Since: time.Now()}); err != nil {
		t.Fatal(err)
	}
	avatar := filepath.Join(st.ImageDir(), ch.ImageFile)
	if err := os.WriteFile(avatar, []byte("img"), 0o644); err != nil {
		t.Fatal(err)
	}

	var state stateResponse
	if err := json.Unmarshal(serve(t, s, "GET", "/api/state", nil).Body.Bytes(), &state); err != nil {
		t.Fatal(err)
	}
	if len(state.Channels) != 1 || state.Channels[0].FeedID != feed.ID {
		t.Fatalf("unexpected channels %+v", state.Channels)
	}
	if code := serve(t, s, "GET", state.Channels[0].ImageURL, nil).Code; code != http.StatusOK {
		t.Fatalf("avatar status %d", code)
	}
	if code := serve(t, s, "GET", s.imageURL(other, ch.ImageFile), nil).Code; code != http.StatusNotFound {
		t.Fatalf("avatar reachable through a feed that isn't subscribed: %d", code)
	}

	path := "/api/feeds/" + feed.ID + "/channels/UC1"
	if code := serve(t, s, "DELETE", path, nil).Code; code != http.StatusNoContent {
		t.Fatalf("unsubscribe status %d", code)
	}
	if code := serve(t, s, "DELETE", path, nil).Code; code != http.StatusNotFound {
		t.Fatalf("second unsubscribe status %d", code)
	}
	if _, err := os.Stat(avatar); !os.IsNotExist(err) {
		t.Fatal("avatar was left behind")
	}
}

func TestSubscribeRejectsOtherSites(t *testing.T) {
	s, _, feed := newTestServer(t)
	rr := serve(t, s, "POST", "/api/feeds/"+feed.ID+"/channels", strings.NewReader(`{"url":"https://vimeo.com/123"}`))
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status %d: %s", rr.Code, rr.Body)
	}
}
