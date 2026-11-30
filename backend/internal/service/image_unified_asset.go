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
		_, err = gif.DecodeConfig(bytes.NewReader(data))
		if err == nil && !bytes.Contains(data[13:], []byte{0x2c}) {
			err = io.ErrUnexpectedEOF
		}
	case "image/webp":
		_, _, ok := detectOpenAIWebPDimensions(data)
		if !ok || uint64(binary.LittleEndian.Uint32(data[4:8]))+8 > uint64(len(data)) {
			err = io.ErrUnexpectedEOF
		}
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
