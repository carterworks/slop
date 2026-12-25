package channel

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/carterworks/podmaker/internal/download"
	"github.com/carterworks/podmaker/internal/store"
)

const (
	defaultRequestGap = 3 * time.Second
	maxBackoff        = 24 * time.Hour
	maxServerDelay    = 7 * 24 * time.Hour
	maxIdleWait       = time.Hour
)

// Poller checks subscribed channels one at a time and queues their new videos.
type Poller struct {
	store    *store.Store
	client   *Client
	enqueue  func(episodeID string)
	interval time.Duration
	gap      time.Duration
	logger   *slog.Logger
	wake     chan struct{}
}

func NewPoller(st *store.Store, client *Client, enqueue func(string), interval time.Duration, logger *slog.Logger) *Poller {
	return &Poller{
		store:    st,
		client:   client,
		enqueue:  enqueue,
		interval: interval,
		gap:      defaultRequestGap,
		logger:   logger,
		wake:     make(chan struct{}, 1),
	}
}

func (p *Poller) Start(ctx context.Context) {
	go func() {
		for ctx.Err() == nil {
			p.checkDue(ctx)
			select {
			case <-ctx.Done():
			case <-p.wake:
			case <-time.After(p.untilNextCheck()):
			}
		}
	}()
}

// Wake makes the poller look for due channels now, for example after a new
// subscription. It never checks a channel early.
func (p *Poller) Wake() {
	select {
	case p.wake <- struct{}{}:
	default:
	}
}

func (p *Poller) untilNextCheck() time.Duration {
	wait := maxIdleWait
	for _, ch := range p.store.ListChannels() {
		wait = min(wait, time.Until(ch.NextCheck))
	}
	// The floor keeps a failing disk, which never saves NextCheck, from
	// turning into a tight request loop.
	return max(wait, time.Minute)
}

func (p *Poller) checkDue(ctx context.Context) {
	checked := false
	for _, listed := range p.store.ListChannels() {
		// Read again: an earlier check may have postponed every channel.
		ch, ok := p.store.GetChannel(listed.ID)
		if !ok || ch.NextCheck.After(time.Now()) {
			continue
		}
		if checked {
			select {
			case <-ctx.Done():
				return
			case <-time.After(p.gap):
			}
		}
		checked = true
		p.check(ctx, ch)
		if ctx.Err() != nil {
			return
		}
	}
}

func (p *Poller) check(ctx context.Context, ch store.Channel) {
	result, err := p.client.FetchFeed(ctx, ch.FeedURL, Validators{ETag: ch.ETag, LastModified: ch.LastModified})
	if ctx.Err() != nil {
		return
	}
	if err == nil && !result.NotModified {
		err = p.addNewVideos(ch.ID, result.Videos)
	}
	if err != nil {
		p.recordFailure(ch, err)
		return
	}

	now := time.Now().UTC()
	p.update(ch.ID, func(ch *store.Channel) {
		if result.Title != "" {
			ch.Title = result.Title
		}
		ids := make([]string, 0, len(result.Videos))
		for _, video := range result.Videos {
			ids = append(ids, video.ID)
		}
		ch.MarkSeen(ids)
		ch.ETag = result.Validators.ETag
		ch.LastModified = result.Validators.LastModified
		ch.LastChecked = now
		ch.NextCheck = now.Add(withJitter(max(p.interval, result.FreshFor)))
		ch.Failures = 0
		ch.Error = ""
	})
}

func (p *Poller) recordFailure(ch store.Channel, err error) {
	delay := min(p.interval<<min(ch.Failures+1, 6), maxBackoff)
	var status *StatusError
	throttled := errors.As(err, &status) && status.Throttled()
	if throttled {
		delay = max(delay, status.RetryAfter)
	}
	now := time.Now().UTC()
	next := now.Add(withJitter(delay))
	p.logger.Warn("channel check failed", "channel", ch.Title, "error", err, "next_check", next)
	p.update(ch.ID, func(ch *store.Channel) {
		ch.LastChecked = now
		ch.NextCheck = next
		ch.Failures++
		ch.Error = err.Error()
	})
	if !throttled {
		return
	}
	// Every channel is on the same host, so asking for the others would
	// ignore the request to slow down.
	for _, other := range p.store.ListChannels() {
		if other.NextCheck.Before(next) {
			p.update(other.ID, func(ch *store.Channel) { ch.NextCheck = next })
		}
	}
}

func (p *Poller) update(id string, mutate func(*store.Channel)) {
	if _, err := p.store.UpdateChannel(id, mutate); err != nil && !errors.Is(err, store.ErrChannelNotFound) {
		p.logger.Error("save channel", "id", id, "error", err)
	}
}

func (p *Poller) addNewVideos(channelID string, videos []Video) error {
	// Read again: subscriptions may have changed during the request.
	ch, ok := p.store.GetChannel(channelID)
	if !ok {
		return nil
	}
	for _, video := range videos {
		if video.Short || slices.Contains(ch.SeenVideoIDs, video.ID) {
			continue
		}
		for _, sub := range ch.Subscriptions {
			if !video.Published.After(sub.Since) {
				continue
			}
			if err := p.addEpisode(ch, sub.FeedID, video); err != nil {
				return fmt.Errorf("add new video: %w", err)
			}
		}
	}
	return nil
}

func (p *Poller) addEpisode(ch store.Channel, feedID string, video Video) error {
	sourceURL := download.YouTubeWatchURL(video.ID)
	for _, ep := range p.store.ListByFeed(feedID) {
		if ep.SourceURL == sourceURL {
			return nil
		}
	}
	id, err := store.NewID()
	if err != nil {
		return err
	}
	if err := p.store.Add(store.Episode{
		ID:        id,
		FeedID:    feedID,
		SourceURL: sourceURL,
		Title:     video.Title,
		Author:    ch.Title,
		Published: video.Published.UTC(),
	}); err != nil {
		return err
	}
	p.logger.Info("episode queued from channel", "id", id, "feed_id", feedID, "channel", ch.Title, "url", sourceURL)
	p.enqueue(id)
	return nil
}

// withJitter spreads checks out so channels, and separate PodMaker servers,
// don't all ask at the same moment. It only ever adds time.
func withJitter(d time.Duration) time.Duration {
	return d + rand.N(d/10+1)
}
