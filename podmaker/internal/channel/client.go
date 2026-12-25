// Package channel finds YouTube channels' RSS feeds and polls them for new
// videos.
package channel

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/carterworks/podmaker/internal/download"
)

const (
	requestTimeout = 30 * time.Second
	maxPageSize    = 8 << 20
	maxFeedSize    = 2 << 20
	maxImageSize   = 2 << 20
)

// ErrNotYouTube is returned for links that don't lead to a YouTube channel.
var ErrNotYouTube = errors.New("paste a YouTube channel or video link to subscribe")

var (
	channelIDPattern   = regexp.MustCompile(`^UC[A-Za-z0-9_-]{22}$`)
	rssLinkPattern     = regexp.MustCompile(`<link\b[^>]*\btype="application/rss\+xml"[^>]*>`)
	hrefPattern        = regexp.MustCompile(`\bhref="([^"]*)"`)
	ogTitlePattern     = regexp.MustCompile(`<meta property="og:title" content="([^"]*)"`)
	ogImagePattern     = regexp.MustCompile(`<meta property="og:image" content="([^"]*)"`)
	videoOwnerPattern  = regexp.MustCompile(`"channelId":"(UC[A-Za-z0-9_-]{22})"`)
	avatarSizePattern  = regexp.MustCompile(`=s\d+-`)
	avatarHostSuffixes = []string{".googleusercontent.com", ".ggpht.com"}
)

type Info struct {
	ID       string
	Title    string
	URL      string
	FeedURL  string
	ImageURL string
}

type Video struct {
	ID        string
	Title     string
	Published time.Time
	Short     bool
}

// Validators are the values a server gave us to make the next request
// conditional.
type Validators struct {
	ETag         string
	LastModified string
}

type FeedResult struct {
	NotModified bool
	Title       string
	Videos      []Video
	Validators  Validators
	// FreshFor is how long the server said the response may be reused.
	FreshFor time.Duration
}

// StatusError is an unsuccessful HTTP response.
type StatusError struct {
	Code       int
	RetryAfter time.Duration
}

func (e *StatusError) Error() string {
	if e.Throttled() {
		return "YouTube is limiting requests right now; try again later"
	}
	return fmt.Sprintf("YouTube answered with HTTP %d", e.Code)
}

// Throttled reports whether YouTube asked us to back off as a client, rather
// than rejecting one URL.
func (e *StatusError) Throttled() bool {
	return e.Code == http.StatusTooManyRequests || e.Code == http.StatusForbidden || e.RetryAfter > 0
}

type Client struct {
	http      *http.Client
	base      string
	userAgent string
}

func NewClient(version string) *Client {
	return &Client{
		http:      &http.Client{Timeout: requestTimeout},
		base:      "https://www.youtube.com",
		userAgent: "PodMaker/" + version + " (podcast feed reader)",
	}
}

// Path returns the canonical path of a YouTube channel link, such as
// "/@handle", dropping tabs like /videos.
func Path(raw string) (string, bool) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil {
		return "", false
	}
	switch strings.ToLower(u.Hostname()) {
	case "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com":
	default:
		return "", false
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts[0]) > 1 && strings.HasPrefix(parts[0], "@") {
		return "/" + url.PathEscape(parts[0]), true
	}
	if len(parts) < 2 || parts[1] == "" {
		return "", false
	}
	switch parts[0] {
	case "channel":
		if !channelIDPattern.MatchString(parts[1]) {
			return "", false
		}
	case "c", "user":
	default:
		return "", false
	}
	return "/" + parts[0] + "/" + url.PathEscape(parts[1]), true
}

// Discover turns a channel or video link into the channel and the RSS feed
// its page advertises.
func (c *Client) Discover(ctx context.Context, raw string) (Info, error) {
	path, ok := Path(raw)
	if !ok {
		canonical, err := download.CanonicalURL(raw)
		if err != nil || !strings.HasPrefix(canonical, download.YouTubeWatchURL("")) {
			return Info{}, ErrNotYouTube
		}
		if path, err = c.videoChannelPath(ctx, canonical); err != nil {
			return Info{}, fmt.Errorf("look up the video's channel: %w", err)
		}
	}

	page, err := c.get(ctx, c.base+path, maxPageSize)
	if err != nil {
		var status *StatusError
		if errors.As(err, &status) && status.Code == http.StatusNotFound {
			return Info{}, errors.New("that YouTube channel doesn't exist")
		}
		return Info{}, fmt.Errorf("open the channel page: %w", err)
	}
	return c.parsePage(page)
}

