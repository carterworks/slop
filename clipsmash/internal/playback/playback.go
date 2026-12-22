// Package playback plans browser media delivery and prepares delivery
// artifacts.
//
// The quality contract preserves the original compressed video stream: a plan
// either serves the original file directly, remuxes the video stream-copy into
// a browser-compatible MP4 (converting audio when necessary), or reports the
// video codec as unsupported. Video re-encoding is outside v1.
package playback

import (
	"fmt"
	"strings"
)

// Profile is a browser/device playback target.
type Profile string

// Playback profiles supported by the planning rules.
const (
	ProfileChromium Profile = "chromium"
	ProfileSafari   Profile = "safari"
)

// ParseProfile maps a configuration or HTTP value to a Profile. Empty and
// unknown values select ProfileChromium.
func ParseProfile(s string) Profile {
	if strings.EqualFold(strings.TrimSpace(s), string(ProfileSafari)) {
		return ProfileSafari
	}
	return ProfileChromium
}

// Profiles returns the supported profiles in preference order.
func Profiles() []Profile {
	return []Profile{ProfileChromium, ProfileSafari}
}

// StreamInfo describes one stream reported by ffprobe.
type StreamInfo struct {
	Index     int    // global stream index from ffprobe
	CodecType string // "video" | "audio"
	CodecName string
	Language  string
	Title     string
	IsDefault bool
}

// Plan is the chosen delivery path for one media file and browser profile.
type Plan struct {
	Mode          string // "direct" | "remux" | "unsupported"
	Profile       Profile
	VideoIndex    int // -1 when no video stream exists
	VideoCodec    string
	AudioIndex    int // -1 when no audio stream exists
	AudioCodec    string
	AudioLanguage string
	Reason        string
	Steps         []string // human-readable delivery steps
}

// Plan modes returned in Plan.Mode.
const (
	modeDirect      = "direct"
	modeRemux       = "remux"
	modeUnsupported = "unsupported"
)

// directContainers are container short names that browsers can play as-is.
var directContainers = map[string]bool{
	"mov": true,
	"mp4": true,
	"m4a": true,
	"3gp": true,
	"3g2": true,
	"mj2": true,
}

// mp4VideoCodecs lists video codecs that can be stream-copied into an MP4
// delivery container for a profile. VP8 is deliberately absent: this MP4
// muxer cannot store it, so planning it as an MP4 remux would guarantee
// failure.
var mp4VideoCodecs = map[Profile]map[string]bool{
	ProfileChromium: {
		"h264": true,
		"hevc": true,
		"vp9":  true,
		"av1":  true,
	},
	ProfileSafari: {
		"h264": true,
		"hevc": true,
	},
}

// webmVideoCodecs lists video codecs that can be delivered directly in a
// browser-native WebM container. WebM direct delivery is Chromium-only here.
var webmVideoCodecs = map[Profile]map[string]bool{
	ProfileChromium: {
		"vp8": true,
		"vp9": true,
		"av1": true,
	},
}

// webmAudioCodecs lists audio codecs Chromium plays directly in WebM.
var webmAudioCodecs = map[Profile]map[string]bool{
	ProfileChromium: {
		"opus":   true,
		"vorbis": true,
	},
}

// audioCodecs lists audio codecs that play directly for a profile.
var audioCodecs = map[Profile]map[string]bool{
	ProfileChromium: {
		"aac":    true,
		"mp3":    true,
		"opus":   true,
		"vorbis": true,
		"flac":   true,
	},
	ProfileSafari: {
		"aac":  true,
		"mp3":  true,
		"ac3":  true,
		"eac3": true,
		"alac": true,
	},
}

// NormalizeContainer canonicalizes an ffprobe format_name: components are
// lowercased and trimmed, empty and duplicate components are dropped, and the
// result is comma-separated. It returns "" when no component remains.
func NormalizeContainer(formatName string) string {
	parts := make([]string, 0, 4)
	seen := make(map[string]bool, 4)
	for _, raw := range strings.Split(formatName, ",") {
		part := strings.ToLower(strings.TrimSpace(raw))
		if part == "" || seen[part] {
			continue
		}
		seen[part] = true
		parts = append(parts, part)
	}
	return strings.Join(parts, ",")
}

// IsDirectContainer reports whether any component of an ffprobe format_name is
// a container browsers can play directly.
func IsDirectContainer(formatName string) bool {
	for _, part := range strings.Split(NormalizeContainer(formatName), ",") {
		if directContainers[part] {
			return true
		}
	}
	return false
}

