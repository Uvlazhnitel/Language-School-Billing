package journalvision

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"path/filepath"
	"sort"
	"strings"
)

func ReadImage(input io.Reader, filename string) (Image, error) {
	raw, err := io.ReadAll(io.LimitReader(input, MaxImageBytes+1))
	if err != nil {
		return Image{}, ErrImage
	}
	if len(raw) > MaxImageBytes {
		return Image{}, ErrLimit
	}
	if len(raw) == 0 {
		return Image{}, ErrImage
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || (format != "jpeg" && format != "png") {
		return Image{}, ErrImage
	}
	if cfg.Width < 1 || cfg.Height < 1 || cfg.Width > MaxDimension || cfg.Height > MaxDimension || int64(cfg.Width)*int64(cfg.Height) > MaxPixels {
		return Image{}, ErrLimit
	}
	img, actual, err := image.Decode(bytes.NewReader(raw))
	if err != nil || actual != format {
		return Image{}, ErrImage
	}
	if format == "jpeg" {
		img = orientImage(img, jpegOrientation(raw))
	}
	// Re-encode to strip EXIF/location and other metadata. Keep sufficient
	// resolution for handwriting; only the provider's detail setting resizes.
	var buffer bytes.Buffer
	writer := &limitedImageWriter{buffer: &buffer}
	mediaType := "image/png"
	if format == "jpeg" {
		mediaType = "image/jpeg"
		err = jpeg.Encode(writer, img, &jpeg.Options{Quality: 95})
	} else {
		err = png.Encode(writer, img)
	}
	if err != nil {
		return Image{}, ErrLimit
	}
	name := strings.TrimSpace(filepath.Base(filename))
	if name == "" || name == "." || len(name) > 255 {
		return Image{}, ErrImage
	}
	digest := sha256.Sum256(raw)
	return Image{Hash: hex.EncodeToString(digest[:]), Name: name, MediaType: mediaType, Data: buffer.Bytes()}, nil
}

type limitedImageWriter struct{ buffer *bytes.Buffer }

func (w *limitedImageWriter) Write(data []byte) (int, error) {
	if w.buffer.Len()+len(data) > MaxImageBytes {
		return 0, ErrLimit
	}
	return w.buffer.Write(data)
}

// Fingerprint ignores page order but separates photos from workbook hashes.
func Fingerprint(images []Image) (string, error) {
	if len(images) == 0 || len(images) > MaxImages {
		return "", ErrLimit
	}
	hashes := make([]string, 0, len(images))
	seen := map[string]bool{}
	total := 0
	for _, img := range images {
		if seen[img.Hash] {
			return "", ErrDuplicate
		}
		seen[img.Hash] = true
		hashes = append(hashes, img.Hash)
		total += len(img.Data)
	}
	if total > MaxTotalBytes {
		return "", ErrLimit
	}
	sort.Strings(hashes)
	hash := sha256.New()
	hash.Write([]byte("langschool:journal-photo:v1\x00"))
	for _, h := range hashes {
		hash.Write([]byte(h))
		hash.Write([]byte{0})
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

// JPEG EXIF orientation is a small TIFF directory in an APP1 segment. Invalid
// metadata is ignored; the image decoder has already validated the pixels.
func jpegOrientation(data []byte) int {
	if len(data) < 4 || data[0] != 0xff || data[1] != 0xd8 {
		return 1
	}
	for p := 2; p+4 <= len(data); {
		if data[p] != 0xff {
			return 1
		}
		marker := data[p+1]
		p += 2
		if marker == 0xda || marker == 0xd9 {
			return 1
		}
		n := int(binary.BigEndian.Uint16(data[p : p+2]))
		if n < 2 || p+n > len(data) {
			return 1
		}
		segment := data[p+2 : p+n]
		p += n
		if marker != 0xe1 || len(segment) < 14 || !bytes.Equal(segment[:6], []byte("Exif\x00\x00")) {
			continue
		}
		tiff := segment[6:]
		var order binary.ByteOrder
		switch string(tiff[:2]) {
		case "II":
			order = binary.LittleEndian
		case "MM":
			order = binary.BigEndian
		default:
			return 1
		}
		if order.Uint16(tiff[2:4]) != 42 {
			return 1
		}
		offset := uint64(order.Uint32(tiff[4:8]))
		if offset+2 > uint64(len(tiff)) {
			return 1
		}
		count := int(order.Uint16(tiff[offset : offset+2]))
		offset += 2
		for i := 0; i < count && offset+12 <= uint64(len(tiff)); i++ {
			entry := tiff[offset : offset+12]
			offset += 12
			if order.Uint16(entry[:2]) == 0x0112 && order.Uint16(entry[2:4]) == 3 && order.Uint32(entry[4:8]) == 1 {
				orientation := int(order.Uint16(entry[8:10]))
				if orientation >= 1 && orientation <= 8 {
					return orientation
				}
				return 1
			}
		}
		return 1
	}
	return 1
}
func orientImage(src image.Image, orientation int) image.Image {
	if orientation == 1 {
		return src
	}
	bounds := src.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	tw, th := w, h
	if orientation >= 5 {
		tw, th = h, w
	}
	dst := image.NewRGBA(image.Rect(0, 0, tw, th))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			dx, dy := x, y
			switch orientation {
			case 2:
				dx = w - 1 - x
			case 3:
				dx, dy = w-1-x, h-1-y
			case 4:
				dy = h - 1 - y
			case 5:
				dx, dy = y, x
			case 6:
				dx, dy = h-1-y, x
			case 7:
				dx, dy = h-1-y, w-1-x
			case 8:
				dx, dy = y, w-1-x
			}
			dst.Set(dx, dy, src.At(bounds.Min.X+x, bounds.Min.Y+y))
		}
	}
	return dst
}
