package web

import (
	"context"
	"fmt"
	"html/template"
	"net/http"
	"strconv"
	"strings"

	"clipsmash/internal/lang"
	"clipsmash/internal/playback"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
)

const libraryPageSize = 100

func formatTimestamp(ms int64) string {
	if ms < 0 {
		ms = 0
	}
	s := ms / 1000
	h := s / 3600
	m := (s % 3600) / 60
	sec := s % 60
	if h > 0 {
		return fmt.Sprintf("%d:%02d:%02d", h, m, sec)
	}
	return fmt.Sprintf("%d:%02d", m, sec)
}

func formatDuration(ms int64) string {
	if ms <= 0 {
		return "unknown"
	}
	return formatTimestamp(ms)
}

func languageLabel(code string) string {
	if code == "" {
		return "undetermined"
	}
	if l := lang.Label(code); l != "" {
		return l
	}
	return code
}

func escapeBR(s string) template.HTML {
	return template.HTML(strings.ReplaceAll(template.HTMLEscapeString(s), "\n", "<br>"))
}

func highlightCues(cues []store.Cue) template.HTML {
	var b strings.Builder
	for i, c := range cues {
		if i > 0 {
			b.WriteString("<br>")
		}
		b.WriteString("<mark>")
		b.WriteString(template.HTMLEscapeString(c.Text))
		b.WriteString("</mark>")
	}
	return template.HTML(b.String())
}

func contextCues(cues []store.Cue) template.HTML {
	if len(cues) == 0 {
		return ""
	}
	// Keep at most two context cues on each side of the match.
	if len(cues) > 2 {
		if len(cues) > 4 {
			cues = cues[len(cues)-2:]
		} else {
			cues = cues[2:]
		}
	}
	return escapeBR(joinCueText(cues))
}

func joinCueText(cues []store.Cue) string {
	parts := make([]string, 0, len(cues))
	for _, c := range cues {
		parts = append(parts, c.Text)
	}
	return strings.Join(parts, "\n")
}

type baseData struct {
	Title       string
	PendingJobs int
	FailedJobs  int
}

type resultView struct {
	FileID        int64
	WatchURL      string
	Title         string
	EpisodeLabel  string
	Timestamp     string
	MatchedHTML   template.HTML
	BeforeHTML    template.HTML
	AfterHTML     template.HTML
	SourceDesc    string
	SubLanguage   string
	AudioLabel    string
	VersionLabel  string
	PlaybackLabel string
	Unplayable    bool
	Score         float64
}

type searchPageData struct {
	baseData
	Query   string
	Results []resultView
	Count   int
	Page    int
	PrevURL string
	NextURL string
	HasPrev bool
	HasNext bool
}

func (s *Server) handleSearchPage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	page := queryInt(r, "page", 0)
	if page < 0 {
		page = 0
	}
	pageSize := s.cfg.SearchPageSize
	if pageSize < 1 {
		pageSize = 25
	}
	profile, explicitProfile := resolveProfile(r)
	profileSuffix := ""
	if explicitProfile != "" {
		profileSuffix = "&profile=" + urlQueryEscape(explicitProfile)
	}
	data := searchPageData{baseData: baseData{Title: "Search"}, Query: q, Page: page}
	if counts, err := s.st.JobCounts(ctx); err == nil {
		data.PendingJobs = counts["pending"] + counts["running"]
		data.FailedJobs = counts["failed"]
	}
	if q != "" {
		results, err := s.search.Search(ctx, q, pageSize, page*pageSize)
		if err != nil {
			data.Results = nil
			data.Count = -1
			data.Title = "Search: " + err.Error()
		} else {
			for _, res := range results {
				data.Results = append(data.Results, s.resultViewFor(ctx, res, profile, profileSuffix))
			}
			data.Count = len(data.Results)
			data.HasPrev = page > 0
			data.HasNext = len(results) == pageSize
			if data.HasPrev {
				data.PrevURL = "/search?q=" + urlQueryEscape(q) + "&page=" + strconv.Itoa(page-1) + profileSuffix
			}
			if data.HasNext {
				data.NextURL = "/search?q=" + urlQueryEscape(q) + "&page=" + strconv.Itoa(page+1) + profileSuffix
			}
		}
	}
	s.render(w, "search.html", data)
}

