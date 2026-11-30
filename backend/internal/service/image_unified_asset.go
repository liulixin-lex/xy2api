package service

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strings"

	"golang.org/x/image/vp8"
	"golang.org/x/image/vp8l"
)

// Decode only standard alphabet forms. The decoded byte budget applies equally
// to raw Base64, padded Base64, and CR/LF-folded payloads.
func decodeImageBase64(payload string, limit int64) ([]byte, error) {
	payload = strings.TrimSpace(payload)
	// Ignore CR/LF just as encoding/base64 does, but measure before allocating.
	n := len(payload) - strings.Count(payload, "\r") - strings.Count(payload, "\n")
	if n == 0 {
		return nil, errors.New("empty base64 image")
	}
	encoding := base64.RawStdEncoding
	if strings.HasSuffix(payload, "=") {
		if n%4 != 0 {
			return nil, errors.New("invalid base64 padding")
		}
		encoding = base64.StdEncoding
		n--
		if strings.HasSuffix(strings.TrimRight(payload[:len(payload)-1], "\r\n"), "=") {
			n--
		}
	}
	if int64(base64.RawStdEncoding.DecodedLen(n)) > limit {
		return nil, fmt.Errorf("decoded image exceeds %d bytes", limit)
	}
	if strings.ContainsAny(payload, "\r\n") {
		payload = strings.NewReplacer("\r", "", "\n", "").Replace(payload)
	}
	return encoding.DecodeString(payload)
}

func imageAssetBytes(data []byte) ([]byte, string, error) {
	ct := http.DetectContentType(data)
	var err error
	switch ct {
	case "image/png":
		_, err = png.DecodeConfig(bytes.NewReader(data))
		if err == nil && !completePNGChunks(data) {
			err = io.ErrUnexpectedEOF
		}
	case "image/jpeg":
		_, err = jpeg.DecodeConfig(bytes.NewReader(data))
		if err == nil && !bytes.Contains(data, []byte{0xff, 0xd9}) {
			err = io.ErrUnexpectedEOF
		}
	case "image/gif":
		err = validateGIFAsset(data)
	case "image/webp":
		err = validateWebPAsset(data)
	default:
		return nil, "", errors.New("unsupported image content")
	}
	if err != nil {
		return nil, "", fmt.Errorf("invalid %s asset: %w", ct, err)
	}
	return data, ct, nil
}

// Walk bounded PNG chunks without allocating a pixel buffer from external
// dimensions. Ancillary chunks, interlacing, and APNG remain intact.
func completePNGChunks(data []byte) bool {
	var pixels bool
	for chunks := data[8:]; len(chunks) >= 12; {
		n := uint64(binary.BigEndian.Uint32(chunks))
		if n > uint64(len(chunks)-12) {
			return false
		}
		kind := string(chunks[4:8])
		end := 8 + int(n)
		if crc32.ChecksumIEEE(chunks[4:end]) != binary.BigEndian.Uint32(chunks[end:]) {
			return false
		}
		switch kind {
		case "IDAT":
			pixels = pixels || n > 0
		case "IEND":
			return pixels && n == 0
		}
		chunks = chunks[end+4:]
	}
	return false
}

// Bound pixel buffers before entering a codec. Small animation frames also
// incur per-frame decoder and palette costs independent of their pixel count.
const (
	maxAssetFramePixels = 16 << 20
	maxAssetTotalPixels = 64 << 20
	maxAssetFrames      = 512
)

type assetFrameBudget struct {
	frames int
	pixels int64
}

func (b *assetFrameBudget) add(w, h int) error {
	pixels := int64(w) * int64(h)
	if w == 0 || h == 0 || pixels > maxAssetFramePixels || b.pixels+pixels > maxAssetTotalPixels || b.frames >= maxAssetFrames {
		return errors.New("invalid frame dimensions or image decode budget exceeded")
	}
	b.frames++
	b.pixels += pixels
	return nil
}

