package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"
	"unicode"

	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/plutotv"
	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/pobreflix"
	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/startflix"
	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/topcine"
	"golang.org/x/text/unicode/norm"
)

type mediaLink struct {
	url, referer string
	hls          bool
}

type tryMedia func(context.Context, mediaLink) error

type videoSource struct {
	name string
	try  func(context.Context, tryMedia) error
}

var errUnavailable = errors.New("nenhum vídeo completo na versão pedida")

func trySources(ctx context.Context, item request, sources []videoSource, download tryMedia) error {
	names := make([]string, 0, len(sources))
	for _, source := range sources {
		if ctx.Err() != nil {
			break
		}
		names = append(names, source.name)
		if err := source.try(ctx, download); err == nil {
			return nil
		}
		os.Remove(item.File)
	}
	return fmt.Errorf("O GoAnime não entregou um vídeo completo na versão escolhida. Fontes consultadas: %s.", strings.Join(names, ", "))
}

func newSources(hc *http.Client, item request) []videoSource {
	sfx := startflix.NewClientWithHTTP(hc)
	tc := topcine.NewClientWithHTTP(hc)
	audio := startflix.AudioDubbed
	if item.Version == "subtitled" {
		audio = startflix.AudioSubtitled
	}
	return []videoSource{
		{"StartFlix", func(ctx context.Context, download tryMedia) error {
			searchCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
			panel, err := findPanel(searchCtx, sfx, item)
			cancel()
			if err == nil && tryPanel(ctx, sfx, panel, item, audio, download) == nil {
				return nil
			}
			if fallback, err := catalogPanel(item); err == nil && fallback.URL != panel.URL {
				return tryPanel(ctx, sfx, fallback, item, audio, download)
			}
			return errUnavailable
		}},
		{"TopCine", func(ctx context.Context, download tryMedia) error {
			panel, err := topCinePanel(ctx, tc, item)
			if err != nil {
				return err
			}
			return tryPanel(ctx, sfx, panel, item, audio, download)
		}},
		{"PobreFlix", func(ctx context.Context, download tryMedia) error {
			return tryPobreflix(ctx, pobreflix.NewClientWithHTTP(hc), sfx, item, audio, download)
		}},
		{"Pluto TV", func(ctx context.Context, download tryMedia) error {
			return tryPluto(ctx, plutotv.NewClientWithHTTP(hc), item, download)
		}},
	}
}

func episodeNumber[T any](item request, episodes []T, number func(T) int) int {
	if len(episodes) > 0 && number(episodes[0]) > 1 && item.CatalogEpisode >= number(episodes[0]) {
		return item.CatalogEpisode
	}
	return item.Episode
}

func panelPlayers(players []startflix.Player, kind startflix.MediaKind, audio startflix.Audio) []startflix.Player {
	var matches []startflix.Player
	for _, player := range players {
		playerAudio := player.Audio()
		if playerAudio == "" && kind == startflix.KindSeries {
			playerAudio = audio
		}
		if playerAudio == audio {
			matches = append(matches, player)
		}
	}
	return matches
}

func tryPanel(ctx context.Context, client *startflix.Client, panel startflix.Panel, item request, audio startflix.Audio, download tryMedia) error {
	listCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	page, err := episodePage(listCtx, client, panel, item, audio)
	if err != nil {
		cancel()
		return err
	}
	players, err := client.Players(listCtx, page)
	cancel()
	if err != nil {
		return err
	}
	for _, player := range panelPlayers(players, panel.Kind, audio) {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if player.IsDirectFile() || strings.Contains(strings.ToLower(player.URL), ".mp4") {
			if download(ctx, mediaLink{url: player.URL, referer: panel.Origin() + "/"}) == nil {
				return nil
			}
		}
		resolveCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
		stream, err := client.ResolveStreamFor(resolveCtx, []startflix.Player{player}, audio)
		cancel()
		if err == nil && stream.Audio == audio &&
			download(ctx, mediaLink{url: stream.URL, referer: stream.Referer, hls: stream.HLS}) == nil {
			return nil
		}
	}
	return errUnavailable
}

func catalogPanel(item request) (startflix.Panel, error) {
	if item.Type == "series" {
		return startflix.SeriesPanel(item.TMDB), nil
	}
	if imdbID.MatchString(item.IMDb) {
		return startflix.MoviePanel(item.IMDb), nil
	}
	return startflix.Panel{}, errUnavailable
}

func topCinePanel(ctx context.Context, client *topcine.Client, item request) (startflix.Panel, error) {
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	seen := map[string]bool{}
	for _, name := range item.Titles {
		results, err := client.Search(ctx, name)
		if err != nil {
			continue
		}
		for _, result := range results {
			if string(result.Kind) != item.Type || seen[result.URL] || len(seen) >= 20 {
				continue
			}
			seen[result.URL] = true
			title, err := client.Title(ctx, result.URL)
			if err == nil && string(title.Kind) == item.Type && title.TMDBID == item.TMDB {
				// GoAnime maps TopCine titles to this panel by TMDB/IMDb ID.
				return catalogPanel(item)
			}
		}
	}
	return startflix.Panel{}, errUnavailable
}