func urlQueryEscape(s string) string {
	return strings.ReplaceAll(template.URLQueryEscaper(s), "+", "%20")
}

func (s *Server) resultView(ctx context.Context, res search.Result) resultView {
	return s.resultViewFor(ctx, res, "chromium", "")
}

// resultViewFor builds a result view whose playback disclosure reflects the
// profile the requesting client will actually use (Safari on iPhone/iPad,
// otherwise Chromium). profileSuffix carries an explicit profile override
// into the rendered watch link; an empty suffix means detection resolved the
// profile.
func (s *Server) resultViewFor(ctx context.Context, res search.Result, profile, profileSuffix string) resultView {
	f := res.File
	v := resultView{
		FileID:      f.ID,
		WatchURL:    fmt.Sprintf("/watch?file=%d&t=%d&c0=%d&c1=%d%s", f.ID, res.StartMS, res.CueStart, res.CueEnd, profileSuffix),
		Timestamp:   formatTimestamp(res.StartMS),
		MatchedHTML: highlightCues(res.Matched),
		BeforeHTML:  contextCues(res.Before),
		AfterHTML:   contextCues(res.After),
		SourceDesc:  sourceDescription(res.Source),
		SubLanguage: languageLabel(res.Source.Language),
		Score:       res.Score,
	}
	switch f.Kind {
	case "tv":
		v.Title = f.ShowTitle
		if v.Title == "" {
			v.Title = f.Title
		}
		v.EpisodeLabel = episodeLabel(f)
	default:
		v.Title = f.Title
		if f.Year > 0 {
			v.Title = fmt.Sprintf("%s (%d)", v.Title, f.Year)
		}
	}
	if audios, err := s.st.AudioLanguages(ctx, f.ID); err == nil && len(audios) > 0 {
		labels := make([]string, 0, len(audios))
		for _, a := range audios {
			labels = append(labels, languageLabel(a))
		}
		v.AudioLabel = strings.Join(labels, ", ")
	}
	v.VersionLabel = versionLabel(f)
	v.PlaybackLabel, v.Unplayable = s.playbackDisclosureFor(ctx, f, profile)
	return v
}

// versionLabel distinguishes alternate files with the same title. The
// collection keeps theatrical, Plex-optimized, and other editions as separate
// files; the relative path names the edition.
func versionLabel(f *store.File) string {
	if f.RelPath != "" {
		return f.RelPath
	}
	return f.Path
}

// playbackDisclosure reports a concise, honest availability note for the
// default Chromium profile. Browser decode support is device-dependent, so
// the note uses the server's conservative plan rather than promising playback.
func (s *Server) playbackDisclosure(ctx context.Context, f *store.File) (string, bool) {
	return s.playbackDisclosureFor(ctx, f, "chromium")
}

// playbackDisclosureFor reports availability for a specific target profile so
// a Safari user is told a file is unsupported in Safari before opening the
// player, instead of only learning the Chromium verdict.
func (s *Server) playbackDisclosureFor(ctx context.Context, f *store.File, profile string) (string, bool) {
	if f.Availability == "missing" {
		return "media missing", true
	}
	plan, _, err := s.playback.Plan(ctx, f.ID, profile)
	if err != nil {
		return "playback status unknown", true
	}
	label := profileDisplay(plan.Profile)
	switch plan.Mode {
	case "unsupported":
		return "unsupported in " + label, true
	case "remux":
		return "prepares on demand in " + label, false
	default:
		return "direct play in " + label, false
	}
}

// requestProfile resolves the playback profile for a request from an explicit
// profile query parameter, falling back to user-agent detection. This keeps
// server-rendered disclosure consistent with the client's own profile choice.
func requestProfile(r *http.Request) string {
	if p := strings.TrimSpace(r.URL.Query().Get("profile")); p != "" {
		return p
	}
	return profileFromUserAgent(r.UserAgent())
}