func validateGIFAsset(data []byte) error {
	r := bytes.NewReader(data)
	_, err := gif.DecodeConfig(r)
	if err != nil {
		return err
	}
	// DecodeAll allocates from each frame descriptor, including frames after
	// the first. Walk the same blocks and charge all frames before decoding.
	var budget assetFrameBudget
	blocks := data[len(data)-r.Len():]
	for len(blocks) > 0 {
		switch blocks[0] {
		case 0x3b: // trailer
			if len(blocks) != 1 || budget.frames == 0 {
				return errors.New("invalid GIF trailer or missing frame")
			}
			_, err := gif.DecodeAll(bytes.NewReader(data))
			return err
		case 0x2c: // image descriptor, optional local palette and LZW code size
			if len(blocks) < 11 {
				return io.ErrUnexpectedEOF
			}
			w := binary.LittleEndian.Uint16(blocks[5:])
			h := binary.LittleEndian.Uint16(blocks[7:])
			if err := budget.add(int(w), int(h)); err != nil {
				return err
			}
			n := 11
			if fields := blocks[9]; fields&0x80 != 0 {
				n += 3 << (1 + (fields & 7))
			}
			if len(blocks) < n {
				return io.ErrUnexpectedEOF
			}
			blocks = blocks[n:]
		case 0x21: // extension introducer and label
			if len(blocks) < 3 {
				return io.ErrUnexpectedEOF
			}
			// Validate the fixed portion before walking size-prefixed blocks
			// so our traversal agrees with the standard decoder.
			switch blocks[1] {
			case 0xf9: // graphics control
				if blocks[2] != 4 || len(blocks) < 8 || blocks[7] != 0 {
					return errors.New("invalid GIF graphics control")
				}
			case 0x01: // plain text
				if blocks[2] != 12 {
					return errors.New("invalid GIF text header")
				}
			case 0xff: // application identifier
				if blocks[2] == 0 {
					return errors.New("empty GIF application identifier")
				}
			case 0xfe: // comment
			default:
				return errors.New("unknown GIF extension")
			}
			blocks = blocks[2:]
		default:
			return errors.New("invalid GIF block")
		}
		for {
			if len(blocks) == 0 || len(blocks) <= int(blocks[0]) {
				return io.ErrUnexpectedEOF
			}
			n := int(blocks[0])
			blocks = blocks[n+1:]
			if n == 0 {
				break
			}
		}
	}
	return io.ErrUnexpectedEOF
}

// Consume the entire RIFF chunk including its mandatory even-byte padding.
// Sizes are untrusted uint32s, including inside ANMF payloads.
func nextWebPChunk(chunks *[]byte) (string, []byte, error) {
	b := *chunks
	if len(b) < 8 {
		return "", nil, io.ErrUnexpectedEOF
	}
	n := uint64(binary.LittleEndian.Uint32(b[4:8]))
	end := 8 + n + n%2
	if end > uint64(len(b)) {
		return "", nil, io.ErrUnexpectedEOF
	}
	if n%2 != 0 && b[end-1] != 0 {
		return "", nil, errors.New("invalid WebP chunk padding")
	}
	*chunks = b[end:]
	return string(b[:4]), b[8 : 8+n], nil
}

func webPUint24(b []byte) int {
	return int(b[0]) | int(b[1])<<8 | int(b[2])<<16
}