// PlanFor selects the delivery path for a container and its inspected streams
// on the given profile. It is deterministic and performs no I/O.
//
// Direct delivery requires a browser-native container, a video codec that can
// be played or stream-copied, and (when present) a directly playable audio
// codec. Otherwise the plan remuxes the video stream-copy into MP4, converting
// audio to AAC when the selected audio codec is not directly playable.
// Unsupported video codecs are reported instead of transcoded.
func PlanFor(container string, streams []StreamInfo, profile Profile) Plan {
	if profile != ProfileSafari {
		profile = ProfileChromium
	}
	plan := Plan{
		Mode:       modeUnsupported,
		Profile:    profile,
		VideoIndex: -1,
		AudioIndex: -1,
	}

	audioCount := 0
	chosenAudioPos := -1
	defaultAudioPos := -1
	audioPos := selectAudioStream(streams)
	hasAudio := audioPos >= 0
	if hasAudio {
		audio := streams[audioPos]
		chosenAudioPos = audioPos
		plan.AudioIndex = audio.Index
		plan.AudioCodec = normalizeCodec(audio.CodecName)
		plan.AudioLanguage = strings.ToLower(strings.TrimSpace(audio.Language))
	}
	for i, s := range streams {
		if !codecTypeMatches(s.CodecType, "audio") {
			continue
		}
		audioCount++
		if defaultAudioPos == -1 && s.IsDefault {
			defaultAudioPos = i
		}
	}
	if defaultAudioPos == -1 {
		defaultAudioPos = lowestAudioPos(streams)
	}
	// The browser picks the default-flagged track (or the first audio track)
	// on direct playback; a plan that selects a different track cannot be
	// honored without a remux.
	needsAudioSelection := hasAudio && audioCount > 1 && chosenAudioPos != defaultAudioPos

	videoPos := selectVideoStream(streams)
	if videoPos < 0 {
		// Only the genuinely stream-less case carries the no-stream reason;
		// setting it up front would leak into every remux explanation.
		if hasAudio {
			plan.Reason = "no video stream found; audio-only playback is outside v1"
		} else {
			plan.Reason = "no video or audio streams found"
		}
		return plan
	}

	video := streams[videoPos]
	plan.VideoIndex = video.Index
	plan.VideoCodec = normalizeCodec(video.CodecName)

	canRemuxMP4 := mp4VideoCodecs[profile][plan.VideoCodec]
	canDirectWebM := webmVideoCodecs[profile][plan.VideoCodec]
	if !canRemuxMP4 && !canDirectWebM {
		plan.Reason = fmt.Sprintf(
			"video codec %q cannot be played or delivered for the %s profile (video transcoding is outside v1)",
			plan.VideoCodec, plan.Profile)
		return plan
	}

	// ffprobe labels both Matroska and WebM as "matroska,webm". A genuine
	// WebM deliverable carries the bare "webm" token (normalized in
	// Service.Plan); a Matroska component disqualifies direct WebM.
	webmContainer := containerHas(container, "webm") && !containerHas(container, "matroska")
	mp4Container := IsDirectContainer(container)
	mp4AudioDirect := !hasAudio || audioCodecs[profile][plan.AudioCodec]
	webmAudioDirect := !hasAudio || webmAudioCodecs[profile][plan.AudioCodec]

	if webmContainer && canDirectWebM && webmAudioDirect && !needsAudioSelection {
		return markDirect(plan, container)
	}
	if mp4Container && canRemuxMP4 && mp4AudioDirect && !needsAudioSelection {
		return markDirect(plan, container)
	}

	if !canRemuxMP4 {
		plan.Reason = fmt.Sprintf(
			"video codec %q is only playable in WebM, but the selected audio stream cannot be delivered directly and WebM cannot preserve it (video transcoding is outside v1)",
			plan.VideoCodec)
		return plan
	}

	plan.Mode = modeRemux
	if needsAudioSelection {
		plan.Reason = fmt.Sprintf(
			"selected audio stream (index %d, %s) differs from the browser default; remuxing to apply the intended audio",
			plan.AudioIndex, languageOrUnknown(plan.AudioLanguage))
	}
	steps, reason := remuxPlan(container, plan, hasAudio, mp4Container, mp4AudioDirect)
	if needsAudioSelection {
		steps = append(steps, fmt.Sprintf("audio stream index %d will be mapped into the remuxed mp4", plan.AudioIndex))
	}
	if plan.Reason == "" {
		plan.Reason = reason
	} else if reason != "" {
		plan.Reason += "; " + reason
	}
	plan.Steps = append(plan.Steps, steps...)
	plan.Steps = appendHEVCCaveat(plan.Steps, plan.VideoCodec, plan.Profile)
	return plan
}

// markDirect finalizes a direct-play plan.
func markDirect(plan Plan, container string) Plan {
	plan.Mode = modeDirect
	plan.Reason = "original container and codecs are directly playable"
	plan.Steps = append(plan.Steps,
		fmt.Sprintf("container %s is browser-native", containerLabel(container)),
		fmt.Sprintf("video codec %s is supported for the %s profile", plan.VideoCodec, plan.Profile))
	if plan.AudioIndex >= 0 {
		plan.Steps = append(plan.Steps,
			fmt.Sprintf("audio codec %s is supported for the %s profile", plan.AudioCodec, plan.Profile))
	} else {
		plan.Steps = append(plan.Steps, "no audio stream; video-only playback")
	}
	plan.Steps = appendHEVCCaveat(plan.Steps, plan.VideoCodec, plan.Profile)
	return plan
}

