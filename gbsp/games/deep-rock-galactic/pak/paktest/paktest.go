// Package paktest builds small Unreal Engine 4.27 .pak files of version 11
// for tests, so that no game data has to be committed.
package paktest

import (
	"bytes"
	"compress/zlib"
	"crypto/sha1"
	"encoding/binary"
	"path"
	"slices"
	"unicode/utf16"
)

type File struct {
	// Name is the path under the mount point, such as "Game/Things/Thing.uasset".
	Name string
	Data []byte
	// Method is the compression method's name: "" stores Data as it is,
	// "Zlib" compresses it, and any other name stores Data as its one block.
	Method string
	// BlockSize splits a compressed file into blocks of this many bytes; 0 is 64 KiB.
	BlockSize uint32
	// Encrypted only sets the entry's flag; Data is written in the clear.
	Encrypted bool
	// Listed puts the entry in the index's list of entries instead of encoding it.
	Listed bool
	// Wide encodes the entry's offset and sizes in 64 bits, even when they fit in 32.
	Wide bool
}

type entry struct {
	offset, size, usize int64
	method              uint32
	blockSize           uint32
	blocks              []uint32
	encrypted           bool
}

const (
	entryHeaderSize = 8 + 8 + 8 + 4 + 20 + 1 + 4
	footerSize      = 221
)

// Build returns a pak of files mounted at mount, such as "../../../". Its
// directory index holds the files in the order given.
func Build(mount string, files ...File) []byte {
	var methods []string
	var data []byte
	entries := make([]entry, len(files))
	for i, f := range files {
		e := entry{offset: int64(len(data)), usize: int64(len(f.Data)), encrypted: f.Encrypted}
		var stored [][]byte
		if f.Method == "" {
			stored = [][]byte{f.Data}
		} else {
			if !slices.Contains(methods, f.Method) {
				methods = append(methods, f.Method)
			}
			e.method = uint32(slices.Index(methods, f.Method) + 1)
			e.blockSize = f.BlockSize
			if e.blockSize == 0 {
				e.blockSize = 64 << 10
			}
			for rest := f.Data; len(rest) > 0; {
				chunk := rest[:min(len(rest), int(e.blockSize))]
				rest = rest[len(chunk):]
				if f.Method == "Zlib" {
					var b bytes.Buffer
					z := zlib.NewWriter(&b)
					z.Write(chunk)
					z.Close()
					chunk = b.Bytes()
				}
				stored = append(stored, chunk)
			}
			if f.Method != "Zlib" {
				stored = [][]byte{f.Data}
			}
			if len(stored) == 1 {
				e.blockSize = uint32(len(f.Data))
			}
			for _, s := range stored {
				e.blocks = append(e.blocks, uint32(len(s)))
			}
		}
		body := bytes.Join(stored, nil)
		e.size = int64(len(body))
		inline := e
		inline.offset = 0
		data = append(data, inline.serialize(sha1.Sum(body))...)
		data = append(data, body...)
		entries[i] = e
	}

	var encoded, listed []byte
	locations := make([]int32, len(files))
	numListed := 0
	for i, f := range files {
		if f.Listed {
			locations[i] = int32(-numListed - 1)
			listed = append(listed, entries[i].serialize([20]byte{})...)
			numListed++
		} else {
			locations[i] = int32(len(encoded))
			encoded = append(encoded, entries[i].encode(f.Wide)...)
		}
	}

	dirs := map[string][]int{}
	var order []string
	for i, f := range files {
		d := path.Dir(f.Name) + "/"
		if d == "./" {
			d = "/"
		}
		if _, ok := dirs[d]; !ok {
			order = append(order, d)
		}
		dirs[d] = append(dirs[d], i)
	}
	dirIndex := u32(nil, uint32(len(dirs)))
	for _, d := range order {
		dirIndex = fstring(dirIndex, d)
		dirIndex = u32(dirIndex, uint32(len(dirs[d])))
		for _, i := range dirs[d] {
			dirIndex = fstring(dirIndex, path.Base(files[i].Name))
			dirIndex = u32(dirIndex, uint32(locations[i]))
		}
	}
	pathHashIndex := u32(nil, 0)

	index := fstring(nil, mount)
	index = u32(index, uint32(len(files)))
	index = binary.LittleEndian.AppendUint64(index, 0x5eed)
	indexSize := len(index) + 4 + 8 + 8 + 20 + 4 + 8 + 8 + 20 + 4 + len(encoded) + 4 + len(listed)
	pathHashOffset := len(data) + indexSize
	dirOffset := pathHashOffset + len(pathHashIndex)
	index = u32(index, 1)
	index = binary.LittleEndian.AppendUint64(index, uint64(pathHashOffset))
	index = binary.LittleEndian.AppendUint64(index, uint64(len(pathHashIndex)))
	index = appendHash(index, pathHashIndex)
	index = u32(index, 1)
	index = binary.LittleEndian.AppendUint64(index, uint64(dirOffset))
	index = binary.LittleEndian.AppendUint64(index, uint64(len(dirIndex)))
	index = appendHash(index, dirIndex)
	index = u32(index, uint32(len(encoded)))
	index = append(index, encoded...)
	index = u32(index, uint32(numListed))
	index = append(index, listed...)

	footer := make([]byte, 17, footerSize)
	footer = u32(footer, 0x5A6F12E1)
	footer = u32(footer, 11)
	footer = binary.LittleEndian.AppendUint64(footer, uint64(len(data)))
	footer = binary.LittleEndian.AppendUint64(footer, uint64(len(index)))
	footer = appendHash(footer, index)
	for i := range 5 {
		name := make([]byte, 32)
		if i < len(methods) {
			copy(name, methods[i])
		}
		footer = append(footer, name...)
	}
	return bytes.Join([][]byte{data, index, pathHashIndex, dirIndex, footer}, nil)
}

