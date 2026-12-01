package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/alvarorichard/Goanime/v2/internal/downloader/hls"
)

const mediaUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"

var (
	errPlaylist           = errors.New("a fonte entregou uma playlist HLS")
	errIncompleteTransfer = errors.New("arquivo incompleto")
	errConversion         = errors.New("falha na conversão para MP4")
	errProbe              = errors.New("MP4 ilegível ou corrompido")
	errProbeTimeout       = errors.New("a verificação excedeu o tempo limite")
	errProbeMissing       = errors.New("ffprobe indisponível")
	errProtected          = errors.New("mídia protegida")
	errNoVideo            = errors.New("faixa de vídeo ausente")
	errNoAudio            = errors.New("faixa de áudio ausente")
	errPlayerResponse     = errors.New("o player devolveu uma página em vez do vídeo")
)

func mediaFailureCode(err error) string {
	switch {
	case errors.Is(err, errIncompleteTransfer):
		return "incomplete_transfer"
	case errors.Is(err, errConversion):
		return "conversion"
	case errors.Is(err, errProbe):
		return "invalid_mp4"
	case errors.Is(err, errProbeTimeout):
		return "probe_timeout"
	case errors.Is(err, errProbeMissing):
		return "probe_missing"
	case errors.Is(err, errProtected):
		return "protected"
	case errors.Is(err, errNoVideo):
		return "no_video"
	case errors.Is(err, errNoAudio):
		return "no_audio"
	case errors.Is(err, errPlayerResponse):
		return "player_response"
	default:
		return "download_failed"
	}
}

func downloadMedia(ctx context.Context, client *http.Client, media mediaLink, item request) error {
	os.Remove(item.File)
	link, err := url.Parse(media.url)
	if err != nil || link.Host == "" {
		return errUnavailable
	}
	if media.hls || strings.HasSuffix(strings.ToLower(link.Path), ".m3u8") {
		err = downloadHLS(ctx, client, media, item)
	} else {
		err = transfer(ctx, client, media.url, media.referer, item)
		if errors.Is(err, errPlaylist) {
			err = downloadHLS(ctx, client, media, item)
		}
	}
	if err == nil {
		item.progress("validating", -1)
		err = validateMedia(ctx, item.File)
	}
	if err != nil {
		os.Remove(item.File)
	}
	return err
}

func downloadHLS(ctx context.Context, client *http.Client, media mediaLink, item request) error {
	maxBytes := item.MaxBytes
	if item.WorkBytes > 0 {
		// Conversion temporarily keeps both the source and the resulting MP4.
		maxBytes = min(maxBytes, item.WorkBytes/2)
	}
	if maxBytes < 1 {
		return errUnavailable
	}
	temp := strings.TrimSuffix(item.File, ".part") + ".hls.part"
	defer os.Remove(temp)
	headers := map[string]string{"User-Agent": mediaUserAgent}
	if media.referer != "" {
		headers["Referer"] = media.referer
		if ref, err := url.Parse(media.referer); err == nil && ref.Host != "" {
			headers["Origin"] = ref.Scheme + "://" + ref.Host
		}
	}
	hlsClient := *client
	hlsClient.Timeout = 2 * time.Minute
	downloadCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	downloader := hls.NewCompleteDownloader(&hlsClient, maxBytes)
	lastPercent := -1
	if err := downloader.DownloadWithProgress(downloadCtx, media.url, temp, headers, func(_ int64, segments, total int) {
		if total > 0 {
			percent := min(99, 100*segments/total)
			if percent != lastPercent {
				lastPercent = percent
				item.progress("download", percent)
			}
		}
	}); err != nil {
		return err
	}
	item.progress("converting", -1)
	cmd := exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-y",
		"-protocol_whitelist", "file", "-format_whitelist", "mpegts,mov",
		"-i", temp, "-map", "0:v:0", "-map", "0:a", "-c", "copy", "-f", "mp4",
		"-fs", strconv.FormatInt(maxBytes, 10), item.File)
	cmd.Stdout, cmd.Stderr = io.Discard, io.Discard
	if err := cmd.Run(); err != nil {
		return errConversion
	}
	stat, err := os.Stat(item.File)
	if err != nil {
		return err
	}
	if stat.Size() >= maxBytes {
		return errConversion
	}
	return nil
}

func validateMedia(ctx context.Context, file string) error {
	ctx, cancel := context.WithTimeout(ctx, 7*time.Minute)
	defer cancel()
	var stderr strings.Builder
	cmd := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "mov",
		"-count_packets", "-show_entries",
		"stream=codec_type,codec_tag_string,nb_read_packets:stream_disposition=attached_pic:format=duration,format_name",
		"-of", "json", file)
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if errors.Is(err, exec.ErrNotFound) {
		return errProbeMissing
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return errProbeTimeout
	}
	if err != nil || stderr.Len() > 0 {
		return errProbe
	}
	var result struct {
		Format struct {
			Duration string `json:"duration"`
		}
		Streams []struct {
			Type        string `json:"codec_type"`
			Tag         string `json:"codec_tag_string"`
			Packets     string `json:"nb_read_packets"`
			Disposition struct {
				AttachedPic int `json:"attached_pic"`
			}
		}
	}
	if err := json.Unmarshal(out, &result); err != nil {
		return errProbe
	}
	duration, _ := strconv.ParseFloat(result.Format.Duration, 64)
	if !(duration > 0) {
		return errProbe
	}
	var video, audio bool
	for _, stream := range result.Streams {
		switch stream.Tag {
		case "encv", "enca", "drmi", "drms":
			return errProtected
		}
		packets, _ := strconv.Atoi(stream.Packets)
		video = video || (packets > 0 && stream.Type == "video" && stream.Disposition.AttachedPic == 0)
		audio = audio || (packets > 0 && stream.Type == "audio")
	}
	if !video {
		return errNoVideo
	}
	if !audio {
		return errNoAudio
	}
	return nil
}
