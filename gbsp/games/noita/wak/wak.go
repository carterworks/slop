// Package wak reads the archive Noita keeps its data files in, data/data.wak: a 16-byte header
// giving the number of files and where the index ends, an index of (offset, size, name length,
// name) entries, then the files' bytes, all little-endian and unencrypted.
package wak

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
)

type entry struct{ offset, size int64 }

// maxIndex bounds the index, a few times the game's own, so that a crafted one cannot make the
// reader hold millions of names.
const maxIndex = 4 << 20

type Archive struct {
	r     io.ReaderAt
	file  *os.File
	names []string
	files map[string]entry
}

// Open reads the index of the archive at path, which stays open until Close.
func Open(path string) (*Archive, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, err
	}
	a, err := Read(f, info.Size())
	if err != nil {
		f.Close()
		return nil, err
	}
	a.file = f
	return a, nil
}

// Close closes the file Open opened.
func (a *Archive) Close() error {
	if a.file == nil {
		return nil
	}
	return a.file.Close()
}

// Read reads the index of an archive of size bytes. Every count, offset and size in it is checked
// against the bytes there are, so a damaged archive is refused rather than read past its end.
func Read(r io.ReaderAt, size int64) (*Archive, error) {
	var header [16]byte
	if _, err := r.ReadAt(header[:], 0); err != nil {
		return nil, fmt.Errorf("wak header: %w", err)
	}
	count := int64(binary.LittleEndian.Uint32(header[4:]))
	end := int64(binary.LittleEndian.Uint32(header[8:]))
	if end < 16 || end > size || count > (end-16)/12 {
		return nil, errors.New("wak header does not fit the archive")
	}
	if end-16 > maxIndex {
		return nil, fmt.Errorf("wak index is larger than %d bytes", maxIndex)
	}
	index := make([]byte, end-16)
	if _, err := r.ReadAt(index, 16); err != nil {
		return nil, fmt.Errorf("wak index: %w", err)
	}
	a := &Archive{r: r, names: make([]string, 0, count), files: make(map[string]entry, count)}
	for i := int64(0); i < count; i++ {
		if len(index) < 12 {
			return nil, errors.New("wak index is cut short")
		}
		e := entry{int64(binary.LittleEndian.Uint32(index)), int64(binary.LittleEndian.Uint32(index[4:]))}
		nameLen := int64(binary.LittleEndian.Uint32(index[8:]))
		if nameLen == 0 || nameLen > int64(len(index)-12) {
			return nil, errors.New("wak index entry name does not fit")
		}
		name := string(index[12 : 12+nameLen])
		index = index[12+nameLen:]
		if e.offset < end || e.offset > size || e.size > size-e.offset {
			return nil, fmt.Errorf("wak entry %q lies outside the archive", name)
		}
		if _, dup := a.files[name]; dup {
			return nil, fmt.Errorf("wak names %q twice", name)
		}
		a.files[name] = e
		a.names = append(a.names, name)
	}
	return a, nil
}

// Names lists the archive's files in the order of its index.
func (a *Archive) Names() []string { return a.names }

// Size returns the size of the file with that name, and whether there is one.
func (a *Archive) Size(name string) (int64, bool) {
	e, ok := a.files[name]
	return e.size, ok
}

// ReadFile returns the bytes of the file with that name, slash-separated as in "data/x.lua", or an
// error wrapping fs.ErrNotExist when there is none.
func (a *Archive) ReadFile(name string) ([]byte, error) {
	e, ok := a.files[name]
	if !ok {
		return nil, fmt.Errorf("%s: %w", name, fs.ErrNotExist)
	}
	data := make([]byte, e.size)
	if _, err := a.r.ReadAt(data, e.offset); err != nil && !(errors.Is(err, io.EOF) && e.size == 0) {
		return nil, fmt.Errorf("%s: %w", name, err)
	}
	return data, nil
}