func (c *Client) parsePage(page []byte) (Info, error) {
	href := firstMatch(hrefPattern, rssLinkPattern.Find(page))
	feedURL, err := url.Parse(href)
	if err != nil {
		return Info{}, errors.New("the channel page has an invalid RSS link")
	}
	id := feedURL.Query().Get("channel_id")
	if !channelIDPattern.MatchString(id) {
		return Info{}, errors.New("the channel page doesn't advertise an RSS feed")
	}
	title := firstMatch(ogTitlePattern, page)
	if title == "" {
		title = id
	}
	return Info{
		ID:       id,
		Title:    title,
		URL:      "https://www.youtube.com/channel/" + id,
		FeedURL:  c.base + "/feeds/videos.xml?channel_id=" + id,
		ImageURL: firstMatch(ogImagePattern, page),
	}, nil
}

func (c *Client) videoChannelPath(ctx context.Context, watchURL string) (string, error) {
	data, err := c.get(ctx, c.base+"/oembed?"+url.Values{"format": {"json"}, "url": {watchURL}}.Encode(), maxFeedSize)
	var status *StatusError
	if errors.As(err, &status) && status.Code == http.StatusUnauthorized {
		// oEmbed refuses public videos whose owner disabled embedding.
		return c.watchPageChannelPath(ctx, watchURL)
	}
	if err != nil {
		return "", err
	}
	var embed struct {
		AuthorURL string `json:"author_url"`
	}
	if err := json.Unmarshal(data, &embed); err != nil {
		return "", errors.New("unexpected response from YouTube")
	}
	path, ok := Path(embed.AuthorURL)
	if !ok {
		return "", errors.New("the video doesn't name its channel")
	}
	return path, nil
}

func (c *Client) watchPageChannelPath(ctx context.Context, watchURL string) (string, error) {
	u, err := url.Parse(watchURL)
	if err != nil {
		return "", err
	}
	page, err := c.get(ctx, c.base+u.RequestURI(), maxPageSize)
	if err != nil {
		return "", err
	}
	id := firstMatch(videoOwnerPattern, page)
	if id == "" {
		return "", errors.New("the video doesn't name its channel")
	}
	return "/channel/" + id, nil
}

// FetchImage downloads a channel avatar and returns it with a file extension.
func (c *Client) FetchImage(ctx context.Context, raw string) ([]byte, string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || !isAvatarHost(u.Hostname()) {
		return nil, "", errors.New("unexpected avatar address")
	}
	data, err := c.get(ctx, avatarSizePattern.ReplaceAllString(raw, "=s240-"), maxImageSize)
	if err != nil {
		return nil, "", err
	}
	switch http.DetectContentType(data) {
	case "image/jpeg":
		return data, ".jpg", nil
	case "image/png":
		return data, ".png", nil
	case "image/webp":
		return data, ".webp", nil
	}
	return nil, "", errors.New("avatar is not an image")
}

func isAvatarHost(host string) bool {
	for _, suffix := range avatarHostSuffixes {
		if strings.HasSuffix(strings.ToLower(host), suffix) {
			return true
		}
	}
	return false
}