// serialize writes the entry as FPakEntry::Serialize does.
func (e entry) serialize(hash [20]byte) []byte {
	b := binary.LittleEndian.AppendUint64(nil, uint64(e.offset))
	b = binary.LittleEndian.AppendUint64(b, uint64(e.size))
	b = binary.LittleEndian.AppendUint64(b, uint64(e.usize))
	b = u32(b, e.method)
	b = append(b, hash[:]...)
	if e.method != 0 {
		b = u32(b, uint32(len(e.blocks)))
		start := int64(entryHeaderSize + 4 + 16*len(e.blocks))
		for _, n := range e.blocks {
			b = binary.LittleEndian.AppendUint64(b, uint64(start))
			b = binary.LittleEndian.AppendUint64(b, uint64(start+int64(n)))
			start += int64(n)
		}
	}
	flags := byte(0)
	if e.encrypted {
		flags = 1
	}
	b = append(b, flags)
	return u32(b, e.blockSize)
}

// encode packs the entry as FPakFile::EncodePakEntry does.
func (e entry) encode(wide bool) []byte {
	bits := e.method<<23 | uint32(len(e.blocks))<<6
	explicit := e.blockSize&0x7ff != 0 || e.blockSize>>11 >= 0x3f
	if len(e.blocks) == 1 && !e.encrypted {
		explicit = false
	} else if explicit {
		bits |= 0x3f
	} else {
		bits |= e.blockSize >> 11
	}
	if e.encrypted {
		bits |= 1 << 22
	}
	if !wide {
		bits |= 1<<31 | 1<<30 | 1<<29
	}
	b := u32(nil, bits)
	if explicit {
		b = u32(b, e.blockSize)
	}
	appendWide := func(b []byte, v int64) []byte {
		if wide {
			return binary.LittleEndian.AppendUint64(b, uint64(v))
		}
		return u32(b, uint32(v))
	}
	b = appendWide(b, e.offset)
	b = appendWide(b, e.usize)
	if e.method != 0 {
		b = appendWide(b, e.size)
	}
	if len(e.blocks) > 1 || len(e.blocks) == 1 && e.encrypted {
		for _, n := range e.blocks {
			b = u32(b, n)
		}
	}
	return b
}

// Rehash recomputes the hashes of the primary and full directory indexes of
// a pak built by Build, so that a test can damage either and still have the
// reader parse it. It leaves alone a pak whose indexes it cannot find.
func Rehash(d []byte) {
	if len(d) < footerSize {
		return
	}
	footer := d[len(d)-footerSize:]
	offset, size := binary.LittleEndian.Uint64(footer[25:]), binary.LittleEndian.Uint64(footer[33:])
	if offset > uint64(len(d)) || size > uint64(len(d))-offset {
		return
	}
	index := d[offset : offset+size]
	if len(index) >= 4 {
		mountLen := int64(int32(binary.LittleEndian.Uint32(index)))
		if mountLen < 0 {
			mountLen *= -2
		}
		// Past the mount point: the entry count, the seed, the path hash
		// index's flag, offset, size and hash, and the directory index's flag.
		at := 4 + mountLen + 4 + 8 + 4 + 8 + 8 + 20 + 4
		if at+8+8+20 <= int64(len(index)) {
			dirOffset := binary.LittleEndian.Uint64(index[at:])
			dirSize := binary.LittleEndian.Uint64(index[at+8:])
			if dirOffset <= uint64(len(d)) && dirSize <= uint64(len(d))-dirOffset {
				h := sha1.Sum(d[dirOffset : dirOffset+dirSize])
				copy(index[at+16:], h[:])
			}
		}
	}
	h := sha1.Sum(index)
	copy(footer[41:], h[:])
}

func u32(b []byte, v uint32) []byte { return binary.LittleEndian.AppendUint32(b, v) }

func appendHash(b, of []byte) []byte {
	h := sha1.Sum(of)
	return append(b, h[:]...)
}

func fstring(b []byte, s string) []byte {
	if s == "" {
		return u32(b, 0)
	}
	ascii := true
	for _, r := range s {
		ascii = ascii && r < 0x80
	}
	if ascii {
		b = u32(b, uint32(len(s)+1))
		return append(append(b, s...), 0)
	}
	units := append(utf16.Encode([]rune(s)), 0)
	b = u32(b, uint32(-int32(len(units))))
	for _, u := range units {
		b = binary.LittleEndian.AppendUint16(b, u)
	}
	return b
}
