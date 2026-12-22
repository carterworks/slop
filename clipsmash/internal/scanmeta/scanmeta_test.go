package scanmeta

import "testing"

func TestIsVideoFile(t *testing.T) {
	want := []string{
		"movie.mkv", "MOVIE.MP4", "a.m4v", "a.mov", "a.avi", "a.webm",
		"a.ts", "a.m2ts", "a.mpg", "a.mpeg", "a.wmv", "a.flv", "a.vob", "a.iso",
	}
	for _, name := range want {
		if !IsVideoFile(name) {
			t.Errorf("IsVideoFile(%q) = false, want true", name)
		}
	}
	reject := []string{"", "movie.srt", "movie", "movie.txt", "mkv", "movie.mkv.bak", "movie.ass"}
	for _, name := range reject {
		if IsVideoFile(name) {
			t.Errorf("IsVideoFile(%q) = true, want false", name)
		}
	}
}

func TestIsTextSubtitle(t *testing.T) {
	for _, name := range []string{"a.srt", "A.SRT", "a.ass", "a.ssa", "a.vtt", "Movie (2018).en.srt"} {
		if !IsTextSubtitle(name) {
			t.Errorf("IsTextSubtitle(%q) = false, want true", name)
		}
	}
	for _, name := range []string{"", "a.mkv", "a.sub", "a", "a.srt.bak", "a.idx"} {
		if IsTextSubtitle(name) {
			t.Errorf("IsTextSubtitle(%q) = true, want false", name)
		}
	}
}

