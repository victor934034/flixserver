package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/pobreflix"
	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/startflix"
)

func TestRejectNonPublicAddresses(t *testing.T) {
	for _, value := range []string{"127.0.0.1", "100.100.100.200", "169.254.169.254", "10.0.0.1", "::1", "::ffff:172.16.0.1"} {
		if publicIP(netip.MustParseAddr(value)) {
			t.Fatalf("accepted non-public address %s", value)
		}
	}
	if !publicIP(netip.MustParseAddr("8.8.8.8")) {
		t.Fatal("public IPv4 was rejected")
	}
}

func TestSourceFallbackContinuesAfterAnInvalidVideo(t *testing.T) {
	var attempted []string
	var reported []string
	sources := []videoSource{
		{"StartFlix", func(ctx context.Context, download tryMedia) error {
			return download(ctx, mediaLink{url: "invalid-mp4"})
		}},
		{"TopCine", func(ctx context.Context, download tryMedia) error {
			// The other catalog points to the same player.
			return download(ctx, mediaLink{url: "invalid-mp4"})
		}},
		{"PobreFlix", func(ctx context.Context, download tryMedia) error {
			return download(ctx, mediaLink{url: "complete-hls", hls: true})
		}},
		{"Pluto TV", func(ctx context.Context, download tryMedia) error {
			t.Fatal("continued searching after finding a complete video")
			return nil
		}},
	}
	item := request{
		File: filepath.Join(t.TempDir(), "video.mp4.part"),
		reportSource: func(source string, attempt int, status string) {
			reported = append(reported, fmt.Sprintf("%d %s %s", attempt, source, status))
		},
	}
	err := trySources(context.Background(), item, sources,
		func(_ context.Context, media mediaLink) error {
			attempted = append(attempted, media.url)
			if media.hls {
				return nil
			}
			return errProbe
		})
	if err != nil || !reflect.DeepEqual(attempted, []string{"invalid-mp4", "complete-hls"}) {
		t.Fatalf("fallback returned %v after trying %v", err, attempted)
	}
	want := []string{"1 StartFlix trying", "1 StartFlix invalid_mp4", "2 PobreFlix trying"}
	if !reflect.DeepEqual(reported, want) {
		t.Fatalf("reported %v, want %v", reported, want)
	}
}

func TestPanelTriesEmbeddedPlayersInTheRequestedAudio(t *testing.T) {
	players := []startflix.Player{
		{URL: "https://example.com/wrong.mp4", Type: "videojs", Label: "Legendado"},
		{URL: "https://example.com/embed", Type: "iframe", Label: "Player #1"},
		{URL: "https://example.com/alternate", Type: "iframe", Label: "Dublado"},
	}
	got := panelPlayers(players, startflix.AudioDubbed, startflix.AudioDubbed)
	if !reflect.DeepEqual(got, players[1:]) {
		t.Fatalf("expected both dubbed episode players, got %v", got)
	}
	got = panelPlayers(players, "", startflix.AudioDubbed)
	if !reflect.DeepEqual(got, players[2:]) {
		t.Fatalf("expected only the explicitly dubbed movie player, got %v", got)
	}
	got = panelPlayers(players, startflix.AudioSubtitled, startflix.AudioDubbed)
	if !reflect.DeepEqual(got, players[2:]) {
		t.Fatalf("expected only explicitly dubbed players from a subtitled episode list, got %v", got)
	}
}

func TestPobreflixVerificationFallsBackToAnotherServer(t *testing.T) {
	player := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("unexpected %s to verification page", r.Method)
		}
		fmt.Fprint(w, `<form id="rf-gate-form"><input name="rf_gate_ticket" value="sample"></form>`)
	}))
	defer player.Close()
	t.Setenv("GOANIME_POBREFLIX_OPEN_PLAYER_HOSTS", "127.0.0.1")
	client := pobreflix.NewClientForTest(player.Client(), player.URL, filepath.Join(t.TempDir(), "catalog.json"))
	const direct = "https://cdn.example/video.mp4"
	servers := []pobreflix.Server{
		{URL: player.URL + "/filme/1", Audio: pobreflix.AudioDubbed},
		{URL: direct, Audio: pobreflix.AudioDubbed},
	}
	var statuses []string
	item := request{reportListing: func(status string) { statuses = append(statuses, status) }}
	download := func(_ context.Context, media mediaLink) error {
		if media.url != direct {
			t.Fatalf("unexpected media URL %q", media.url)
		}
		return nil
	}
	if !tryPobreflixServers(t.Context(), client, servers, player.URL, pobreflix.AudioDubbed, "", item, download) {
		t.Fatal("direct server after verification was not tried")
	}
	if want := []string{"player", "verification_required", "player"}; !reflect.DeepEqual(statuses, want) {
		t.Fatalf("statuses %v, want %v", statuses, want)
	}
}