// resolveProfile resolves the playback profile like requestProfile and also
// reports the explicit override (empty when the request only allowed
// detection). An explicit choice must survive navigation: watch and
// pagination links and the player carry it with them.
func resolveProfile(r *http.Request) (profile, explicit string) {
	explicit = strings.TrimSpace(r.URL.Query().Get("profile"))
	if explicit != "" {
		return explicit, explicit
	}
	return profileFromUserAgent(r.UserAgent()), ""
}

func profileFromUserAgent(ua string) string {
	lua := strings.ToLower(ua)
	switch {
	case strings.Contains(lua, "iphone"), strings.Contains(lua, "ipad"),
		strings.Contains(lua, "ipod"):
		return "safari"
	case strings.Contains(lua, "safari") && !strings.Contains(lua, "chrome") &&
		!strings.Contains(lua, "chromium") && !strings.Contains(lua, "android") &&
		!strings.Contains(lua, "crios") && !strings.Contains(lua, "fxios"):
		return "safari"
	default:
		return "chromium"
	}
}

func profileDisplay(p playback.Profile) string {
	if p == playback.ProfileSafari {
		return "Safari"
	}
	return "Chromium"
}

func episodeLabel(f *store.File) string {
	if f.Season > 0 && f.Episode > 0 {
		end := ""
		if f.EpisodeEnd > f.Episode {
			end = fmt.Sprintf("-E%02d", f.EpisodeEnd)
		}
		label := fmt.Sprintf("S%02dE%02d%s", f.Season, f.Episode, end)
		if f.EpisodeTitle != "" {
			label += " · " + f.EpisodeTitle
		}
		return label
	}
	return f.EpisodeTitle
}

func sourceDescription(src *store.SubtitleSource) string {
	if src == nil {
		return "no subtitle source"
	}
	switch src.Kind {
	case "embedded":
		return fmt.Sprintf("embedded stream %s", identityTail(src.Identity))
	default:
		return "sidecar " + identityTail(src.Identity)
	}
}

func identityTail(identity string) string {
	if i := strings.Index(identity, ":"); i >= 0 {
		return identity[i+1:]
	}
	return identity
}

type cueView struct {
	Timestamp string
	Text      string
}

type watchPageData struct {
	baseData
	File            *store.File
	Source          *store.SubtitleSource
	Matched         []cueView
	Before          []cueView
	After           []cueView
	StartMS         int64
	StartSeconds    float64
	Profile         string
	EpisodeLabel    string
	DisplayTitle    string
	Plan            playback.Plan
	SubLanguage     string
	SourceDesc      string
	AudioLabel      string
	LeadMS          int64
	SelectionMode   string
	SelectionReason string
}

