package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/startflix"
	"github.com/alvarorichard/Goanime/v2/internal/util"
)

type request struct {
	Titles         []string
	Type           string
	TMDB           int
	IMDb           string
	Season         int
	Episode        int
	CatalogEpisode int
	Version        string
	File           string
	MaxBytes       int64
	WorkBytes      int64
	Year           string
	Source         string
	Quality        int
	report         func(string, int)
	reportSource   func(string, int, string)
	reportListing  func(string)
}

func (item request) progress(phase string, percent int) {
	if item.report != nil {
		item.report(phase, percent)
	}
}

var imdbID = regexp.MustCompile("^tt[0-9]+$")
var blocked = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("64:ff9b::/96"),
	netip.MustParsePrefix("64:ff9b:1::/48"), netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("2001::/32"),
}

func publicIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return false
	}
	for _, prefix := range blocked {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

type publicTransport struct{ transport *http.Transport }

var localTransport = &http.Transport{ResponseHeaderTimeout: 30 * time.Second}

func (t publicTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.URL.User == nil && util.IsLocalProxyURL(req.URL.String()) {
		return localTransport.RoundTrip(req)
	}
	if req.URL.Scheme != "https" || req.URL.User != nil || (req.URL.Port() != "" && req.URL.Port() != "443") {
		return nil, errors.New("origem HTTPS pública necessária")
	}
	return t.transport.RoundTrip(req)
}

func publicClient() *http.Client {
	transport := &http.Transport{
		DisableCompression:    true,
		ResponseHeaderTimeout: 30 * time.Second,
		TLSHandshakeTimeout:   12 * time.Second,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
			if err != nil {
				return nil, err
			}
			for _, ip := range ips {
				if !publicIP(ip) {
					return nil, errors.New("endereço de rede privado")
				}
			}
			dialer := net.Dialer{Timeout: 12 * time.Second}
			for _, ip := range ips {
				conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				if dialErr == nil {
					return conn, nil
				}
				err = dialErr
			}
			if err == nil {
				err = errors.New("origem indisponível")
			}
			return nil, err
		},
	}
	return &http.Client{
		Transport: publicTransport{transport},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 4 || util.IsLocalProxyURL(req.URL.String()) {
				return errors.New("redirecionamentos em excesso")
			}
			return nil
		},
	}
}

func findPanel(ctx context.Context, client *startflix.Client, item request) (startflix.Panel, error) {
	seen := map[string]bool{}
	for _, title := range searchTitles(item.Titles) {
		results, err := client.Search(ctx, title)
		if err != nil {
			continue
		}
		for _, candidate := range results {
			if string(candidate.Kind) != item.Type || seen[candidate.URL] {
				continue
			}
			if len(seen) >= 20 {
				break
			}
			seen[candidate.URL] = true
			panel, err := client.Panel(ctx, candidate.URL)
			if err != nil || string(panel.Kind) != item.Type {
				continue
			}
			if panel.TMDBID == item.TMDB || (item.Type == "movie" && imdbID.MatchString(item.IMDb) && panel.IMDBID == item.IMDb) {
				return panel, nil
			}
		}
	}
	return startflix.Panel{}, errors.New("Título não confirmado na fonte do GoAnime pelo identificador do catálogo.")
}

func episodePage(ctx context.Context, client *startflix.Client, panel startflix.Panel, item request, audio startflix.Audio) (string, error) {
	if panel.Kind == startflix.KindMovie {
		return panel.URL, nil
	}
	seasons, err := client.Seasons(ctx, panel)
	if err == nil {
		for _, season := range seasons {
			if season.Number != item.Season {
				continue
			}
			episodes := season.Episodes(audio)
			target := episodeNumber(item, episodes, func(ep startflix.Episode) int { return ep.Number })
			for _, ep := range episodes {
				if ep.Number == target {
					return panel.EpisodeURL(ep.ID), nil
				}
			}
		}
	}
	return "", errors.New("Temporada, episódio ou áudio indisponível na fonte do GoAnime.")
}

type transferProgress struct {
	item    request
	total   int64
	written int64
	percent int
}

func (p *transferProgress) Write(data []byte) (int, error) {
	p.written += int64(len(data))
	percent := min(99, int(100*p.written/p.total))
	if percent != p.percent {
		p.percent = percent
		p.item.progress("download", percent)
	}
	return len(data), nil
}

