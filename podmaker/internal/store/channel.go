package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"time"
)

// ErrChannelNotFound is returned when no feed is subscribed to a channel.
var ErrChannelNotFound = errors.New("channel not found")

// ErrAlreadySubscribed is returned when a feed already follows a channel.
var ErrAlreadySubscribed = errors.New("already subscribed to that channel")

// maxSeenVideos is far above the 15 entries YouTube lists, so an old video
// that reappears after others are deleted is still recognized.
const maxSeenVideos = 200

// Channel is stored once however many feeds follow it, so that polling costs
// one request per YouTube channel.
type Channel struct {
	ID            string         `json:"id"`
	Title         string         `json:"title"`
	URL           string         `json:"url"`
	FeedURL       string         `json:"feedUrl"`
	ImageFile     string         `json:"imageFile,omitempty"`
	Subscriptions []Subscription `json:"subscriptions"`
	SeenVideoIDs  []string       `json:"seenVideoIds,omitempty"`
	ETag          string         `json:"etag,omitempty"`
	LastModified  string         `json:"lastModified,omitempty"`
	LastChecked   time.Time      `json:"lastChecked,omitzero"`
	NextCheck     time.Time      `json:"nextCheck,omitzero"`
	Failures      int            `json:"failures,omitempty"`
	Error         string         `json:"error,omitempty"`
}

// Subscription records which feed receives a channel's videos. Only videos
// published after Since are added.
type Subscription struct {
	FeedID string    `json:"feedId"`
	Since  time.Time `json:"since"`
}

func (c Channel) FollowedBy(feedID string) bool {
	return slices.ContainsFunc(c.Subscriptions, func(sub Subscription) bool { return sub.FeedID == feedID })
}

func (c *Channel) MarkSeen(videoIDs []string) {
	seen := slices.Clone(c.SeenVideoIDs)
	for _, id := range videoIDs {
		if !slices.Contains(seen, id) {
			seen = append(seen, id)
		}
	}
	c.SeenVideoIDs = seen[max(0, len(seen)-maxSeenVideos):]
}

type channelsDiskState struct {
	Channels []Channel `json:"channels"`
}

func (s *Store) loadChannels() error {
	data, err := os.ReadFile(s.channelsPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read channels: %w", err)
	}
	var state channelsDiskState
	if err := json.Unmarshal(data, &state); err != nil {
		return fmt.Errorf("parse %s: %w", s.channelsPath, err)
	}
	for _, ch := range state.Channels {
		s.channels[ch.ID] = ch
	}
	return nil
}

func (s *Store) ListChannels() []Channel {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return sortedChannels(s.channels)
}

func (s *Store) GetChannel(id string) (Channel, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ch, ok := s.channels[id]
	return ch, ok
}

// Subscribe makes a feed follow a channel. When another feed already follows
// it, the stored polling state is kept and only the subscription is added.
func (s *Store) Subscribe(ch Channel, sub Subscription) (Channel, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if existing, ok := s.channels[ch.ID]; ok {
		if existing.FollowedBy(sub.FeedID) {
			return Channel{}, ErrAlreadySubscribed
		}
		ch = existing
	}
	ch.Subscriptions = append(slices.Clone(ch.Subscriptions), sub)
	return ch, s.putChannel(ch)
}

// Unsubscribe stops a feed following a channel, and forgets the channel once
// no feed follows it. The returned channel has the remaining subscriptions.
func (s *Store) Unsubscribe(channelID, feedID string) (Channel, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	ch, ok := s.channels[channelID]
	if !ok || !ch.FollowedBy(feedID) {
		return Channel{}, ErrChannelNotFound
	}
	ch.Subscriptions = slices.DeleteFunc(slices.Clone(ch.Subscriptions), func(sub Subscription) bool {
		return sub.FeedID == feedID
	})
	if len(ch.Subscriptions) > 0 {
		return ch, s.putChannel(ch)
	}

	next := maps.Clone(s.channels)
	delete(next, channelID)
	if err := s.saveChannels(next); err != nil {
		return Channel{}, err
	}
	s.channels = next
	return ch, nil
}

func (s *Store) UpdateChannel(id string, mutate func(*Channel)) (Channel, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	ch, ok := s.channels[id]
	if !ok {
		return Channel{}, ErrChannelNotFound
	}
	mutate(&ch)
	return ch, s.putChannel(ch)
}

func (s *Store) putChannel(ch Channel) error {
	next := maps.Clone(s.channels)
	next[ch.ID] = ch
	if err := s.saveChannels(next); err != nil {
		return err
	}
	s.channels = next
	return nil
}

func (s *Store) saveChannels(channels map[string]Channel) error {
	state := channelsDiskState{Channels: sortedChannels(channels)}
	return s.writeJSON(s.channelsPath, ".channels-*.json", 0o644, state)
}

func sortedChannels(channels map[string]Channel) []Channel {
	return slices.SortedFunc(maps.Values(channels), func(a, b Channel) int {
		if order := strings.Compare(strings.ToLower(a.Title), strings.ToLower(b.Title)); order != 0 {
			return order
		}
		return strings.Compare(a.ID, b.ID)
	})
}
