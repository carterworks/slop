// Package archive reads Cyberpunk 2077's REDengine 4 .archive files.
package archive

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"maps"
	"os"
	"slices"
	"strings"

	"gbsp/games/cyberpunk-2077/kraken"
)

// Segment is one stored piece of a file: the resource itself, then any buffers it owns.
type Segment struct {
	Offset           uint64
	Size             uint32
	DecompressedSize uint32
}

// File is one entry of the archive's file table.
type File struct {
	Hash     uint64
	Segments []Segment
}

// Archive is an open .archive file. Its methods are safe for concurrent use.
type Archive struct {
	r      *os.File
	size   int64
	files  map[uint64]File
	hashes []uint64
}

const (
	headerSize     = 40
	indexHeaderLen = 28
	fileEntryLen   = 56
	segmentLen     = 16
)

// Open reads the header and file table of the archive at path.
func Open(path string) (*Archive, error) {
	r, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	info, err := r.Stat()
	if err != nil {
		r.Close()
		return nil, err
	}
	a, err := readIndex(r, info.Size())
	if err != nil {
		r.Close()
		return nil, fmt.Errorf("archive %s: %w", path, err)
	}
	return a, nil
}

// within reports whether size bytes at offset lie inside a file of length
// fileSize, without overflowing.
func within(offset, size uint64, fileSize int64) bool {
	return offset <= uint64(fileSize) && size <= uint64(fileSize)-offset
}

func readIndex(r *os.File, fileSize int64) (*Archive, error) {
	header := make([]byte, headerSize)
	if _, err := r.ReadAt(header, 0); err != nil {
		return nil, err
	}
	if !bytes.Equal(header[:4], []byte("RDAR")) {
		return nil, errors.New("not an RDAR archive")
	}
	indexOffset := binary.LittleEndian.Uint64(header[8:])
	indexSize := int64(binary.LittleEndian.Uint32(header[16:]))
	if indexSize < indexHeaderLen || !within(indexOffset, uint64(indexSize), fileSize) {
		return nil, fmt.Errorf("index of %d bytes at %#x overruns the %d-byte file", indexSize, indexOffset, fileSize)
	}
	index := make([]byte, indexSize)
	if _, err := r.ReadAt(index, int64(indexOffset)); err != nil {
		return nil, fmt.Errorf("reading index: %w", err)
	}

	numFiles := int64(binary.LittleEndian.Uint32(index[16:]))
	numSegments := int64(binary.LittleEndian.Uint32(index[20:]))
	segmentsStart := indexHeaderLen + numFiles*fileEntryLen
	if segmentsStart+numSegments*segmentLen > indexSize {
		return nil, fmt.Errorf("%d files and %d segments overrun the %d-byte index", numFiles, numSegments, indexSize)
	}

	segments := make([]Segment, numSegments)
	for i := range segments {
		e := index[segmentsStart+int64(i)*segmentLen:]
		segments[i] = Segment{
			Offset:           binary.LittleEndian.Uint64(e),
			Size:             binary.LittleEndian.Uint32(e[8:]),
			DecompressedSize: binary.LittleEndian.Uint32(e[12:]),
		}
		if !within(segments[i].Offset, uint64(segments[i].Size), fileSize) {
			return nil, fmt.Errorf("segment of %d bytes at %#x overruns the %d-byte file", segments[i].Size, segments[i].Offset, fileSize)
		}
	}

	files := make(map[uint64]File, numFiles)
	for i := range numFiles {
		e := index[indexHeaderLen+i*fileEntryLen:]
		hash := binary.LittleEndian.Uint64(e)
		first, end := binary.LittleEndian.Uint32(e[20:]), binary.LittleEndian.Uint32(e[24:])
		if first > end || int64(end) > numSegments {
			return nil, fmt.Errorf("file %#x: segments %d..%d out of range", hash, first, end)
		}
		files[hash] = File{Hash: hash, Segments: segments[first:end:end]}
	}
	return &Archive{r: r, size: fileSize, files: files, hashes: slices.Sorted(maps.Keys(files))}, nil
}

func (a *Archive) Close() error { return a.r.Close() }

// Hash returns the FNV-1a 64 key of a resource path. The game keys files by
// their lowercase, backslash-separated path; forward slashes are accepted too.
func Hash(path string) uint64 {
	h := fnv.New64a()
	io.WriteString(h, strings.ReplaceAll(strings.ToLower(path), "/", `\`))
	return h.Sum64()
}

// Hashes returns the hash of every file in the archive, in ascending order.
// The caller must not modify it.
func (a *Archive) Hashes() []uint64 { return a.hashes }

func (a *Archive) File(hash uint64) (File, bool) {
	f, ok := a.files[hash]
	return f, ok
}

func (a *Archive) Lookup(path string) (File, bool) {
	return a.File(Hash(path))
}

// Read returns a file's first segment, decompressed: the resource itself.
func (a *Archive) Read(f File) ([]byte, error) {
	if len(f.Segments) == 0 {
		return nil, fmt.Errorf("file %#x has no segments", f.Hash)
	}
	return a.ReadSegment(f.Segments[0])
}

// ReadAll returns every segment of a file, decompressed.
func (a *Archive) ReadAll(f File) ([][]byte, error) {
	out := make([][]byte, len(f.Segments))
	for i, s := range f.Segments {
		var err error
		if out[i], err = a.ReadSegment(s); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (a *Archive) readStored(s Segment) ([]byte, error) {
	if !within(s.Offset, uint64(s.Size), a.size) {
		return nil, fmt.Errorf("segment of %d bytes at %#x overruns the %d-byte file", s.Size, s.Offset, a.size)
	}
	b := make([]byte, s.Size)
	if _, err := a.r.ReadAt(b, int64(s.Offset)); err != nil {
		return nil, fmt.Errorf("segment at %#x: %w", s.Offset, err)
	}
	return b, nil
}

// ReadSegment returns a segment's bytes, decompressed.
func (a *Archive) ReadSegment(s Segment) ([]byte, error) {
	stored, err := a.readStored(s)
	if err != nil {
		return nil, err
	}
	if s.Size == s.DecompressedSize {
		return stored, nil
	}
	payload, size, err := splitKark(stored)
	if err != nil {
		return nil, fmt.Errorf("segment at %#x: %w", s.Offset, err)
	}
	if size != int(s.DecompressedSize) {
		return nil, fmt.Errorf("segment at %#x: KARK header says %d bytes, file table says %d", s.Offset, size, s.DecompressedSize)
	}
	out, err := kraken.Decompress(payload, size)
	if err != nil {
		return nil, fmt.Errorf("segment at %#x: %w", s.Offset, err)
	}
	return out, nil
}

func splitKark(stored []byte) (payload []byte, size int, err error) {
	if len(stored) < 8 || !bytes.Equal(stored[:4], []byte("KARK")) {
		return nil, 0, errors.New("compressed segment lacks a KARK header")
	}
	return stored[8:], int(binary.LittleEndian.Uint32(stored[4:])), nil
}