// lowestAudioPos returns the slice position of the audio stream the browser
// would fall back to when no track is flagged default: the lowest global
// stream index. Returns -1 when there is no audio.
func lowestAudioPos(streams []StreamInfo) int {
	best := -1
	for i, s := range streams {
		if !codecTypeMatches(s.CodecType, "audio") {
			continue
		}
		if best == -1 || s.Index < streams[best].Index {
			best = i
		}
	}
	return best
}

func containerHas(container, want string) bool {
	for _, part := range strings.Split(NormalizeContainer(container), ",") {
		if part == want {
			return true
		}
	}
	return false
}

func languageOrUnknown(code string) string {
	if code == "" {
		return "unknown language"
	}
	return code
}

// appendHEVCCaveat records that HEVC decoding in Chromium is hardware/OS
// dependent. The server cannot verify a browser's decoder from codec names,
// so the client also detects a stalled picture and surfaces this message.
func appendHEVCCaveat(steps []string, videoCodec string, profile Profile) []string {
	if videoCodec == "hevc" && profile == ProfileChromium {
		steps = append(steps, "HEVC decoding in Chromium depends on OS and hardware support; if the picture stays black while audio plays, this browser cannot decode the file (video transcoding is outside v1)")
	}
	return steps
}

// remuxPlan describes a remux delivery and returns its steps and reason.
func remuxPlan(container string, plan Plan, hasAudio, directContainer, audioDirect bool) ([]string, string) {
	var steps, reasons []string
	if !directContainer {
		label := containerLabel(container)
		note := fmt.Sprintf("container %s is not browser-native", label)
		if label == "unknown" {
			note = "container format is unknown"
		}
		steps = append(steps, note)
		reasons = append(reasons, note)
		steps = append(steps, "container will be remuxed to mp4 with the video stream copied (no re-encode)")
	}
	if hasAudio {
		if audioDirect {
			steps = append(steps, fmt.Sprintf("audio %s will be copied into the remuxed mp4", plan.AudioCodec))
		} else {
			steps = append(steps, fmt.Sprintf("audio %s converted to aac", plan.AudioCodec))
			reasons = append(reasons,
				fmt.Sprintf("audio codec %s is not directly playable for the %s profile", plan.AudioCodec, plan.Profile))
		}
	}
	if len(reasons) == 0 {
		reasons = append(reasons, "media is not directly playable")
	}
	return steps, strings.Join(reasons, "; ")
}

// containerLabel returns a display name for an ffprobe format_name.
func containerLabel(container string) string {
	if name := NormalizeContainer(container); name != "" {
		return name
	}
	return "unknown"
}

// normalizeCodec lowercases and trims a codec name for allowlist checks.
func normalizeCodec(codec string) string {
	return strings.ToLower(strings.TrimSpace(codec))
}

// codecTypeMatches reports whether a stream codec type equals want,
// case-insensitively.
func codecTypeMatches(codecType, want string) bool {
	return strings.EqualFold(strings.TrimSpace(codecType), want)
}

// AudioRelativeIndex maps a global stream index from ffprobe to its 0-based
// position among audio streams, which is what ffmpeg's "-map 0:a:N" syntax
// expects. Returns -1 when the index is not an audio stream.
func AudioRelativeIndex(streams []StreamInfo, globalIndex int) int {
	n := 0
	for _, s := range streams {
		if !codecTypeMatches(s.CodecType, "audio") {
			continue
		}
		if s.Index == globalIndex {
			return n
		}
		n++
	}
	return -1
}

// selectVideoStream returns the slice position of the video stream with the
// lowest global index, or -1 when there is none.
func selectVideoStream(streams []StreamInfo) int {
	best := -1
	for i, s := range streams {
		if !codecTypeMatches(s.CodecType, "video") {
			continue
		}
		if best == -1 || s.Index < streams[best].Index {
			best = i
		}
	}
	return best
}

// selectAudioStream returns the slice position of the preferred audio stream,
// or -1 when there is none. Preference order is: a stream whose language
// normalizes to English, then the default-flagged stream, then the lowest
// global index. Ties keep the earliest slice position.
func selectAudioStream(streams []StreamInfo) int {
	best := -1
	bestTier := 0
	for i, s := range streams {
		if !codecTypeMatches(s.CodecType, "audio") {
			continue
		}
		tier := 3
		switch {
		case isEnglish(s.Language):
			tier = 1
		case s.IsDefault:
			tier = 2
		}
		if best == -1 || tier < bestTier || (tier == bestTier && s.Index < streams[best].Index) {
			best = i
			bestTier = tier
		}
	}
	return best
}

// isEnglish reports whether a language tag denotes English. It accepts the
// two- and three-letter codes, optionally followed by a region or script
// suffix ("en-US", "eng-GB").
func isEnglish(language string) bool {
	tag := strings.ToLower(strings.TrimSpace(language))
	if tag == "en" || tag == "eng" {
		return true
	}
	if i := strings.IndexAny(tag, "-_"); i > 0 {
		base := tag[:i]
		return base == "en" || base == "eng"
	}
	return false
}
