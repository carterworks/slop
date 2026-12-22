// Image-subtitle (PGS/VobSub) text acquisition: extract the bitmap stream
// with FFmpeg, run the Python OCR worker over it, and map the result back
// to subtitle cues. The worker never touches the database; Go owns all
// catalog writes.
package ingest

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"clipsmash/internal/ocr"
	"clipsmash/internal/store"
	"clipsmash/internal/subtitle"
)

// imageSubtitleCodecs are bitmap subtitle codecs FFmpeg can extract as a
// raw elementary stream the worker understands.
var imageSubtitleCodecs = map[string]bool{
	"hdmv_pgs_subtitle": true, // Blu-ray (also ".sup" sidecars)
	"dvd_subtitle":      true, // DVD VobSub (MKV/MP4/VOB)
}

// extractedFormat is the worker-side format name for a staged stream.
const (
	extractedSup     = "sup"
	extractedMpegSPU = "mpeg-spu"
)

// extractFormat maps a subtitle codec to the worker input format.
func extractFormat(codecName string) string {
	switch codecName {
	case "hdmv_pgs_subtitle":
		return extractedSup
	default:
		return extractedMpegSPU
	}
}

// stagingArgv builds the FFmpeg invocation that stages one image subtitle
// stream as a raw elementary stream the worker can parse. The muxer must
// match the format the worker expects: PGS → `-f sup` (PG + PTS + DTS +
// segments), VobSub → `-f mpeg` (MPEG-PS carrying the SPU).
func stagingArgv(mediaPath string, streamIndex int, format, staged string) []string {
	muxer := "mpeg" // MPEG-PS carrying the SPU
	if format == extractedSup {
		muxer = "sup"
	}
	return []string{
		"-v", "error", "-nostdin",
		"-i", mediaPath,
		"-map", fmt.Sprintf("0:%d", streamIndex),
		"-c:s", "copy",
		"-f", muxer,
		staged,
	}
}

