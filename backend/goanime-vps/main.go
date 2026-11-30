package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/alvarorichard/Goanime/v2/internal/scraper/providers/startflix"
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

func (t publicTransport) RoundTrip(req *http.Request) (*http.Response, error) {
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
			if len(via) >= 4 {
				return errors.New("redirecionamentos em excesso")
			}
			return nil
		},
	}
}

func findPanel(ctx context.Context, client *startflix.Client, item request) (startflix.Panel, error) {
	seen := map[string]bool{}
	for _, title := range item.Titles {
		results, err := client.Search(ctx, title)
		if err != nil {
			continue
		}
		for _, candidate := range results {
			if string(candidate.Kind) != item.Type || seen[candidate.URL] {
				continue
			}
			seen[candidate.URL] = true
			if len(seen) > 20 {
				break
			}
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
			target := item.Episode
			if len(episodes) > 0 && episodes[0].Number > 1 && item.CatalogEpisode != item.Episode {
				target = item.CatalogEpisode
			}
			for _, ep := range episodes {
				if ep.Number == target {
					return panel.EpisodeURL(ep.ID), nil
				}
			}
		}
	}
	return "", errors.New("Temporada, episódio ou áudio indisponível na fonte do GoAnime.")
}

func transfer(ctx context.Context, client *http.Client, link, referer, file string, max int64) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Referer", referer)
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	contentType, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	length := res.ContentLength
	if res.StatusCode != http.StatusOK || length <= 0 || length > max ||
		(contentType != "video/mp4" && contentType != "application/octet-stream") {
		return errors.New("o provedor não forneceu um MP4 com tamanho verificável")
	}
	out, err := os.OpenFile(file, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	written, copyErr := io.Copy(out, io.LimitReader(res.Body, length+1))
	if err := out.Close(); err != nil {
		return err
	}
	if copyErr != nil || written != length {
		return errors.New("arquivo incompleto")
	}
	return nil
}

func run(ctx context.Context, item request) error {
	if len(item.Titles) == 0 || len(item.Titles) > 2 || item.TMDB < 1 ||
		(item.Type != "movie" && item.Type != "series") ||
		(item.Version != "dubbing" && item.Version != "subtitled") || item.MaxBytes < 1 ||
		!strings.HasSuffix(item.File, ".mp4.part") {
		return errors.New("pedido de download inválido")
	}
	httpClient := publicClient()
	defer httpClient.CloseIdleConnections()
	client := startflix.NewClientWithHTTP(httpClient)
	panel, err := findPanel(ctx, client, item)
	if err != nil {
		return err
	}
	audio := startflix.AudioDubbed
	if item.Version == "subtitled" {
		audio = startflix.AudioSubtitled
	}
	page, err := episodePage(ctx, client, panel, item, audio)
	if err != nil {
		return err
	}
	players, err := client.Players(ctx, page)
	if err != nil {
		return errors.New("A fonte do GoAnime não disponibilizou o vídeo.")
	}
	for _, player := range players {
		link, parseErr := url.Parse(player.URL)
		if parseErr != nil || link.Scheme != "https" || !strings.HasSuffix(strings.ToLower(link.Path), ".mp4") {
			continue
		}
		listAudio := player.Audio()
		if listAudio == "" && panel.Kind == startflix.KindSeries {
			listAudio = audio
		}
		if listAudio != audio {
			continue
		}
		if err := transfer(ctx, httpClient, link.String(), panel.Origin()+"/", item.File, item.MaxBytes); err == nil {
			return nil
		}
	}
	return errors.New("Nenhum MP4 direto e completo foi entregue pela fonte no áudio escolhido.")
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--health" {
		fmt.Println("flixhome-goanime")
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
	if err := run(ctx, item); err != nil {
		fmt.Fprintln(os.Stderr, err.Error())
		os.Exit(1)
	}
}