func transfer(ctx context.Context, client *http.Client, link, referer string, item request) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Referer", referer)
	req.Header.Set("User-Agent", mediaUserAgent)
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	contentType, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	body := bufio.NewReader(res.Body)
	if res.StatusCode == http.StatusOK && (contentType == "application/vnd.apple.mpegurl" ||
		contentType == "application/x-mpegurl" || contentType == "audio/mpegurl" ||
		contentType == "audio/x-mpegurl") {
		return errPlaylist
	}
	if res.StatusCode == http.StatusOK {
		prefix, _ := body.Peek(16)
		if bytes.HasPrefix(bytes.TrimSpace(prefix), []byte("#EXTM3U")) {
			return errPlaylist
		}
		if bytes.HasPrefix(bytes.TrimSpace(prefix), []byte("<")) ||
			(contentType == "application/octet-stream" && bytes.HasPrefix(bytes.TrimSpace(prefix), []byte("{"))) {
			return errPlayerResponse
		}
	}
	length := res.ContentLength
	if res.StatusCode != http.StatusOK || length <= 0 || length > item.MaxBytes ||
		(contentType != "video/mp4" && contentType != "application/octet-stream") {
		return errors.New("o provedor não forneceu um MP4 com tamanho verificável")
	}
	out, err := os.OpenFile(item.File, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	item.progress("download", 0)
	progress := &transferProgress{item: item, total: length}
	written, copyErr := io.Copy(io.MultiWriter(out, progress), io.LimitReader(body, length+1))
	if err := out.Close(); err != nil {
		return err
	}
	if copyErr != nil || written != length {
		return errIncompleteTransfer
	}
	item.progress("download", 100)
	return nil
}

func validTarget(item request) bool {
	return len(item.Titles) > 0 && len(item.Titles) <= 2 && item.TMDB > 0 &&
		(item.Type == "movie" || (item.Type == "series" && item.Season > 0 && item.Episode > 0)) &&
		(item.Version == "dubbing" || item.Version == "subtitled")
}

func run(ctx context.Context, item request) error {
	if !validTarget(item) || item.MaxBytes < 1 ||
		!strings.HasSuffix(item.File, ".mp4.part") {
		return errors.New("pedido de download inválido")
	}
	client := publicClient()
	defer client.CloseIdleConnections()
	verificationRequired, unsupported := false, false
	item.reportListing = func(status string) {
		verificationRequired = verificationRequired || status == "verification_required"
		unsupported = unsupported || status == "unsupported"
	}
	sources := newSources(client, item)
	if item.Source != "" || item.Quality != 0 {
		sources = preferredSources(ctx, item, sources)
	}
	err := trySources(ctx, item, sources, func(ctx context.Context, media mediaLink) error {
		return downloadMedia(ctx, client, media, item)
	})
	if errors.Is(err, errNoResolvedMedia) {
		if verificationRequired {
			return fmt.Errorf("%w O player do PobreFlix exige verificação antes de liberar o vídeo.", err)
		}
		if unsupported {
			return fmt.Errorf("%w O PobreFlix listou um player que a VPS não conseguiu interpretar.", err)
		}
	}
	return err
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--health" {
		fmt.Println("flixhome-goanime")
		return
	}
	if len(os.Args) == 2 && (os.Args[1] == "--catalog" || os.Args[1] == "--inspect") {
		if err := lookup(os.Args[1], os.Stdin, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "Não foi possível consultar as fontes do GoAnime.")
			os.Exit(1)
		}
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
	defer cancel()
	var item request
	decoder := json.NewDecoder(io.LimitReader(os.Stdin, 16384))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&item); err != nil {
		fmt.Fprintln(os.Stderr, "Pedido de download inválido.")
		os.Exit(1)
	}
	item.report = func(phase string, percent int) {
		fmt.Printf("FLIXHOME_PROGRESS %s %d\n", phase, percent)
	}
	item.reportSource = func(source string, attempt int, failure string) {
		fmt.Printf("FLIXHOME_SOURCE %s %d %s\n", source, attempt, failure)
	}
	if err := run(ctx, item); err != nil {
		fmt.Fprintln(os.Stderr, err.Error())
		os.Exit(1)
	}
}