func (s *Server) handleWatchPage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	fileID := queryInt64(r, "file", 0)
	startMS := queryInt64(r, "t", 0)
	file, err := s.st.GetFile(ctx, fileID)
	if err != nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}
	sel, _ := s.st.GetSelection(ctx, fileID)
	var src *store.SubtitleSource
	if sel.SourceID != nil {
		src, _ = s.st.GetSubtitleSource(ctx, *sel.SourceID)
	}
	data := watchPageData{
		baseData:        baseData{Title: file.Title},
		File:            file,
		Source:          src,
		StartMS:         startMS,
		StartSeconds:    float64(startMS) / 1000,
		EpisodeLabel:    episodeLabel(file),
		LeadMS:          s.cfg.PlaybackStartLeadMS,
		SelectionMode:   sel.Mode,
		SelectionReason: sel.Reason,
	}
	// Resolve once: the rendered plan and the player must use the same
	// profile, with detection only filling in when no explicit override was
	// requested. The template carries the resolved profile to the player.
	profile := requestProfile(r)
	data.Profile = profile
	if file.Kind == "tv" {
		data.DisplayTitle = file.ShowTitle
	} else {
		data.DisplayTitle = file.Title
		if file.Year > 0 {
			data.DisplayTitle = fmt.Sprintf("%s (%d)", data.DisplayTitle, file.Year)
		}
	}
	if src != nil {
		data.SubLanguage = languageLabel(src.Language)
		data.SourceDesc = sourceDescription(src)
		var cues []store.Cue
		if c0, c1 := queryInt64(r, "c0", -1), queryInt64(r, "c1", -1); c0 >= 0 && c1 >= c0 {
			cues, _ = s.st.CuesInRange(ctx, src.ID, int(c0)-2, int(c1)+2)
			for _, c := range cues {
				cv := cueView{Timestamp: formatTimestamp(c.StartMS), Text: c.Text}
				switch {
				case int64(c.Ord) < c0:
					data.Before = append(data.Before, cv)
				case int64(c.Ord) > c1:
					data.After = append(data.After, cv)
				default:
					data.Matched = append(data.Matched, cv)
				}
			}
		} else {
			cues, _ = s.st.CuesAroundTime(ctx, src.ID, startMS, 2, 2)
			best := -1
			for i := range cues {
				if cues[i].StartMS <= startMS {
					best = i
				}
			}
			if best < 0 && len(cues) > 0 {
				best = 0
			}
			for i, c := range cues {
				cv := cueView{Timestamp: formatTimestamp(c.StartMS), Text: c.Text}
				switch {
				case i < best:
					data.Before = append(data.Before, cv)
				case i == best:
					data.Matched = append(data.Matched, cv)
				default:
					data.After = append(data.After, cv)
				}
			}
		}
	}
	if audios, err := s.st.AudioLanguages(ctx, fileID); err == nil && len(audios) > 0 {
		labels := make([]string, 0, len(audios))
		for _, a := range audios {
			labels = append(labels, languageLabel(a))
		}
		data.AudioLabel = strings.Join(labels, ", ")
	}
	plan, _, err := s.playback.Plan(ctx, fileID, profile)
	if err == nil {
		data.Plan = plan
	}
	s.render(w, "watch.html", data)
}

type libraryPageData struct {
	baseData
	Coverage   store.Coverage
	Files      []fileView
	TotalFiles int
	Page       int
	PrevURL    string
	NextURL    string
	HasPrev    bool
	HasNext    bool
	Status     string
	Kind       string
	Query      string
	Roots      []string
	LastScan   *store.Scan
	Jobs       []jobView
}

type fileView struct {
	File        *store.File
	Status      string
	Episode     string
	Selected    string
	SelectedSID *int64
	Sources     int
	Cues        int
	Language    string
}

func (s *Server) handleLibraryPage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	status := r.URL.Query().Get("status")
	kind := r.URL.Query().Get("kind")
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	page := queryInt(r, "page", 0)

	all, err := s.st.FilesWithStatus(ctx)
	if err != nil {
		http.Error(w, "catalog error: "+err.Error(), http.StatusInternalServerError)
		return
	}
	data := libraryPageData{
		baseData: baseData{Title: "Library"},
		Coverage: store.Summarize(all),
		Page:     page,
		Status:   status,
		Kind:     kind,
		Query:    query,
	}
	for _, root := range s.cfg.Roots {
		data.Roots = append(data.Roots, root.Kind+":"+root.Path)
	}
	if scan, err := s.st.LastScan(ctx); err == nil {
		data.LastScan = scan
	}
	if counts, err := s.st.JobCounts(ctx); err == nil {
		data.FailedJobs = counts["failed"]
		data.PendingJobs = counts["pending"] + counts["running"]
	}
	filtered := store.FilterFiles(all, status, kind, query)
	data.TotalFiles = len(filtered)
	start := page * libraryPageSize
	if start > len(filtered) {
		start = len(filtered)
	}
	end := start + libraryPageSize
	if end > len(filtered) {
		end = len(filtered)
	}
	for _, f := range filtered[start:end] {
		fv := fileView{File: f.File, Status: f.Status, Episode: episodeLabel(f.File), Sources: f.CandidateCount, Cues: f.SelectedCues, Language: f.SelectedLanguage, SelectedSID: f.SelectedSourceID}
		if f.SelectedSourceID != nil {
			fv.Selected = fmt.Sprintf("source %d", *f.SelectedSourceID)
		}
		data.Files = append(data.Files, fv)
	}
	data.HasPrev = page > 0
	data.HasNext = end < len(filtered)
	if data.HasPrev {
		data.PrevURL = libraryURL(status, kind, query, page-1)
	}
	if data.HasNext {
		data.NextURL = libraryURL(status, kind, query, page+1)
	}
	jobs, _ := s.st.ListJobs(ctx, []string{"failed"}, 10)
	for _, j := range jobs {
		data.Jobs = append(data.Jobs, toJobView(j))
	}
	s.render(w, "library.html", data)
}