func TestSidecarStem(t *testing.T) {
	cases := []struct{ in, want string }{
		{"Movie (2018).srt", "Movie (2018)"},
		{"Movie (2018).en.srt", "Movie (2018).en"},
		{"Movie", "Movie"},
		{"", ""},
		{"archive.tar.gz", "archive.tar"},
	}
	for _, tc := range cases {
		if got := SidecarStem(tc.in); got != tc.want {
			t.Errorf("SidecarStem(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSidecarLanguage(t *testing.T) {
	cases := []struct{ in, want string }{
		{"Movie.de.srt", "de"},
		{"Movie.en.srt", "en"},
		{"Movie.eng.srt", "en"},
		{"Movie.english.srt", "en"},
		{"Movie.EN.srt", "en"},
		{"Movie.es.srt", "es"},
		{"Movie.fr.srt", "fr"},
		{"Movie.srt", ""},
		{"Movie.28157.eng.srt", "en"},
		{"Show.S01E01.Title.1.fr.srt", "fr"},
		{"Movie.2020.2160p.srt", ""},
		{"Movie.2020.srt", ""},
		{"Movie.en.forced.srt", "en"},
		{"Movie.en.eng.english.srt", "en"},
		{"Show.S01E01.sdh.srt", ""},
		{"Movie.subtitulos.es.srt", "es"},
		{"", ""},
	}
	for _, tc := range cases {
		if got := SidecarLanguage(tc.in); got != tc.want {
			t.Errorf("SidecarLanguage(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSidecarFlags(t *testing.T) {
	cases := []struct {
		in         string
		forced     bool
		sdh        bool
		commentary bool
	}{
		{"S01E01.sdh.srt", false, true, false},
		{"S01E01.forced.srt", true, false, false},
		{"S01E01.HI.srt", false, true, false},
		{"S01E01.cc.srt", false, true, false},
		{"S01E01.commentary.srt", false, false, true},
		{"Movie.sdh.forced.srt", true, true, false},
		{"S01E01.srt", false, false, false},
		{"", false, false, false},
	}
	for _, tc := range cases {
		forced, sdh, commentary := SidecarFlags(tc.in)
		if forced != tc.forced || sdh != tc.sdh || commentary != tc.commentary {
			t.Errorf("SidecarFlags(%q) = (%v, %v, %v), want (%v, %v, %v)",
				tc.in, forced, sdh, commentary, tc.forced, tc.sdh, tc.commentary)
		}
	}
}

func TestMatchSidecar(t *testing.T) {
	match := []struct{ media, sidecar string }{
		{"Movie (2018)", "Movie (2018).srt"},
		{"Movie (2018)", "Movie (2018).en.srt"},
		{"Movie (2018)", "Movie (2018).28157.eng.srt"},
		{"Show.S01E01.Title", "Show.S01E01.Title.1.de.srt"},
		{"Show.S01E01.Title", "Show.S01E01.Title.en.srt"},
		{"S01E01", "S01E01.sdh.srt"},
		{"S01E01", "S01E01.forced.srt"},
		{"S01E01", "S01E01.HI.srt"},
		{"S01E01", "S01E01.cc.srt"},
		{"Movie (2018)", "Movie (2018).en.sdh.srt"},
		{"Movie (2018)", "movie (2018).EN.srt"},
	}
	for _, tc := range match {
		if !MatchSidecar(tc.media, tc.sidecar) {
			t.Errorf("MatchSidecar(%q, %q) = false, want true", tc.media, tc.sidecar)
		}
	}

	reject := []struct{ media, sidecar string }{
		{"Show.S01E01.Title", "Show.S01E01.Other.en.srt"},
		{"Movie (2018)", "Other Movie (2019).en.srt"},
		{"S01E01", "S01E02.en.srt"},
		{"Movie (2018)", "Movie (2018) Extended.en.srt"},
		{"S01E01", "S01E01.extended.srt"},
		{"Movie (2018)", "Movie (2018).srt.bak"},
		{"", "Movie.en.srt"},
		{"Movie (2018)", ""},
	}
	for _, tc := range reject {
		if MatchSidecar(tc.media, tc.sidecar) {
			t.Errorf("MatchSidecar(%q, %q) = true, want false", tc.media, tc.sidecar)
		}
	}
}

func TestCleanStem(t *testing.T) {
	cases := []struct {
		in        string
		wantTitle string
		wantYear  int
	}{
		{"Movie (2018)", "Movie", 2018},
		{"Movie [2018]", "Movie", 2018},
		{"The.Matrix.1999", "The Matrix 1999", 0},
		{"Show.S01E01.Title", "Show S01E01 Title", 0},
		{"The_Matrix", "The Matrix", 0},
		{"  Spaced   Out  ", "Spaced Out", 0},
		{"VeggieTales - Rack, Shack, & Benny (1995) {edition–Re-Moulded}", "VeggieTales - Rack, Shack, & Benny", 1995},
		{"Ted Lasso.S03E08.We’ll Never Have Paris", "Ted Lasso.S03E08.We’ll Never Have Paris", 0},
		{"(2018)", "", 2018},
		{"", "", 0},
	}
	for _, tc := range cases {
		title, year := CleanStem(tc.in)
		if title != tc.wantTitle || year != tc.wantYear {
			t.Errorf("CleanStem(%q) = (%q, %d), want (%q, %d)",
				tc.in, title, year, tc.wantTitle, tc.wantYear)
		}
	}
}

func TestParsePathTV(t *testing.T) {
	cases := []struct {
		name string
		path string
		want Identity
	}{
		{
			name: "bridgerton",
			path: "Bridgerton (2020)/Season 01/Bridgerton.S01E01.Diamond of the First Water.mkv",
			want: Identity{
				Kind: "tv", Title: "Bridgerton", Show: "Bridgerton",
				Season: 1, Episode: 1, EpisodeTitle: "Diamond of the First Water",
			},
		},
		{
			name: "traitors",
			path: "The Traitors (US) (2023)/Season 04/The Traitors (US).S04E12.Reunion.mkv",
			want: Identity{
				Kind: "tv", Title: "The Traitors (US)", Show: "The Traitors (US)",
				Season: 4, Episode: 12, EpisodeTitle: "Reunion",
			},
		},
		{
			name: "friends without episode title",
			path: "Friends (1994)/Season 09/Friends (1994).S09E17.mkv",
			want: Identity{
				Kind: "tv", Title: "Friends", Show: "Friends",
				Season: 9, Episode: 17,
			},
		},
		{
			name: "adventure time with parenthetical",
			path: "Adventure Time (2010)/Season 07/Adventure Time.S07E09.Stakes - The Empress Eyes (4).mkv",
			want: Identity{
				Kind: "tv", Title: "Adventure Time", Show: "Adventure Time",
				Season: 7, Episode: 9, EpisodeTitle: "Stakes - The Empress Eyes (4)",
			},
		},
		{
			name: "curly apostrophe",
			path: "Ted Lasso (2020)/Season 03/Ted Lasso.S03E08.We’ll Never Have Paris.mkv",
			want: Identity{
				Kind: "tv", Title: "Ted Lasso", Show: "Ted Lasso",
				Season: 3, Episode: 8, EpisodeTitle: "We’ll Never Have Paris",
			},
		},
		{
			name: "fallout",
			path: "Fallout (2024)/Season 02/Fallout.S02E01.The Innovator.mkv",
			want: Identity{
				Kind: "tv", Title: "Fallout", Show: "Fallout",
				Season: 2, Episode: 1, EpisodeTitle: "The Innovator",
			},
		},
		{
			name: "lonesome dove",
			path: "Lonesome Dove (1989)/Season 01/Lonesome Dove.S01E03.The Plains.mkv",
			want: Identity{
				Kind: "tv", Title: "Lonesome Dove", Show: "Lonesome Dove",
				Season: 1, Episode: 3, EpisodeTitle: "The Plains",
			},
		},
		{
			name: "multi episode suffixed",
			path: "Show/Season 01/Show.S01E02E03.Title.mkv",
			want: Identity{
				Kind: "tv", Title: "Show", Show: "Show",
				Season: 1, Episode: 2, EpisodeEnd: 3, EpisodeTitle: "Title",
			},
		},
		{
			name: "multi episode dashed",
			path: "Show/Season 01/Show.S01E02-E03.Title.mkv",
			want: Identity{
				Kind: "tv", Title: "Show", Show: "Show",
				Season: 1, Episode: 2, EpisodeEnd: 3, EpisodeTitle: "Title",
			},
		},
		{
			name: "multi episode four",
			path: "Show/Season 01/Show.S01E02E03E04.Title.mkv",
			want: Identity{
				Kind: "tv", Title: "Show", Show: "Show",
				Season: 1, Episode: 2, EpisodeEnd: 4, EpisodeTitle: "Title",
			},
		},
		{
			name: "x marker",
			path: "Show/Season 01/Show.1x02.Pilot.mkv",
			want: Identity{
				Kind: "tv", Title: "Show", Show: "Show",
				Season: 1, Episode: 2, EpisodeTitle: "Pilot",
			},
		},
		{
			name: "season from marker",
			path: "Show (2019)/Show.S02E05.Title.mkv",
			want: Identity{
				Kind: "tv", Title: "Show", Show: "Show",
				Season: 2, Episode: 5, EpisodeTitle: "Title",
			},
		},
		{
			name: "series folder",
			path: "Show/Series 1/Show.S01E02.Title.mkv",
			want: Identity{
				Kind: "tv", Title: "Show", Show: "Show",
				Season: 1, Episode: 2, EpisodeTitle: "Title",
			},
		},
		{
			name: "short season folder",
			path: "Show/S01/Show.S01E02.Title.mkv",
			want: Identity{
				Kind: "tv", Title: "Show", Show: "Show",
				Season: 1, Episode: 2, EpisodeTitle: "Title",
			},
		},
		{
			name: "lowercase marker",
			path: "show/season 03/show.s03e04.my title.mkv",
			want: Identity{
				Kind: "tv", Title: "show", Show: "show",
				Season: 3, Episode: 4, EpisodeTitle: "my title",
			},
		},
		{
			name: "no episode marker falls back to stem",
			path: "Bridgerton (2020)/Season 02/Bridgerton - A Very Special Episode.mkv",
			want: Identity{
				Kind: "tv", Title: "Bridgerton - A Very Special Episode",
				Show: "Bridgerton", Season: 2,
			},
		},
		{
			name: "single component with marker",
			path: "Bridgerton.S01E01.Diamond of the First Water.mkv",
			want: Identity{
				Kind: "tv", Title: "Bridgerton", Show: "Bridgerton",
				Season: 1, Episode: 1, EpisodeTitle: "Diamond of the First Water",
			},
		},
		{
			name: "backslash separators",
			path: `Bridgerton (2020)\Season 01\Bridgerton.S01E01.Diamond.mkv`,
			want: Identity{
				Kind: "tv", Title: "Bridgerton", Show: "Bridgerton",
				Season: 1, Episode: 1, EpisodeTitle: "Diamond",
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ParsePath("tv", tc.path); got != tc.want {
				t.Errorf("ParsePath(\"tv\", %q) =\n%+v\nwant\n%+v", tc.path, got, tc.want)
			}
		})
	}
}

func TestParsePathMovie(t *testing.T) {
	cases := []struct {
		name string
		path string
		want Identity
	}{
		{
			name: "plex versions keeps movie title",
			path: "Ant-Man and the Wasp (2018)/Plex Versions/Optimized for TV/Ant-Man and the Wasp (2018).mkv",
			want: Identity{Kind: "movie", Title: "Ant-Man and the Wasp", Year: 2018},
		},
		{
			name: "edition marker en dash",
			path: "VeggieTales - Rack, Shack & Benny (1995)/VeggieTales - Rack, Shack, & Benny (1995) {edition–Re-Moulded}.mkv",
			want: Identity{Kind: "movie", Title: "VeggieTales - Rack, Shack & Benny", Year: 1995},
		},
		{
			name: "folder and stem year",
			path: "KPop Demon Hunters (2025)/KPop Demon Hunters (2025).mkv",
			want: Identity{Kind: "movie", Title: "KPop Demon Hunters", Year: 2025},
		},
		{
			name: "file directly in root",
			path: "Random Movie (2020).mp4",
			want: Identity{Kind: "movie", Title: "Random Movie", Year: 2020},
		},
		{
			name: "folder title preferred over stem",
			path: "Title (2018)/file.mkv",
			want: Identity{Kind: "movie", Title: "Title", Year: 2018},
		},
		{
			name: "extras appends cleaned stem",
			path: "Movie (2001)/Featurettes/Behind the Scenes.mkv",
			want: Identity{Kind: "movie", Title: "Movie - Behind the Scenes", Year: 2001},
		},
		{
			name: "extras behind the scenes capitalization",
			path: "Movie (2001)/Behind The Scenes/On Set.mkv",
			want: Identity{Kind: "movie", Title: "Movie - On Set", Year: 2001},
		},
		{
			name: "bracket year folder",
			path: "Title [2018]/file.mkv",
			want: Identity{Kind: "movie", Title: "Title", Year: 2018},
		},
		{
			name: "edition marker in folder",
			path: "Movie (2018) {edition—Director's Cut}/file.mkv",
			want: Identity{Kind: "movie", Title: "Movie", Year: 2018},
		},
		{
			name: "folder without year falls back to stem",
			path: "Some Movie/film.mkv",
			want: Identity{Kind: "movie", Title: "film"},
		},
		{
			name: "unicode title",
			path: "Èté (2021)/Èté.mkv",
			want: Identity{Kind: "movie", Title: "Èté", Year: 2021},
		},
		{
			name: "file without extension",
			path: "Documentary",
			want: Identity{Kind: "movie", Title: "Documentary"},
		},
		{
			name: "backslash separators",
			path: `Title (2018)\file.mkv`,
			want: Identity{Kind: "movie", Title: "Title", Year: 2018},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ParsePath("movie", tc.path); got != tc.want {
				t.Errorf("ParsePath(\"movie\", %q) =\n%+v\nwant\n%+v", tc.path, got, tc.want)
			}
		})
	}
}

func TestParsePathEmpty(t *testing.T) {
	cases := []struct {
		kind string
		path string
		want Identity
	}{
		{"movie", "", Identity{Kind: "movie"}},
		{"tv", "", Identity{Kind: "tv"}},
		{"movie", "   ", Identity{Kind: "movie"}},
		{"tv", "/", Identity{Kind: "tv"}},
		{"movie", "///", Identity{Kind: "movie"}},
		{"movie", "//movie (2018)//file.mkv", Identity{Kind: "movie", Title: "movie", Year: 2018}},
		{"tv", "//Show (2018)//Season 01//Show.S01E01.Title.mkv", Identity{
			Kind: "tv", Title: "Show", Show: "Show",
			Season: 1, Episode: 1, EpisodeTitle: "Title",
		}},
	}
	for _, tc := range cases {
		if got := ParsePath(tc.kind, tc.path); got != tc.want {
			t.Errorf("ParsePath(%q, %q) = %+v, want %+v", tc.kind, tc.path, got, tc.want)
		}
	}
}

func TestParsePathShowLevelRoots(t *testing.T) {
	cases := []struct {
		name   string
		rel    string
		show   string
		season int
		ep     int
		title  string
	}{
		{
			name:   "season folder as root",
			rel:    "Season 01/Bridgerton.S01E01.Diamond of the First Water.mkv",
			show:   "Bridgerton",
			season: 1, ep: 1,
		},
		{
			name:   "show folder as root",
			rel:    "Bridgerton.S01E01.Diamond of the First Water.mkv",
			show:   "Bridgerton",
			season: 1, ep: 1,
		},
		{
			name:   "show folder with season subfolder",
			rel:    "Bridgerton (2020)/Season 01/Bridgerton.S01E01.Diamond of the First Water.mkv",
			show:   "Bridgerton",
			season: 1, ep: 1,
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			id := ParsePath("tv", c.rel)
			if id.Show != c.show {
				t.Errorf("show = %q, want %q", id.Show, c.show)
			}
			if id.Season != c.season || id.Episode != c.ep {
				t.Errorf("season/episode = %d/%d, want %d/%d", id.Season, id.Episode, c.season, c.ep)
			}
		})
	}
}
