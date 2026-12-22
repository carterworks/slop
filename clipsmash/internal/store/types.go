package store

import "time"

// File is a catalogued media file.
type File struct {
	ID             int64
	Root           string
	Kind           string
	RelPath        string
	Path           string
	Size           int64
	MtimeNS        int64
	DurationMS     int64
	Container      string
	Title          string
	Year           int
	ShowTitle      string
	Season         int
	Episode        int
	EpisodeEnd     int
	EpisodeTitle   string
	Availability   string // present | missing
	ProbeState     string // pending | ok | failed
	ProbeError     string
	LastSeenScanID int64
	// IndexVersion/IndexSize/IndexMtimeNS identify the processing policy and
	// media fingerprint that produced the current subtitle index. They are
	// updated only after ingestion completes, so a crash mid-ingest leaves
	// the file stale and it is reprocessed on the next run.
	IndexVersion string
	IndexSize    int64
	IndexMtimeNS int64
}

// Stream is one inspected media stream.
type Stream struct {
	ID           int64
	FileID       int64
	Index        int
	CodecType    string
	CodecName    string
	Language     string
	Title        string
	IsDefault    bool
	IsForced     bool
	IsCommentary bool
	Channels     int
	Width        int
	Height       int
}

// SubtitleSource is an embedded subtitle stream or a sidecar file.
type SubtitleSource struct {
	ID           int64
	FileID       int64
	Identity     string
	Kind         string // embedded | sidecar
	StreamIndex  *int
	Path         string
	Format       string
	Language     string
	Title        string
	IsDefault    bool
	IsForced     bool
	IsCommentary bool
	IsSDH        bool
	Candidate    bool
	Status       string // new | indexed | failed | skipped
	CueCount     int
	Error        string
	Size         int64
	MtimeNS      int64
	IndexedAt    *time.Time
}

// Selection is the chosen subtitle source for a file.
type Selection struct {
	FileID   int64
	SourceID *int64
	Mode     string // auto | manual
	Reason   string
}

// Cue is one subtitle cue row (timestamps in milliseconds).
type Cue struct {
	Ord     int
	StartMS int64
	EndMS   int64
	Text    string
	Norm    string
}

// Passage is a searchable window of adjacent cues.
type Passage struct {
	ID       int64
	SourceID int64
	CueStart int
	CueEnd   int
	StartMS  int64
	EndMS    int64
	Norm     string
	Window   string // "ord,start_ms,end_ms,tokens;..." per cue
}

// Job is a persistent processing job.
type Job struct {
	ID        int64
	Kind      string
	Key       string
	FileID    *int64
	State     string // pending | running | done | failed | cancelled
	Priority  int
	Attempts  int
	InputHash string
	Error     string
	Progress  float64
	Detail    string
	// Force marks an explicit manual reprocess request that must rebuild the
	// index even when the media fingerprint and processing identity match.
	Force      bool
	CreatedAt  time.Time
	UpdatedAt  time.Time
	StartedAt  *time.Time
	FinishedAt *time.Time
}

// Scan is an inventory scan record.
type Scan struct {
	ID           int64
	Trigger      string
	State        string
	Roots        string
	StartedAt    time.Time
	FinishedAt   *time.Time
	FilesSeen    int
	FilesAdded   int
	FilesChanged int
	FilesMissing int
	SidecarsSeen int
	Enqueued     int
	Errors       string
}

// PlaybackArtifact is a derived playable file for one media file/profile.
type PlaybackArtifact struct {
	ID           int64
	FileID       int64
	Profile      string
	AudioIndex   int
	SourceID     int64
	Path         string
	State        string // pending | running | ready | failed
	Error        string
	Bytes        int64
	Progress     float64
	CreatedAt    time.Time
	LastAccessAt time.Time
	// InputSize/InputMtimeNS are the media fingerprint the artifact was
	// produced from; a mismatch means the artifact is stale.
	InputSize    int64
	InputMtimeNS int64
}

// SearchCandidate is one FTS hit before Go-side verification.
type SearchCandidate struct {
	Passage  Passage
	Score    float64
	SourceID int64
	FileID   int64
}