func validateWebPAsset(data []byte) error {
	if len(data) < 20 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" || uint64(binary.LittleEndian.Uint32(data[4:]))+8 != uint64(len(data)) {
		return errors.New("invalid WebP RIFF size or header")
	}
	var budget assetFrameBudget
	chunks := data[12:]
	if string(chunks[:4]) != "VP8X" {
		return validateWebPStill(chunks, 0, 0, false, &budget)
	}
	_, header, err := nextWebPChunk(&chunks)
	if err != nil || len(header) != 10 {
		return errors.New("invalid WebP extended header")
	}
	w, h := webPUint24(header[4:])+1, webPUint24(header[7:])+1
	if int64(w)*int64(h) > 1<<32-1 {
		return errors.New("invalid WebP canvas size")
	}
	const alphaFlag = 0x10
	if header[0]&0x02 == 0 {
		return validateWebPStill(chunks, w, h, header[0]&alphaFlag != 0, &budget)
	}
	var anim bool
	for len(chunks) > 0 {
		kind, b, err := nextWebPChunk(&chunks)
		if err != nil {
			return err
		}
		switch kind {
		case "ANIM":
			if anim || len(b) != 6 {
				return errors.New("invalid WebP animation header")
			}
			anim = true
		case "ANMF":
			if !anim || len(b) < 16 {
				return errors.New("invalid WebP animation frame")
			}
			fw, fh := webPUint24(b[6:])+1, webPUint24(b[9:])+1
			if 2*webPUint24(b)+fw > w || 2*webPUint24(b[3:])+fh > h {
				return errors.New("WebP frame outside canvas")
			}
			if err := validateWebPStill(b[16:], fw, fh, header[0]&alphaFlag != 0, &budget); err != nil {
				return err
			}
		case "VP8X", "ALPH", "VP8 ", "VP8L":
			return errors.New("unexpected top-level WebP animation chunk")
		}
	}
	if budget.frames == 0 {
		return errors.New("missing WebP animation frame")
	}
	return nil
}

// A static image and each ANMF contain one independently coded image. Decode
// the actual bitstream after checking its own dimensions against its container.
func validateWebPStill(chunks []byte, width, height int, allowAlpha bool, budget *assetFrameBudget) error {
	var seen bool
	var alpha []byte
	for len(chunks) != 0 {
		kind, b, err := nextWebPChunk(&chunks)
		if err != nil {
			return err
		}
		switch kind {
		case "VP8X", "ANIM", "ANMF":
			return errors.New("unexpected WebP frame container")
		case "ALPH":
			if !allowAlpha || seen || alpha != nil || len(b) < 2 {
				return errors.New("invalid WebP alpha chunk")
			}
			alpha = b
		case "VP8 ", "VP8L":
			if seen {
				return errors.New("duplicate WebP image chunk")
			}
			if err := decodeWebPFrame(kind, b, alpha, width, height, budget); err != nil {
				return err
			}
			seen = true
		}
	}
	if !seen {
		return errors.New("missing WebP image chunk")
	}
	return nil
}

func decodeWebPFrame(kind string, b, alpha []byte, width, height int, budget *assetFrameBudget) error {
	var w, h int
	var lossy *vp8.Decoder
	if kind == "VP8 " {
		lossy = vp8.NewDecoder()
		lossy.Init(bytes.NewReader(b), len(b))
		fh, err := lossy.DecodeFrameHeader()
		if err != nil {
			return err
		}
		if !fh.KeyFrame || !fh.ShowFrame || fh.VersionNumber > 3 || int(fh.FirstPartitionLen) > len(b)-10 {
			return errors.New("invalid WebP key frame")
		}
		w, h = fh.Width, fh.Height
	} else {
		if alpha != nil {
			return errors.New("unexpected ALPH chunk for lossless WebP")
		}
		cfg, err := vp8l.DecodeConfig(bytes.NewReader(b))
		if err != nil {
			return err
		}
		w, h = cfg.Width, cfg.Height
	}
	if width != 0 && (w != width || h != height) {
		return errors.New("WebP frame dimensions disagree")
	}
	if err := budget.add(w, h); err != nil {
		return err
	}
	if lossy == nil {
		_, err := vp8l.Decode(bytes.NewReader(b))
		return err
	}
	if alpha != nil {
		switch alpha[0] & 3 {
		case 0:
			if len(alpha)-1 != w*h {
				return errors.New("invalid WebP alpha plane size")
			}
		case 1:
			// A compressed alpha plane uses a VP8L bitstream with implicit dimensions.
			dims := uint32(w-1) | uint32(h-1)<<14
			header := [5]byte{0x2f}
			binary.LittleEndian.PutUint32(header[1:], dims)
			if _, err := vp8l.Decode(io.MultiReader(bytes.NewReader(header[:]), bytes.NewReader(alpha[1:]))); err != nil {
				return err
			}
		default:
			return errors.New("invalid WebP alpha compression")
		}
	}
	_, err := lossy.DecodeFrame()
	return err
}