// packetAnchors probes the media file for subtitle-stream packet
// positions and PTS values. The position (the byte offset ffprobe reports
// for the packet, i.e. the PES start code) lets the worker anchor each
// decoded VobSub SPU to the PTS of the packet it starts in — matched by
// position, not by ordinal — even when the packet list contains packets
// that produce no display event. PGS carries its own timestamps in the
// stream.
func (ing *Ingester) packetAnchors(ctx context.Context, file *store.File, streamIndex int) (map[int64]int64, error) {
	ctx, cancel := context.WithTimeout(ctx, ing.cfg.SubprocessTimeout())
	defer cancel()
	// #nosec G204 -- configured ffprobe binary; paths pass as argument arrays.
	// No -nostdin here: ffmpeg 9's ffprobe rejects that option.
	cmd := exec.CommandContext(ctx, ing.cfg.FFprobePath,
		"-v", "error",
		"-select_streams", fmt.Sprintf("%d", streamIndex),
		"-show_entries", "packet=pts_time,pos",
		"-of", "json", file.Path)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &limitedBuffer{buf: &stdout, remaining: 16 << 20}
	cmd.Stderr = &limitedBuffer{buf: &stderr, remaining: 4 << 10}
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("probe packet times: %s", truncate(strings.TrimSpace(stderr.String()), 400))
	}
	var res struct {
		Packets []struct {
			PtsTime string `json:"pts_time"`
			Pos     string `json:"pos"`
		} `json:"packets"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &res); err != nil {
		return nil, fmt.Errorf("parse packet times: %w", err)
	}
	out := make(map[int64]int64, len(res.Packets))
	for _, p := range res.Packets {
		if p.PtsTime == "" || p.PtsTime == "N/A" || p.Pos == "" || p.Pos == "N/A" {
			continue
		}
		secs, err := strconv.ParseFloat(p.PtsTime, 64)
		if err != nil || secs < 0 {
			continue
		}
		pos, err := strconv.ParseInt(p.Pos, 10, 64)
		if err != nil || pos < 0 {
			continue
		}
		out[pos] = int64(secs * 1000)
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("no packet positions with PTS found for stream %d", streamIndex)
	}
	return out, nil
}

// ocrSource turns one image subtitle source into cues via the Python
// worker: extract the bitmap stream with FFmpeg, write a job manifest, run
// the worker, and map the recognized segments to cues. The caller records
// failures on the source row.
func (ing *Ingester) ocrSource(ctx context.Context, file *store.File, src *store.SubtitleSource) ([]subtitle.Cue, error) {
	if ing.OCR == nil {
		return nil, fmt.Errorf("OCR is not available")
	}
	// Fail fast with the availability detail when the worker cannot run:
	// the source row then shows the repairable cause (missing interpreter,
	// missing engine binary) instead of a generic subprocess error.
	if ok, detail := ing.ocrAvailability(ctx); !ok {
		return nil, fmt.Errorf("OCR unavailable: %s", detail)
	}
	streamIndex := 0
	if src.StreamIndex != nil {
		streamIndex = *src.StreamIndex
	}
	format := extractFormat(src.Format)

	// Stage the extracted bitmap stream under data_dir/tmp.
	tmpRoot := filepath.Join(ing.cfg.DataDir, "tmp")
	if err := os.MkdirAll(tmpRoot, 0o755); err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp(tmpRoot, "ocr-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	staged := filepath.Join(dir, "stream.bin")

	extractCtx, cancelExtract := context.WithTimeout(ctx, ing.cfg.ExtractionTimeout())
	defer cancelExtract()
	// #nosec G204 -- configured ffmpeg; paths pass as argument arrays.
	cmd := exec.CommandContext(extractCtx, ing.cfg.FFmpegPath,
		stagingArgv(file.Path, streamIndex, format, staged)...)
	var stderr bytes.Buffer
	cmd.Stderr = &limitedBuffer{buf: &stderr, remaining: 16 << 10}
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("extract image stream %d: %s", streamIndex, truncate(msg, 800))
	}
	info, err := os.Stat(staged)
	if err != nil {
		return nil, fmt.Errorf("staged stream missing: %w", err)
	}
	if info.Size() == 0 {
		return nil, fmt.Errorf("extracted image stream is empty (stream %d)", streamIndex)
	}

	// Packet positions+PTS anchor VobSub events to the media timeline. A
	// failed probe must not silently publish mis-timed cues: without the
	// packet PTS the worker cannot place events at all, so treat it as a
	// retryable source failure and keep the previous index.
	var packetAnchors map[int64]int64
	if format != extractedSup {
		anchors, err := ing.packetAnchors(ctx, file, streamIndex)
		if err != nil {
			return nil, fmt.Errorf("probe packet times for stream %d: %w", streamIndex, err)
		}
		packetAnchors = anchors
	}

	resultPath := filepath.Join(dir, "result.json")
	mf := ocr.Manifest{
		Version: ocr.ContractVersion,
		Media: ocr.Media{
			Path:       file.Path,
			DurationMS: file.DurationMS,
		},
		Source: ocr.Source{
			Identity:    src.Identity,
			Kind:        src.Kind,
			Format:      src.Format,
			StreamIndex: streamIndex,
			Language:    src.Language,
			Title:       src.Title,
		},
		Extracted: ocr.Extracted{
			Path:   staged,
			Format: format,
		},
		Engine: ocr.Engine{
			Name: ing.cfg.OCRConfig.OCREngine,
		},
		Output: ocr.Output{
			ResultPath:    resultPath,
			PacketAnchors: packetAnchors,
		},
	}
	runCtx, cancelRun := context.WithTimeout(ctx, ing.cfg.OCRTimeout())
	defer cancelRun()
	result, err := ing.OCR.Run(runCtx, mf)
	if err != nil {
		return nil, err
	}
	if len(result.Segments) == 0 {
		return nil, fmt.Errorf("OCR produced no text segments for %s", src.Identity)
	}
	cues := make([]subtitle.Cue, 0, len(result.Segments))
	for _, s := range result.Segments {
		text := strings.TrimSpace(s.Text)
		if text == "" {
			continue
		}
		cues = append(cues, subtitle.Cue{
			StartMS: s.StartMS,
			EndMS:   s.EndMS,
			Text:    text,
		})
	}
	return cues, nil
}

// ocrAvailability reports whether the configured worker can run. The probe
// is cached briefly by the runner (see availabilityTTL); a nil runner means
// OCR is disabled.
func (ing *Ingester) ocrAvailability(ctx context.Context) (bool, string) {
	if ing.OCR == nil {
		return false, "ocr is not configured"
	}
	avail := ing.OCR.Check(ctx, false)
	return avail.OK, avail.Detail
}

// ocrReadyNow is the ingest-side half of the processing identity: it must
// agree with the scanner's probe (same runner, same short-TTL cache) so
// stored index identities and scanner input hashes flip together when the
// worker's availability changes.
func (ing *Ingester) ocrReadyNow(ctx context.Context) bool {
	return ing.OCR != nil && ing.OCR.Check(ctx, false).OK
}