func libraryURL(status, kind, query string, page int) string {
	return fmt.Sprintf("/library?status=%s&kind=%s&q=%s&page=%d",
		urlQueryEscape(status), urlQueryEscape(kind), urlQueryEscape(query), page)
}

type filePageData struct {
	baseData
	File         *store.File
	Streams      []store.Stream
	Sources      []sourceView
	Selection    store.Selection
	PlanChromium playback.Plan
	PlanSafari   playback.Plan
	Artifacts    []store.PlaybackArtifact
	Jobs         []jobView
	Episode      string
}

type sourceView struct {
	Source      store.SubtitleSource
	Language    string
	Selected    bool
	Description string
}

func (s *Server) handleFilePage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	fileID := queryPathInt64(r, "id")
	file, err := s.st.GetFile(ctx, fileID)
	if err != nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}
	data := filePageData{baseData: baseData{Title: file.Title}, File: file, Episode: episodeLabel(file)}
	data.Streams, _ = s.st.ListStreams(ctx, fileID)
	sources, _ := s.st.ListSubtitleSources(ctx, fileID)
	data.Selection, _ = s.st.GetSelection(ctx, fileID)
	for _, src := range sources {
		sv := sourceView{Source: src, Language: languageLabel(src.Language), Description: sourceDescription(&src)}
		if data.Selection.SourceID != nil && *data.Selection.SourceID == src.ID {
			sv.Selected = true
		}
		data.Sources = append(data.Sources, sv)
	}
	data.PlanChromium, _, _ = s.playback.Plan(ctx, fileID, "chromium")
	data.PlanSafari, _, _ = s.playback.Plan(ctx, fileID, "safari")
	data.Artifacts, _ = s.st.ListArtifactsByFile(ctx, fileID)
	if all, err := s.st.ListJobs(ctx, nil, 200); err == nil {
		for _, j := range all {
			if j.FileID != nil && *j.FileID == fileID {
				data.Jobs = append(data.Jobs, toJobView(j))
			}
		}
	}
	s.render(w, "file.html", data)
}

type jobView struct {
	ID       int64
	Kind     string
	Key      string
	State    string
	Attempts int
	Error    string
	Detail   string
	Progress int
	Updated  string
}

func toJobView(j store.Job) jobView {
	return jobView{
		ID: j.ID, Kind: j.Kind, Key: j.Key, State: j.State, Attempts: j.Attempts,
		Error: j.Error, Detail: j.Detail, Progress: int(j.Progress * 100),
		Updated: j.UpdatedAt.Format("2006-01-02 15:04"),
	}
}

type jobsPageData struct {
	baseData
	Jobs []jobView
}

func (s *Server) handleJobsPage(w http.ResponseWriter, r *http.Request) {
	jobs, err := s.st.ListJobs(r.Context(), nil, 300)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	data := jobsPageData{baseData: baseData{Title: "Jobs"}}
	for _, j := range jobs {
		if j.State == "failed" {
			data.FailedJobs++
		}
		if j.State == "pending" || j.State == "running" {
			data.PendingJobs++
		}
		data.Jobs = append(data.Jobs, toJobView(j))
	}
	s.render(w, "jobs.html", data)
}

func queryInt(r *http.Request, name string, def int) int {
	v := r.URL.Query().Get(name)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	return n
}

func queryInt64(r *http.Request, name string, def int64) int64 {
	v := r.URL.Query().Get(name)
	if v == "" {
		return def
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return def
	}
	return n
}

func queryPathInt64(r *http.Request, name string) int64 {
	n, _ := strconv.ParseInt(r.PathValue(name), 10, 64)
	return n
}