// FetchFeed makes a conditional request for a channel's RSS feed.
func (c *Client) FetchFeed(ctx context.Context, feedURL string, known Validators) (FeedResult, error) {
	req, err := c.newRequest(ctx, feedURL)
	if err != nil {
		return FeedResult{}, err
	}
	if known.ETag != "" {
		req.Header.Set("If-None-Match", known.ETag)
	}
	if known.LastModified != "" {
		req.Header.Set("If-Modified-Since", known.LastModified)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return FeedResult{}, err
	}
	defer resp.Body.Close()

	result := FeedResult{
		Validators: Validators{ETag: resp.Header.Get("ETag"), LastModified: resp.Header.Get("Last-Modified")},
		FreshFor:   freshness(resp.Header, time.Now()),
	}
	if resp.StatusCode == http.StatusNotModified {
		result.NotModified = true
		// A 304 may omit validators that are still current.
		if result.Validators.ETag == "" {
			result.Validators.ETag = known.ETag
		}
		if result.Validators.LastModified == "" {
			result.Validators.LastModified = known.LastModified
		}
		return result, nil
	}
	data, err := readBody(resp, maxFeedSize)
	if err != nil {
		return FeedResult{}, err
	}
	result.Title, result.Videos, err = parseFeed(data)
	return result, err
}

func parseFeed(data []byte) (string, []Video, error) {
	var doc struct {
		XMLName xml.Name `xml:"http://www.w3.org/2005/Atom feed"`
		Title   string   `xml:"title"`
		Entries []struct {
			VideoID   string    `xml:"http://www.youtube.com/xml/schemas/2015 videoId"`
			Title     string    `xml:"http://www.w3.org/2005/Atom title"`
			Published time.Time `xml:"published"`
			Links     []struct {
				Rel  string `xml:"rel,attr"`
				Href string `xml:"href,attr"`
			} `xml:"http://www.w3.org/2005/Atom link"`
		} `xml:"entry"`
	}
	if err := xml.Unmarshal(data, &doc); err != nil {
		return "", nil, fmt.Errorf("parse channel feed: %w", err)
	}
	videos := make([]Video, 0, len(doc.Entries))
	for _, entry := range doc.Entries {
		if !download.IsYouTubeID(entry.VideoID) {
			continue
		}
		video := Video{ID: entry.VideoID, Title: strings.TrimSpace(entry.Title), Published: entry.Published}
		for _, link := range entry.Links {
			if link.Rel == "alternate" && strings.Contains(link.Href, "/shorts/") {
				video.Short = true
			}
		}
		videos = append(videos, video)
	}
	return strings.TrimSpace(doc.Title), videos, nil
}

func (c *Client) newRequest(ctx context.Context, target string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", c.userAgent)
	// Without a language, YouTube localizes page text by server location.
	req.Header.Set("Accept-Language", "en")
	return req, nil
}

func (c *Client) get(ctx context.Context, target string, limit int64) ([]byte, error) {
	req, err := c.newRequest(ctx, target)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	return readBody(resp, limit)
}

func readBody(resp *http.Response, limit int64) ([]byte, error) {
	if resp.StatusCode != http.StatusOK {
		return nil, &StatusError{Code: resp.StatusCode, RetryAfter: retryAfter(resp.Header, time.Now())}
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("response is too large")
	}
	return data, nil
}

func freshness(h http.Header, now time.Time) time.Duration {
	for directive := range strings.SplitSeq(h.Get("Cache-Control"), ",") {
		name, value, _ := strings.Cut(strings.TrimSpace(directive), "=")
		if strings.EqualFold(name, "max-age") {
			if seconds, err := strconv.Atoi(strings.Trim(value, `"`)); err == nil {
				return clampDuration(seconds)
			}
		}
	}
	return untilDate(h.Get("Expires"), now)
}

func retryAfter(h http.Header, now time.Time) time.Duration {
	value := strings.TrimSpace(h.Get("Retry-After"))
	if seconds, err := strconv.Atoi(value); err == nil {
		return clampDuration(seconds)
	}
	return untilDate(value, now)
}

func untilDate(value string, now time.Time) time.Duration {
	date, err := http.ParseTime(value)
	if err != nil {
		return 0
	}
	return min(max(0, date.Sub(now)), maxServerDelay)
}

func clampDuration(seconds int) time.Duration {
	return time.Duration(min(max(0, seconds), int(maxServerDelay/time.Second))) * time.Second
}

func firstMatch(pattern *regexp.Regexp, data []byte) string {
	match := pattern.FindSubmatch(data)
	if match == nil {
		return ""
	}
	return strings.TrimSpace(html.UnescapeString(string(match[1])))
}