func TestPanelFindsExplicitDubInTheOtherEpisodeList(t *testing.T) {
	var visited []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/series/123":
			fmt.Fprint(w, `<ul class="header-navigation"><li data-season-id="2" data-season-number="2">2</li></ul>
				<div class="cards"><div class="card"><h2 class="card-title">Legendado</h2><ul>
				<li data-season-id="2" data-episode-id="11"><a>1 - Episode</a></li>
				</ul></div></div>`)
		case "/episodio/11":
			fmt.Fprint(w, `<button data-show-player="1" data-source="https://example.com/unspecified.mp4" data-type="videojs">Player 1</button>
				<button data-show-player="2" data-source="https://example.com/dub.mp4" data-type="videojs">Dublado</button>`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client := startflix.NewClientForTest(server.Client(), server.URL)
	panel := startflix.Panel{URL: server.URL + "/series/123", Kind: startflix.KindSeries, TMDBID: 123}
	err := tryPanel(context.Background(), client, panel, request{Season: 2, Episode: 1, CatalogEpisode: 1},
		startflix.AudioDubbed, func(_ context.Context, media mediaLink) error {
			visited = append(visited, media.url)
			return nil
		})
	if err != nil || !reflect.DeepEqual(visited, []string{"https://example.com/dub.mp4"}) {
		t.Fatalf("alternate list produced %v, %v", visited, err)
	}
}

func TestDownloadHLSProducesMP4OnlyForCompletePlaylists(t *testing.T) {
	for _, binary := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(binary); err != nil {
			t.Skipf("%s is not installed", binary)
		}
	}

	dir := t.TempDir()
	segment := filepath.Join(dir, "segment.ts")
	cmd := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=size=64x64:rate=25",
		"-f", "lavfi", "-i", "sine=frequency=440", "-t", "0.5", "-c:v", "mpeg2video", "-c:a", "aac", "-f", "mpegts", segment)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("generate test segment: %v: %s", err, output)
	}

	for _, tc := range []struct {
		name, playlist string
		ok             bool
	}{
		{"complete with a signed URL", "#EXTINF:0.5,\nsegment.ts\n#EXT-X-ENDLIST\n", true},
		{"open playlist", "#EXTINF:0.5,\nsegment.ts\n", false},
		{"one bad segment among 21", strings.Repeat("#EXTINF:0.5,\nsegment.ts\n", 20) + "#EXTINF:0.5,\nbad.ts\n#EXT-X-ENDLIST\n", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/watch":
					w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
					fmt.Fprint(w, "#EXTM3U\n#EXT-X-TARGETDURATION:1\n"+tc.playlist)
				case "/segment.ts":
					http.ServeFile(w, r, segment)
				case "/bad.ts":
					w.Write([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'})
				default:
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			item := request{File: filepath.Join(t.TempDir(), "video.mp4.part"), MaxBytes: 2 << 20, WorkBytes: 4 << 20}
			var progress []string
			item.report = func(phase string, percent int) { progress = append(progress, fmt.Sprintf("%s %d", phase, percent)) }
			err := downloadMedia(context.Background(), server.Client(), mediaLink{url: server.URL + "/watch?token=sample"}, item)
			if (err == nil) != tc.ok {
				t.Fatalf("download returned %v, success expected %t", err, tc.ok)
			}
			if _, err := os.Stat(strings.TrimSuffix(item.File, ".part") + ".hls.part"); !os.IsNotExist(err) {
				t.Fatalf("temporary HLS file remained: %v", err)
			}
			if _, err := os.Stat(item.File); !tc.ok && !os.IsNotExist(err) {
				t.Fatalf("failed download left an output file: %v", err)
			}
			if tc.ok && !reflect.DeepEqual(progress, []string{"download 0", "download 99", "converting -1", "validating -1"}) {
				t.Fatalf("unexpected HLS progress: %v", progress)
			}
		})
	}
}

func TestTransferRequiresFullResponseAndExpectedContentType(t *testing.T) {
	tests := []struct {
		name   string
		status int
		mime   string
		size   string
		body   string
		ok     bool
	}{
		{"complete", 200, "video/mp4", "5", "12345", true},
		{"interrupted", 200, "video/mp4", "9", "12345", false},
		{"partial response", 206, "video/mp4", "5", "12345", false},
		{"no length", 200, "video/mp4", "", "12345", false},
		{"access denied", 403, "text/html", "5", "12345", false},
		{"manifest", 200, "application/vnd.apple.mpegurl", "5", "12345", false},
		{"HTML mislabeled as MP4", 200, "video/mp4", "7", "<html/>", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", tt.mime)
				if tt.size != "" {
					w.Header().Set("Content-Length", tt.size)
				} else {
					w.Header().Set("Transfer-Encoding", "chunked")
				}
				w.WriteHeader(tt.status)
				_, _ = fmt.Fprint(w, tt.body)
			}))
			defer server.Close()
			file := filepath.Join(t.TempDir(), "film.mp4.part")
			var progress []int
			err := transfer(context.Background(), server.Client(), server.URL, "", request{
				File: file, MaxBytes: 10, report: func(_ string, percent int) { progress = append(progress, percent) },
			})
			if (err == nil) != tt.ok {
				t.Fatalf("transfer returned %v, success expected %t", err, tt.ok)
			}
			if tt.ok {
				if !reflect.DeepEqual(progress, []int{0, 99, 100}) {
					t.Fatalf("unexpected MP4 progress: %v", progress)
				}
				got, err := os.ReadFile(file)
				if err != nil || string(got) != tt.body {
					t.Fatalf("unexpected file %q (%v)", got, err)
				}
			} else if len(progress) > 0 && progress[len(progress)-1] == 100 {
				t.Fatalf("invalid transfer reported completion: %v", progress)
			}
		})
	}
}

func TestMediaResponseRequiresVideoOrPlaylist(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		ok         bool
	}{
		{"MP4", "0000ftypisom", true},
		{"HLS", "#EXTM3U\n#EXT-X-ENDLIST\n", true},
		{"HTML", "<html>Not a video</html>", false},
		{"JSON", "{\"error\":\"unavailable\"}", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Range") != "bytes=0-511" {
					t.Error("media inspection must request a bounded sample")
				}
				w.Header().Set("Content-Type", "video/mp4")
				_, _ = fmt.Fprint(w, tc.body)
			}))
			defer server.Close()
			if got := mediaResponse(context.Background(), server.Client(), mediaLink{url: server.URL}); got != tc.ok {
				t.Fatalf("media response accepted = %t, want %t", got, tc.ok)
			}
		})
	}
}
