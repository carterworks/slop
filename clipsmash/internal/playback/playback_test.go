package playback

import (
	"strings"
	"testing"
)

func TestParseProfile(t *testing.T) {
	cases := []struct {
		in   string
		want Profile
	}{
		{"", ProfileChromium},
		{"chromium", ProfileChromium},
		{"Chromium", ProfileChromium},
		{"chrome", ProfileChromium},
		{"bogus", ProfileChromium},
		{"ios", ProfileChromium},
		{"safari", ProfileSafari},
		{"Safari", ProfileSafari},
		{" safari ", ProfileSafari},
	}
	for _, tc := range cases {
		if got := ParseProfile(tc.in); got != tc.want {
			t.Errorf("ParseProfile(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestProfiles(t *testing.T) {
	got := Profiles()
	if len(got) != 2 || got[0] != ProfileChromium || got[1] != ProfileSafari {
		t.Fatalf("Profiles() = %v, want [chromium safari]", got)
	}
	got[0] = Profile("mutated")
	if again := Profiles(); again[0] != ProfileChromium {
		t.Errorf("Profiles() result is not isolated: %v", again)
	}
}

func TestNormalizeContainer(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", ""},
		{"   ", ""},
		{"MP4", "mp4"},
		{" mp4 ", "mp4"},
		{"matroska,webm", "matroska,webm"},
		{" matroska , webm ", "matroska,webm"},
		{"matroska,matroska,webm", "matroska,webm"},
		{",matroska,,webm,", "matroska,webm"},
		{"mov,mp4,m4a,3gp,3g2,mj2", "mov,mp4,m4a,3gp,3g2,mj2"},
		{"MP4,MOV", "mp4,mov"},
	}
	for _, tc := range cases {
		if got := NormalizeContainer(tc.in); got != tc.want {
			t.Errorf("NormalizeContainer(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestIsDirectContainer(t *testing.T) {
	cases := []struct {
		in   string
		want bool
	}{
		{"mov,mp4,m4a,3gp,3g2,mj2", true},
		{"MP4", true},
		{"mov", true},
		{"m4a", true},
		{"3gp", true},
		{"3g2", true},
		{"mj2", true},
		{"matroska,webm", false},
		{"webm", false},
		{"avi", false},
		{"mpegts", false},
		{"", false},
	}
	for _, tc := range cases {
		if got := IsDirectContainer(tc.in); got != tc.want {
			t.Errorf("IsDirectContainer(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

var (
	video264 = StreamInfo{Index: 0, CodecType: "video", CodecName: "h264"}
	audioAAC = StreamInfo{Index: 1, CodecType: "audio", CodecName: "aac", Language: "eng"}
)

func TestPlanFor(t *testing.T) {
	cases := []struct {
		name          string
		container     string
		streams       []StreamInfo
		profile       Profile
		mode          string
		videoIndex    int
		videoCodec    string
		audioIndex    int
		audioCodec    string
		audioLanguage string
		stepsContain  []string
		reasonContain []string
	}{
		{
			name:       "mp4 h264 aac direct chromium",
			container:  "mov,mp4,m4a,3gp,3g2,mj2",
			streams:    []StreamInfo{video264, audioAAC},
			profile:    ProfileChromium,
			mode:       modeDirect,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 1, audioCodec: "aac", audioLanguage: "eng",
			stepsContain: []string{
				"container mov,mp4,m4a,3gp,3g2,mj2 is browser-native",
				"video codec h264 is supported for the chromium profile",
				"audio codec aac is supported for the chromium profile",
			},
			reasonContain: []string{"directly playable"},
		},
		{
			name:       "mp4 h264 aac direct safari",
			container:  "mp4",
			streams:    []StreamInfo{video264, audioAAC},
			profile:    ProfileSafari,
			mode:       modeDirect,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 1, audioCodec: "aac", audioLanguage: "eng",
			stepsContain:  []string{"browser-native", "supported for the safari profile"},
			reasonContain: []string{"directly playable"},
		},
		{
			name:      "mkv h264 eac3 remux chromium converts audio",
			container: "matroska,webm",
			streams: []StreamInfo{
				video264,
				{Index: 1, CodecType: "audio", CodecName: "eac3", Language: "eng"},
			},
			profile:    ProfileChromium,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 1, audioCodec: "eac3", audioLanguage: "eng",
			stepsContain: []string{
				"container matroska,webm is not browser-native",
				"audio eac3 converted to aac",
			},
			reasonContain: []string{"audio codec eac3 is not directly playable for the chromium profile"},
		},
		{
			name:      "mkv h264 aac remux copies audio",
			container: "matroska,webm",
			streams: []StreamInfo{
				video264,
				audioAAC,
			},
			profile:    ProfileChromium,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 1, audioCodec: "aac", audioLanguage: "eng",
			stepsContain: []string{
				"container matroska,webm is not browser-native",
				"audio aac will be copied",
			},
			reasonContain: []string{"container matroska,webm is not browser-native"},
		},
		{
			name:      "avi mpeg4 unsupported",
			container: "avi",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "mpeg4"},
				{Index: 1, CodecType: "audio", CodecName: "mp3", Language: "eng"},
			},
			profile:    ProfileChromium,
			mode:       modeUnsupported,
			videoIndex: 0, videoCodec: "mpeg4",
			audioIndex: 1, audioCodec: "mp3", audioLanguage: "eng",
			reasonContain: []string{
				`video codec "mpeg4" cannot be played or delivered for the chromium profile`,
				"video transcoding is outside v1",
			},
		},
		{
			name:      "mp4 mpeg2video unsupported",
			container: "mp4",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "mpeg2video"},
				audioAAC,
			},
			profile:    ProfileSafari,
			mode:       modeUnsupported,
			videoIndex: 0, videoCodec: "mpeg2video",
			audioIndex: 1, audioCodec: "aac", audioLanguage: "eng",
			reasonContain: []string{`video codec "mpeg2video"`, "safari profile"},
		},
		{
			name:      "avi vc1 unsupported",
			container: "avi",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "vc1"},
			},
			profile:    ProfileChromium,
			mode:       modeUnsupported,
			videoIndex: 0, videoCodec: "vc1",
			audioIndex: -1,
			reasonContain: []string{
				`video codec "vc1"`,
			},
		},
		{
			name:      "webm vp9 opus remux chromium for container",
			container: "matroska,webm",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "vp9"},
				{Index: 1, CodecType: "audio", CodecName: "opus", Language: "jpn"},
			},
			profile:    ProfileChromium,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "vp9",
			audioIndex: 1, audioCodec: "opus", audioLanguage: "jpn",
			stepsContain: []string{
				"container matroska,webm is not browser-native",
				"container will be remuxed to mp4",
			},
			reasonContain: []string{"container matroska,webm is not browser-native"},
		},
		{
			name:      "webm vp9 unsupported safari",
			container: "matroska,webm",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "vp9"},
				{Index: 1, CodecType: "audio", CodecName: "opus"},
			},
			profile:    ProfileSafari,
			mode:       modeUnsupported,
			videoIndex: 0, videoCodec: "vp9",
			audioIndex: 1, audioCodec: "opus",
			reasonContain: []string{
				`video codec "vp9" cannot be played or delivered for the safari profile`,
			},
		},
		{
			name:      "mp4 hevc ac3 direct safari",
			container: "mp4",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "hevc"},
				{Index: 1, CodecType: "audio", CodecName: "ac3", Language: "eng"},
			},
			profile:    ProfileSafari,
			mode:       modeDirect,
			videoIndex: 0, videoCodec: "hevc",
			audioIndex: 1, audioCodec: "ac3", audioLanguage: "eng",
			stepsContain:  []string{"audio codec ac3 is supported for the safari profile"},
			reasonContain: []string{"directly playable"},
		},
		{
			name:      "mp4 hevc ac3 remux chromium converts audio",
			container: "mp4",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "hevc"},
				{Index: 1, CodecType: "audio", CodecName: "ac3", Language: "eng"},
			},
			profile:    ProfileChromium,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "hevc",
			audioIndex: 1, audioCodec: "ac3", audioLanguage: "eng",
			stepsContain:  []string{"audio ac3 converted to aac"},
			reasonContain: []string{"audio codec ac3 is not directly playable for the chromium profile"},
		},
		{
			name:      "mp4 h264 alac remux chromium converts audio",
			container: "mp4",
			streams: []StreamInfo{
				video264,
				{Index: 1, CodecType: "audio", CodecName: "alac"},
			},
			profile:    ProfileChromium,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 1, audioCodec: "alac",
			stepsContain:  []string{"audio alac converted to aac"},
			reasonContain: []string{"audio codec alac is not directly playable for the chromium profile"},
		},
		{
			name:      "english audio preferred over default forces remux",
			container: "mp4",
			streams: []StreamInfo{
				video264,
				{Index: 1, CodecType: "audio", CodecName: "aac", Language: "fre", IsDefault: true},
				{Index: 2, CodecType: "audio", CodecName: "aac", Language: "eng"},
			},
			profile:    ProfileChromium,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 2, audioCodec: "aac", audioLanguage: "eng",
			reasonContain: []string{"differs from the browser default"},
		},
		{
			name:      "english tag trimmed and case-insensitive forces remux",
			container: "mp4",
			streams: []StreamInfo{
				video264,
				{Index: 1, CodecType: "audio", CodecName: "aac", Language: "jpn", IsDefault: true},
				{Index: 2, CodecType: "audio", CodecName: "aac", Language: "  ENG "},
			},
			profile:    ProfileSafari,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 2, audioCodec: "aac", audioLanguage: "eng",
			reasonContain: []string{"differs from the browser default"},
		},
		{
			name:      "default audio preferred when no english",
			container: "mp4",
			streams: []StreamInfo{
				video264,
				{Index: 1, CodecType: "audio", CodecName: "aac", Language: "spa"},
				{Index: 2, CodecType: "audio", CodecName: "aac", Language: "deu", IsDefault: true},
				{Index: 3, CodecType: "audio", CodecName: "aac", Language: "fra"},
			},
			profile:    ProfileChromium,
			mode:       modeDirect,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 2, audioCodec: "aac", audioLanguage: "deu",
			reasonContain: []string{"directly playable"},
		},
		{
			name:      "lowest audio index as last resort",
			container: "mp4",
			streams: []StreamInfo{
				video264,
				{Index: 3, CodecType: "audio", CodecName: "aac", Language: "deu"},
				{Index: 1, CodecType: "audio", CodecName: "aac", Language: "fra"},
			},
			profile:    ProfileChromium,
			mode:       modeDirect,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 1, audioCodec: "aac", audioLanguage: "fra",
			reasonContain: []string{"directly playable"},
		},
		{
			name:          "empty streams unsupported",
			container:     "mp4",
			streams:       nil,
			profile:       ProfileChromium,
			mode:          modeUnsupported,
			videoIndex:    -1,
			audioIndex:    -1,
			reasonContain: []string{"no video or audio streams"},
		},
		{
			name:      "audio-only unsupported",
			container: "m4a",
			streams: []StreamInfo{
				{Index: 0, CodecType: "audio", CodecName: "aac", Language: "eng"},
			},
			profile:    ProfileSafari,
			mode:       modeUnsupported,
			videoIndex: -1,
			audioIndex: 0, audioCodec: "aac", audioLanguage: "eng",
			reasonContain: []string{"no video stream"},
		},
		{
			name:      "lowest index video stream wins",
			container: "mp4",
			streams: []StreamInfo{
				{Index: 3, CodecType: "video", CodecName: "h264"},
				{Index: 1, CodecType: "video", CodecName: "hevc"},
				audioAAC,
			},
			profile:    ProfileChromium,
			mode:       modeDirect,
			videoIndex: 1, videoCodec: "hevc",
			audioIndex: 1, audioCodec: "aac", audioLanguage: "eng",
			reasonContain: []string{"directly playable"},
		},
		{
			name:      "video-only mp4 direct",
			container: "mp4",
			streams: []StreamInfo{
				video264,
			},
			profile:    ProfileChromium,
			mode:       modeDirect,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: -1,
			stepsContain: []string{
				"no audio stream; video-only playback",
			},
			reasonContain: []string{"directly playable"},
		},
		{
			name:      "video-only mkv remux",
			container: "matroska,webm",
			streams: []StreamInfo{
				video264,
			},
			profile:    ProfileChromium,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: -1,
			stepsContain: []string{
				"container matroska,webm is not browser-native",
				"container will be remuxed to mp4",
			},
			reasonContain: []string{"container matroska,webm is not browser-native"},
		},
		{
			name:      "unknown container remuxes with clear reason",
			container: "",
			streams: []StreamInfo{
				video264, audioAAC,
			},
			profile:    ProfileChromium,
			mode:       modeRemux,
			videoIndex: 0, videoCodec: "h264",
			audioIndex: 1, audioCodec: "aac", audioLanguage: "eng",
			stepsContain: []string{
				"container format is unknown",
				"audio aac will be copied",
			},
			reasonContain: []string{"container format is unknown"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := PlanFor(tc.container, tc.streams, tc.profile)
			if got.Mode != tc.mode {
				t.Errorf("Mode = %q, want %q (reason: %s)", got.Mode, tc.mode, got.Reason)
			}
			if got.Profile != tc.profile {
				t.Errorf("Profile = %q, want %q", got.Profile, tc.profile)
			}
			if got.VideoIndex != tc.videoIndex {
				t.Errorf("VideoIndex = %d, want %d", got.VideoIndex, tc.videoIndex)
			}
			if got.VideoCodec != tc.videoCodec {
				t.Errorf("VideoCodec = %q, want %q", got.VideoCodec, tc.videoCodec)
			}
			if got.AudioIndex != tc.audioIndex {
				t.Errorf("AudioIndex = %d, want %d", got.AudioIndex, tc.audioIndex)
			}
			if got.AudioCodec != tc.audioCodec {
				t.Errorf("AudioCodec = %q, want %q", got.AudioCodec, tc.audioCodec)
			}
			if got.AudioLanguage != tc.audioLanguage {
				t.Errorf("AudioLanguage = %q, want %q", got.AudioLanguage, tc.audioLanguage)
			}
			if got.Reason == "" {
				t.Error("Reason must never be empty")
			}
			if tc.mode == modeUnsupported {
				if len(got.Steps) != 0 {
					t.Errorf("unsupported plan has steps: %q", got.Steps)
				}
			} else if len(got.Steps) == 0 {
				t.Error("playable plan has no steps")
			}
			for _, want := range tc.stepsContain {
				if !hasStep(got.Steps, want) {
					t.Errorf("Steps %q missing %q", got.Steps, want)
				}
			}
			for _, want := range tc.reasonContain {
				if !strings.Contains(got.Reason, want) {
					t.Errorf("Reason %q missing %q", got.Reason, want)
				}
			}
		})
	}
}

func TestPlanForNormalizesProfile(t *testing.T) {
	for _, in := range []Profile{"", "bogus", "CHROMIUM"} {
		got := PlanFor("mp4", []StreamInfo{video264, audioAAC}, in)
		if got.Profile != ProfileChromium {
			t.Errorf("PlanFor(profile=%q).Profile = %q, want chromium", in, got.Profile)
		}
	}
	got := PlanFor("mp4", []StreamInfo{video264, audioAAC}, ProfileSafari)
	if got.Profile != ProfileSafari {
		t.Errorf("PlanFor(profile=safari).Profile = %q, want safari", got.Profile)
	}
}

// hasStep reports whether any step contains want.
func hasStep(steps []string, want string) bool {
	for _, step := range steps {
		if strings.Contains(step, want) {
			return true
		}
	}
	return false
}
