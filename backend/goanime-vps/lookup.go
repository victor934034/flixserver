package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"slices"
	"time"

	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/plutotv"
	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/pobreflix"
	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/startflix"
	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/topcine"
	"github.com/alvarorichard/Goanime/v2/internal/util"
)

func searchTitles(titles []string) []string {
	result := slices.Clone(titles)
	for _, title := range titles {
		if plain := normalizedTitle(title); plain != "" && !slices.Contains(result, plain) {
			result = append(result, plain)
		}
	}
	return result
}

type catalogTitle struct {
	Title, Year, Version string
}

type catalogSource struct {
	Source   string
	Complete bool
	Titles   []catalogTitle
}

func searchCatalog(ctx context.Context, hc *http.Client, query, kind string) []catalogSource {
	sfx := startflix.NewClientWithHTTP(hc)
	tc := topcine.NewClientWithHTTP(hc)
	pb := pobreflix.NewClientWithHTTP(hc)
	pl := plutotv.NewClientWithHTTP(hc)
	sources := []struct {
		name string
		find func(context.Context, string) ([]catalogTitle, error)
	}{
		{"StartFlix", func(ctx context.Context, query string) ([]catalogTitle, error) {
			rows, err := sfx.Search(ctx, query)
			var titles []catalogTitle
			for _, row := range rows {
				if string(row.Kind) == kind {
					titles = append(titles, catalogTitle{Title: row.Title, Year: row.Year})
				}
			}
			return titles, err
		}},
		{"TopCine", func(ctx context.Context, query string) ([]catalogTitle, error) {
			rows, err := tc.Search(ctx, query)
			var titles []catalogTitle
			for _, row := range rows {
				if string(row.Kind) == kind {
					titles = append(titles, catalogTitle{Title: row.Title, Year: row.Year})
				}
			}
			return titles, err
		}},
		{"PobreFlix", func(ctx context.Context, query string) ([]catalogTitle, error) {
			rows, err := pb.Search(ctx, query)
			var titles []catalogTitle
			for _, row := range rows {
				if string(row.Kind) != kind {
					continue
				}
				version := ""
				switch row.Audio {
				case pobreflix.AudioDubbed:
					version = "dubbing"
				case pobreflix.AudioSubtitled:
					version = "subtitled"
				}
				titles = append(titles, catalogTitle{Title: row.Title, Version: version})
			}
			return titles, err
		}},
		{"Pluto TV", func(ctx context.Context, query string) ([]catalogTitle, error) {
			rows, err := pl.Search(ctx, query)
			var titles []catalogTitle
			for _, row := range rows {
				if string(row.Kind) == kind && row.Language == "PT" {
					titles = append(titles, catalogTitle{Title: row.Name, Year: row.Year(), Version: "dubbing"})
				}
			}
			return titles, err
		}},
	}
	return parallelResults(len(sources), func(index int) catalogSource {
		source := sources[index]
		result := catalogSource{Source: source.name, Titles: []catalogTitle{}}
		for _, name := range searchTitles([]string{query}) {
			rows, err := source.find(ctx, name)
			result.Complete = result.Complete || err == nil
			for _, row := range rows {
				if len(result.Titles) >= 80 {
					break
				}
				if !slices.Contains(result.Titles, row) {
					result.Titles = append(result.Titles, row)
				}
			}
		}
		return result
	})
}

func parallelResults[T any](count int, lookup func(int) T) []T {
	type result struct {
		index int
		value T
	}
	done := make(chan result, count)
	for index := range count {
		go func() { done <- result{index, lookup(index)} }()
	}
	results := make([]T, count)
	for range count {
		row := <-done
		results[row.index] = row.value
	}
	return results
}

type inspection struct {
	Source, Status string
	Qualities      []int
	SharedPanel    bool
	media          []mediaLink
}