func tryPobreflix(ctx context.Context, client *pobreflix.Client, sfx *startflix.Client, item request, audio startflix.Audio, download tryMedia) error {
	searchCtx, cancel := context.WithTimeout(ctx, 70*time.Second)
	defer cancel()
	want := pobreflix.Audio(audio)
	seen := map[string]bool{}
	confirmed := false
	for _, name := range item.Titles {
		results, err := client.Search(searchCtx, name)
		if err != nil {
			continue
		}
		for _, result := range results {
			if string(result.Kind) != item.Type || seen[result.URL] || len(seen) >= 20 ||
				(result.Audio != "" && result.Audio != want) {
				continue
			}
			seen[result.URL] = true
			title, err := client.Title(searchCtx, result.URL)
			if err != nil || string(title.Kind) != item.Type || title.TMDBID != item.TMDB ||
				(title.Audio != "" && title.Audio != want) {
				continue
			}
			confirmed = true
			servers, referer, inherited := title.Servers, result.URL, title.Audio
			if inherited == "" {
				inherited = result.Audio
			}
			if item.Type == "series" {
				servers, referer, inherited = pobreflixEpisode(searchCtx, client, title, item, want, inherited)
			}
			for _, server := range servers {
				if server.Audio != "" && server.Audio != want {
					continue
				}
				if server.Direct() && (server.Audio == want || inherited == want) {
					for _, link := range []string{server.Download, server.URL} {
						if link != "" && download(ctx, mediaLink{url: link, referer: referer}) == nil {
							return nil
						}
					}
				} else if client.IsSolverFreePlayer(server.URL) {
					resolveCtx, stop := context.WithTimeout(ctx, 30*time.Second)
					stream, err := client.ResolveRedeflix(resolveCtx, server.URL, want)
					stop()
					if err == nil && stream.Audio == want &&
						download(ctx, mediaLink{url: stream.URL, referer: stream.Referer}) == nil {
						return nil
					}
				}
			}
		}
	}
	if confirmed {
		if panel, err := catalogPanel(item); err == nil {
			return tryPanel(ctx, sfx, panel, item, audio, download)
		}
	}
	return errUnavailable
}

func pobreflixEpisode(ctx context.Context, client *pobreflix.Client, title pobreflix.Title, item request, want, inherited pobreflix.Audio) ([]pobreflix.Server, string, pobreflix.Audio) {
	for _, season := range title.Seasons {
		if season.Number != item.Season || (season.Audio != "" && season.Audio != want) {
			continue
		}
		target := episodeNumber(item, season.Episodes, func(ep pobreflix.Episode) int { return ep.Number })
		for _, episode := range season.Episodes {
			if episode.Number != target || (episode.Audio != "" && episode.Audio != want) {
				continue
			}
			path := client.EpisodeURL(title, item.Season, target)
			page, err := client.Episode(ctx, path)
			if err != nil || (page.Series.TMDBID != 0 && page.Series.TMDBID != item.TMDB) ||
				(page.Season != 0 && page.Season != item.Season) || (page.Number != 0 && page.Number != target) {
				continue
			}
			if episode.Audio == want || season.Audio == want {
				inherited = want
			}
			return page.Servers, path, inherited
		}
	}
	return nil, "", ""
}

func normalizedTitle(name string) string {
	words := strings.FieldsFunc(norm.NFD.String(strings.ToLower(name)), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r) && !unicode.IsMark(r)
	})
	return strings.Map(func(r rune) rune {
		if unicode.IsMark(r) {
			return -1
		}
		return r
	}, strings.Join(words, " "))
}

func tryPluto(ctx context.Context, client *plutotv.Client, item request, download tryMedia) error {
	searchCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	var match plutotv.Title
	for _, name := range item.Titles {
		results, err := client.Search(searchCtx, name)
		if err != nil {
			continue
		}
		for _, result := range results {
			if string(result.Kind) != item.Type || normalizedTitle(result.Name) != normalizedTitle(name) {
				continue
			}
			if item.Type == "movie" && item.Year != "" && result.Year() != item.Year {
				continue
			}
			if match.ID != "" && match.ID != result.ID {
				return errUnavailable
			}
			match = result
		}
	}
	// Pluto's catalog names the language, but does not identify PT-BR subtitle tracks.
	if match.ID == "" || item.Version != "dubbing" || !strings.EqualFold(match.Language, "PT") {
		return errUnavailable
	}
	link := match.URL()
	if item.Type == "series" {
		show, err := client.Show(searchCtx, link)
		if err != nil {
			return err
		}
		link = ""
		for _, season := range show.Seasons {
			if season.Number != item.Season {
				continue
			}
			target := episodeNumber(item, season.Episodes, func(ep plutotv.Episode) int { return ep.Number })
			for _, episode := range season.Episodes {
				if episode.Number == target {
					link = plutotv.EpisodeURL(show.ID, episode.ID)
					break
				}
			}
		}
		if link == "" {
			return errUnavailable
		}
	}
	stream, err := client.Stream(searchCtx, link, "best")
	if err != nil {
		return err
	}
	return download(ctx, mediaLink{url: plutotv.PlayURL(stream), referer: "https://pluto.tv/", hls: true})
}
