package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/carterworks/podmaker/internal/channel"
	"github.com/carterworks/podmaker/internal/store"
)

type channelView struct {
	ID          string    `json:"id"`
	FeedID      string    `json:"feedId"`
	Title       string    `json:"title"`
	URL         string    `json:"url"`
	ImageURL    string    `json:"imageUrl,omitempty"`
	LastChecked time.Time `json:"lastChecked,omitzero"`
	NextCheck   time.Time `json:"nextCheck,omitzero"`
	Error       string    `json:"error,omitempty"`
}

func (s *Server) channelViews(feeds []store.Feed) []channelView {
	views := []channelView{}
	channels := s.store.ListChannels()
	for _, feed := range feeds {
		for _, ch := range channels {
			if ch.FollowedBy(feed.ID) {
				views = append(views, s.channelView(ch, feed))
			}
		}
	}
	return views
}

func (s *Server) channelView(ch store.Channel, feed store.Feed) channelView {
	view := channelView{
		ID:          ch.ID,
		FeedID:      feed.ID,
		Title:       ch.Title,
		URL:         ch.URL,
		LastChecked: ch.LastChecked,
		NextCheck:   ch.NextCheck,
		Error:       ch.Error,
	}
	if ch.ImageFile != "" {
		view.ImageURL = s.imageURL(feed, ch.ImageFile)
	}
	return view
}

func (s *Server) handleSubscribe(w http.ResponseWriter, r *http.Request) {
	feed, ok := s.store.GetFeed(r.PathValue("id"))
	if !ok {
		http.NotFound(w, r)
		return
	}
	var req struct {
		URL string `json:"url"`
	}
	if !readJSON(w, r, &req) {
		return
	}

	info, err := s.youtube.Discover(r.Context(), req.URL)
	if errors.Is(err, channel.ErrNotYouTube) {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err != nil {
		s.logger.Warn("find channel feed", "error", err)
		http.Error(w, "couldn't find that channel: "+err.Error(), http.StatusBadGateway)
		return
	}

	ch := store.Channel{ID: info.ID, Title: info.Title, URL: info.URL, FeedURL: info.FeedURL}
	if _, known := s.store.GetChannel(info.ID); !known {
		ch.ImageFile = s.saveChannelImage(r.Context(), info)
	}
	ch, err = s.store.Subscribe(ch, store.Subscription{FeedID: feed.ID, Since: time.Now().UTC()})
	if errors.Is(err, store.ErrAlreadySubscribed) {
		http.Error(w, info.Title+" is already subscribed in this feed", http.StatusConflict)
		return
	}
	if err != nil {
		s.internalError(w, "save subscription", err)
		return
	}
	s.poller.Wake()
	s.logger.Info("channel subscribed", "channel", ch.Title, "feed_id", feed.ID, "rss", ch.FeedURL)
	s.writeJSON(w, http.StatusCreated, s.channelView(ch, feed))
}

func (s *Server) saveChannelImage(ctx context.Context, info channel.Info) string {
	if info.ImageURL == "" {
		return ""
	}
	data, ext, err := s.youtube.FetchImage(ctx, info.ImageURL)
	if err != nil {
		s.logger.Warn("fetch channel avatar", "channel", info.Title, "error", err)
		return ""
	}
	name := "channel-" + info.ID + ext
	if err := os.WriteFile(filepath.Join(s.store.ImageDir(), name), data, 0o644); err != nil {
		s.logger.Warn("save channel avatar", "channel", info.Title, "error", err)
		return ""
	}
	return name
}

func (s *Server) handleUnsubscribe(w http.ResponseWriter, r *http.Request) {
	ch, err := s.store.Unsubscribe(r.PathValue("channel"), r.PathValue("id"))
	if errors.Is(err, store.ErrChannelNotFound) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		s.internalError(w, "remove subscription", err)
		return
	}
	if len(ch.Subscriptions) == 0 {
		s.removeImageFile(ch.ImageFile)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) isChannelImage(feedID, name string) bool {
	for _, ch := range s.store.ListChannels() {
		if ch.ImageFile == name && ch.FollowedBy(feedID) {
			return true
		}
	}
	return false
}
