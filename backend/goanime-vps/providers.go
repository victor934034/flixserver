package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"slices"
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
	height       int
	sharedPanel  bool
}

type tryMedia func(context.Context, mediaLink) error

type videoSource struct {
	name string
	try  func(context.Context, tryMedia) error
}

var errUnavailable = errors.New("nenhum vídeo completo na versão pedida")
var errNoResolvedMedia = errors.New("O GoAnime não conseguiu abrir mídia na versão escolhida")

func (item request) listing(status string) {
	if item.reportListing != nil {
		item.reportListing(status)
	}
}

func trySources(ctx context.Context, item request, sources []videoSource, download tryMedia) error {
	names := make([]string, 0, len(sources))
	attempted := make(map[mediaLink]error)
	var localFailure error
	for _, source := range sources {
		if ctx.Err() != nil {
			break
		}
		if !slices.Contains(names, source.name) {
			names = append(names, source.name)
		}
		attempt := func(ctx context.Context, media mediaLink) error {
			if localFailure != nil {
				return localFailure
			}
			key := media
			key.height = 0
			key.sharedPanel = false
			if err, seen := attempted[key]; seen {
				return err
			}
			number := len(attempted) + 1
			if item.reportSource != nil {
				item.reportSource(source.name, number, "trying")
			}
			err := download(ctx, media)
			attempted[key] = err
			if errors.Is(err, errProbeMissing) {
				localFailure = err
			}
			if err != nil && item.reportSource != nil {
				item.reportSource(source.name, number, mediaFailureCode(err))
			}
			return err
		}
		if err := source.try(ctx, attempt); err == nil {
			return nil
		}
		os.Remove(item.File)
		if localFailure != nil {
			break
		}
	}
	if len(attempted) > 0 {
		return fmt.Errorf("O GoAnime encontrou mídia, mas o download ou a validação do arquivo falhou. Fontes consultadas: %s.", strings.Join(names, ", "))
	}
	return fmt.Errorf("%w. Fontes consultadas: %s.", errNoResolvedMedia, strings.Join(names, ", "))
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
			if err == nil {
				item.listing("title")
				if tryPanel(ctx, sfx, panel, item, audio, download) == nil {
					return nil
				}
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
			item.listing("title")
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

func panelPlayers(players []startflix.Player, listAudio, audio startflix.Audio) []startflix.Player {
	var matches []startflix.Player
	for _, player := range players {
		playerAudio := player.Audio()
		if playerAudio == "" {
			playerAudio = listAudio
		}
		if playerAudio == audio {
			matches = append(matches, player)
		}
	}
	return matches
}

func tryPanel(ctx context.Context, client *startflix.Client, panel startflix.Panel, item request, audio startflix.Audio, download tryMedia) error {
	if tryPanelAudio(ctx, client, panel, item, audio, audio, download) == nil {
		return nil
	}
	if panel.Kind == startflix.KindSeries && ctx.Err() == nil {
		// An episode chooser can list explicitly labelled players in both versions.
		alternate := startflix.AudioDubbed
		if audio == alternate {
			alternate = startflix.AudioSubtitled
		}
		return tryPanelAudio(ctx, client, panel, item, alternate, audio, download)
	}
	return errUnavailable
}

func tryPanelAudio(ctx context.Context, client *startflix.Client, panel startflix.Panel, item request, listAudio, audio startflix.Audio, download tryMedia) error {
	listCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	page, err := episodePage(listCtx, client, panel, item, listAudio)
	if err != nil {
		cancel()
		return err
	}
	players, err := client.Players(listCtx, page)
	cancel()
	if err != nil {
		return err
	}
	if panel.Kind == startflix.KindMovie {
		listAudio = ""
	}
	for _, player := range panelPlayers(players, listAudio, audio) {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		item.listing("player")
		if player.IsDirectFile() || strings.Contains(strings.ToLower(player.URL), ".mp4") {
			if download(ctx, mediaLink{url: player.URL, referer: panel.Origin() + "/", height: pobreflix.QualityRank(player.Label)}) == nil {
				return nil
			}
		}
		resolveCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
		stream, err := client.ResolveStreamFor(resolveCtx, []startflix.Player{player}, audio)
		cancel()
		if err == nil && stream.Audio == audio &&
			download(ctx, mediaLink{url: stream.URL, referer: stream.Referer, hls: stream.HLS, height: stream.Height}) == nil {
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
	for _, name := range searchTitles(item.Titles) {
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
	for _, name := range searchTitles(item.Titles) {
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
			if normalizedTitle(result.Title) == normalizedTitle(name) {
				item.listing("title")
			}
			title, err := client.Title(searchCtx, result.URL)
			if err != nil || string(title.Kind) != item.Type || title.TMDBID != item.TMDB ||
				(title.Audio != "" && title.Audio != want) {
				continue
			}
			confirmed = true
			item.listing("title")
			inherited := title.Audio
			if inherited == "" {
				inherited = result.Audio
			}
			if item.Type == "series" {
				if tryPobreflixEpisode(ctx, searchCtx, client, title, item, want, inherited, download) {
					return nil
				}
			} else if tryPobreflixServers(ctx, client, title.Servers, result.URL, want, inherited, item, download) {
				return nil
			}
		}
	}
	if confirmed {
		if panel, err := catalogPanel(item); err == nil {
			return tryPanel(ctx, sfx, panel, item, audio, func(ctx context.Context, media mediaLink) error {
				media.sharedPanel = true
				return download(ctx, media)
			})
		}
	}
	return errUnavailable
}

func tryPobreflixServers(ctx context.Context, client *pobreflix.Client, servers []pobreflix.Server, referer string, want, inherited pobreflix.Audio, item request, download tryMedia) bool {
	for _, server := range servers {
		if ctx.Err() != nil {
			return false
		}
		if server.Audio != "" && server.Audio != want {
			continue
		}
		item.listing("player")
		height := pobreflix.QualityRank(server.Quality)
		if server.Direct() && (server.Audio == want || inherited == want) {
			for _, link := range []string{server.Download, server.URL} {
				if link != "" && download(ctx, mediaLink{url: link, referer: referer, height: height}) == nil {
					return true
				}
			}
		}
		if client.IsSolverFreePlayer(server.URL) {
			resolveCtx, stop := context.WithTimeout(ctx, 30*time.Second)
			stream, err := client.ResolveRedeflix(resolveCtx, server.URL, want)
			stop()
			if err == nil && stream.Audio == want &&
				download(ctx, mediaLink{url: stream.URL, referer: stream.Referer, height: height}) == nil {
				return true
			}
			switch {
			case errors.Is(err, pobreflix.ErrPlayerVerificationRequired):
				item.listing("verification_required")
			case errors.Is(err, pobreflix.ErrNotRedeflixPlayer):
				item.listing("unsupported")
			}
		} else if server.Gated() {
			item.listing("unsupported")
		}
	}
	return false
}

func tryPobreflixEpisode(ctx, searchCtx context.Context, client *pobreflix.Client, title pobreflix.Title, item request, want, inherited pobreflix.Audio, download tryMedia) bool {
	for _, season := range title.Seasons {
		if season.Number != item.Season || (season.Audio != "" && season.Audio != want) {
			continue
		}
		target := episodeNumber(item, season.Episodes, func(ep pobreflix.Episode) int { return ep.Number })
		for _, episode := range season.Episodes {
			if episode.Number != target || (episode.Audio != "" && episode.Audio != want) {
				continue
			}
			path := episode.URL
			if path == "" {
				path = client.EpisodeURL(title, item.Season, target)
			}
			page, err := client.Episode(searchCtx, path)
			if err != nil || (page.Series.TMDBID != 0 && page.Series.TMDBID != item.TMDB) ||
				(page.Season != 0 && page.Season != item.Season) || (page.Number != 0 && page.Number != target) {
				continue
			}
			listAudio := inherited
			if season.Audio != "" {
				listAudio = season.Audio
			}
			if episode.Audio != "" {
				listAudio = episode.Audio
			}
			if page.Series.Audio != "" {
				listAudio = page.Series.Audio
			}
			if tryPobreflixServers(ctx, client, page.Servers, path, want, listAudio, item, download) {
				return true
			}
		}
	}
	return false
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
	for _, name := range searchTitles(item.Titles) {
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
	item.listing("title")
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
	item.listing("player")
	stream, err := client.Stream(searchCtx, link, "best")
	if err != nil {
		return err
	}
	return download(ctx, mediaLink{url: plutotv.PlayURL(stream), referer: "https://pluto.tv/", hls: true})
}