func inspectSources(ctx context.Context, hc *http.Client, item request, checkResponse bool) []inspection {
	sourceNames := newSources(hc, item)
	return parallelResults(len(sourceNames), func(index int) inspection {
		result := inspection{Source: sourceNames[index].name, Status: "not_confirmed", Qualities: []int{}}
		priority := map[string]int{
			"not_confirmed": 0, "title": 1, "player": 2, "unsupported": 3,
			"verification_required": 4, "media_error": 5, "resolved": 6,
		}
		item := item
		item.reportListing = func(status string) {
			if priority[status] > priority[result.Status] {
				result.Status = status
			}
		}
		source := newSources(hc, item)[index]
		seen := make(map[mediaLink]bool)
		_ = source.try(ctx, func(ctx context.Context, media mediaLink) error {
			link, err := url.Parse(media.url)
			if err != nil || link.Host == "" || link.User != nil ||
				(link.Scheme != "https" && !util.IsLocalProxyURL(media.url)) {
				return errUnavailable
			}
			key := media
			key.height = 0
			if checkResponse {
				ok, checked := seen[key]
				if !checked {
					if len(seen) >= 12 {
						return errUnavailable
					}
					ok = mediaResponse(ctx, hc, media)
					seen[key] = ok
				}
				if !ok {
					item.listing("media_error")
					return errUnavailable
				}
			}
			item.listing("resolved")
			if media.height > 0 && !slices.Contains(result.Qualities, media.height) {
				result.Qualities = append(result.Qualities, media.height)
			}
			if !slices.Contains(result.media, media) {
				result.media = append(result.media, media)
			}
			return errUnavailable
		})
		if ctx.Err() != nil && result.Status == "not_confirmed" {
			result.Status = "incomplete"
		}
		slices.Sort(result.Qualities)
		slices.Reverse(result.Qualities)
		result.SharedPanel = len(result.media) > 0
		for _, media := range result.media {
			result.SharedPanel = result.SharedPanel && media.sharedPanel
		}
		return result
	})
}

func mediaResponse(ctx context.Context, client *http.Client, media mediaLink) bool {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, media.url, nil)
	if err != nil {
		return false
	}
	req.Header.Set("Range", "bytes=0-511")
	req.Header.Set("User-Agent", mediaUserAgent)
	if media.referer != "" {
		req.Header.Set("Referer", media.referer)
	}
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusPartialContent {
		return false
	}
	prefix, err := io.ReadAll(io.LimitReader(res.Body, 512))
	if err != nil || len(prefix) < 8 {
		return false
	}
	if bytes.HasPrefix(bytes.TrimSpace(prefix), []byte("#EXTM3U")) {
		return true
	}
	switch string(prefix[4:8]) {
	case "ftyp", "moov", "mdat", "free", "wide", "styp":
		return !media.hls
	}
	return false
}

func preferredSources(ctx context.Context, item request, sources []videoSource) []videoSource {
	if item.Source != "" {
		slices.SortStableFunc(sources, func(a, b videoSource) int {
			switch {
			case a.name == item.Source && b.name != item.Source:
				return -1
			case b.name == item.Source && a.name != item.Source:
				return 1
			default:
				return 0
			}
		})
	}
	if item.Quality == 0 {
		return sources
	}
	searchCtx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	client := publicClient()
	defer client.CloseIdleConnections()
	type candidate struct {
		name string
		link mediaLink
	}
	var candidates []candidate
	for _, source := range inspectSources(searchCtx, client, item, false) {
		for _, media := range source.media {
			candidates = append(candidates, candidate{source.Source, media})
		}
	}
	score := func(row candidate) int {
		rank := row.link.height
		if item.Quality > 0 && row.link.height == item.Quality {
			rank += 100_000
		}
		if row.name == item.Source {
			rank += 200_000
		}
		return rank
	}
	slices.SortStableFunc(candidates, func(a, b candidate) int { return score(b) - score(a) })
	ranked := make([]videoSource, 0, len(candidates)+len(sources))
	for _, row := range candidates {
		ranked = append(ranked, videoSource{row.name, func(ctx context.Context, download tryMedia) error {
			return download(ctx, row.link)
		}})
	}
	return append(ranked, sources...)
}

func lookup(mode string, in io.Reader, out io.Writer) error {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	decoder := json.NewDecoder(io.LimitReader(in, 16384))
	decoder.DisallowUnknownFields()
	client := publicClient()
	defer client.CloseIdleConnections()
	encoder := json.NewEncoder(out)
	if mode == "--catalog" {
		var query struct{ Query, Type string }
		if err := decoder.Decode(&query); err != nil || len(query.Query) > 640 ||
			(query.Type != "movie" && query.Type != "series") {
			return errors.New("consulta inválida")
		}
		return encoder.Encode(searchCatalog(ctx, client, query.Query, query.Type))
	}
	var item request
	if err := decoder.Decode(&item); err != nil || !validTarget(item) {
		return errors.New("consulta inválida")
	}
	return encoder.Encode(inspectSources(ctx, client, item, true))
}
