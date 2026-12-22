// Package uasset reads the objects in a cooked Unreal Engine 4 package: a .uasset holding the
// package's summary, name map, imports and exports, and a .uexp holding each export's data. It
// reads each export's tagged properties with gvas, and of what a class writes after them only a
// string table's entries.
package uasset

import (
	"encoding/binary"
	"errors"
	"fmt"
	"unicode/utf16"

	"gbsp/games/deep-rock-galactic/gvas"
)

const (
	magic = 0x9E2A83C1
	// legacyVersion is the summary layout of UE 4.25 to 4.27.
	legacyVersion = -7
	// fileVersion is UE 4.27's package version, which fixes the layout of the tables.
	fileVersion            = 522
	pkgFilterEditorOnly    = 0x80000000
	pkgUnversionedProperty = 0x2000
	importSize             = 28
	exportSize             = 104
)

type Package struct {
	Names   []string
	Imports []Import
	Exports []Export
	uexp    []byte
	header  int64
}

type Import struct {
	ClassPackage, ClassName, ObjectName string
	Outer                               int32
}

type Export struct {
	// Class is the export's class: an import's object name, or "" when the class is in this
	// package.
	Class      string
	ObjectName string
	Outer      int32
	offset     int64
	size       int64
}

// Read reads a package's tables from its .uasset and keeps its .uexp for Properties.
func Read(uasset, uexp []byte) (Package, error) {
	p, err := read(uasset, uexp)
	if err != nil {
		return Package{}, fmt.Errorf("uasset: %w", err)
	}
	return p, nil
}

func read(uasset, uexp []byte) (Package, error) {
	r := &reader{buf: uasset}
	var p Package
	if r.u32() != magic {
		return p, errors.New("not a package")
	}
	if v := r.i32(); v != legacyVersion {
		return p, fmt.Errorf("summary version %d is not supported", v)
	}
	r.i32() // the UE3 version, unused
	// A package cooked unversioned writes 0 and is read as the engine's own version.
	if v := r.i32(); v != fileVersion && v != 0 {
		return p, fmt.Errorf("package version %d is not supported", v)
	}
	r.i32() // the licensee version
	n := r.count(20)
	r.skip(n * 20)
	header := r.i32()
	r.str()
	flags := r.u32()
	if flags&pkgFilterEditorOnly == 0 {
		return p, errors.New("not a cooked package")
	}
	if flags&pkgUnversionedProperty != 0 {
		return p, errors.New("unversioned properties are not supported")
	}
	nameCount, nameOffset := r.i32(), r.i32()
	r.i32() // gatherable text data count
	r.i32() // and its offset
	exportCount, exportOffset := r.i32(), r.i32()
	importCount, importOffset := r.i32(), r.i32()
	if r.err != nil {
		return p, r.err
	}
	if header < 0 || int(header) > len(uasset) {
		return p, fmt.Errorf("header of %d bytes in a .uasset of %d", header, len(uasset))
	}
	p.uexp, p.header = uexp, int64(header)

	r = r.at(nameOffset)
	p.Names = make([]string, 0, r.count(8, nameCount))
	for range nameCount {
		if r.err != nil {
			break
		}
		p.Names = append(p.Names, r.str())
		r.skip(4) // two hashes of the name
	}
	name := func(r *reader) string {
		i, number := r.i32(), r.i32()
		if r.err != nil {
			return ""
		}
		if i < 0 || int(i) >= len(p.Names) || number < 0 {
			r.err = fmt.Errorf("name %d is not in the name map of %d", i, len(p.Names))
			return ""
		}
		if number == 0 {
			return p.Names[i]
		}
		return fmt.Sprintf("%s_%d", p.Names[i], number-1)
	}

	r = r.at(importOffset)
	p.Imports = make([]Import, 0, r.count(importSize, importCount))
	for range importCount {
		if r.err != nil {
			break
		}
		var im Import
		im.ClassPackage, im.ClassName = name(r), name(r)
		im.Outer = r.i32()
		im.ObjectName = name(r)
		p.Imports = append(p.Imports, im)
	}

	r = r.at(exportOffset)
	p.Exports = make([]Export, 0, r.count(exportSize, exportCount))
	for range exportCount {
		if r.err != nil {
			break
		}
		start := r.pos
		class := r.i32()
		r.skip(8) // super and template
		e := Export{Outer: r.i32(), ObjectName: name(r)}
		r.skip(4) // object flags
		e.size, e.offset = r.i64(), r.i64()
		r.pos = start + exportSize
		switch {
		case class < 0 && int(-class-1) < len(p.Imports):
			e.Class = p.Imports[-class-1].ObjectName
		case class < 0:
			r.err = fmt.Errorf("export class %d is not an import", class)
		}
		p.Exports = append(p.Exports, e)
	}
	if r.err != nil {
		return Package{}, r.err
	}
	for i, e := range p.Exports {
		if e.size < 0 || e.offset < p.header || e.offset-p.header > int64(len(uexp)) || e.size > int64(len(uexp))-(e.offset-p.header) {
			return Package{}, fmt.Errorf("export %d's data is outside the .uexp", i)
		}
	}
	return p, nil
}

// Properties reads export i's tagged properties.
func (p Package) Properties(i int, opts gvas.Options) (gvas.Properties, error) {
	if i < 0 || i >= len(p.Exports) {
		return nil, fmt.Errorf("uasset: no export %d", i)
	}
	e := p.Exports[i]
	ps, _, err := gvas.DecodeExport(p.uexp[e.offset-p.header:][:e.size], p.Names, opts)
	if err != nil {
		return nil, fmt.Errorf("uasset: export %d: %w", i, err)
	}
	return ps, nil
}

// reader keeps the first error and reads zeros after it, so a table is read in a few lines and
// checked once.
type reader struct {
	buf []byte
	pos int
	err error
}

func (r *reader) at(offset int32) *reader {
	n := &reader{buf: r.buf, pos: int(offset), err: r.err}
	if offset < 0 || int(offset) > len(r.buf) {
		n.fail()
	}
	return n
}

func (r *reader) fail() {
	if r.err == nil {
		r.err = errors.New("unexpected end of file")
	}
	r.pos = len(r.buf)
}

func (r *reader) take(n int) []byte {
	if r.err != nil || n < 0 || n > len(r.buf)-r.pos {
		r.fail()
		return nil
	}
	b := r.buf[r.pos : r.pos+n]
	r.pos += n
	return b
}

func (r *reader) skip(n int) { r.take(n) }

func (r *reader) u32() uint32 {
	b := r.take(4)
	if r.err != nil {
		return 0
	}
	return binary.LittleEndian.Uint32(b)
}

func (r *reader) i32() int32 { return int32(r.u32()) }

func (r *reader) i64() int64 {
	b := r.take(8)
	if r.err != nil {
		return 0
	}
	return int64(binary.LittleEndian.Uint64(b))
}

// count reads a count when given none, and checks that the bytes left can hold that many things
// of size bytes each.
func (r *reader) count(size int, given ...int32) int {
	var n int32
	if len(given) > 0 {
		n = given[0]
	} else {
		n = r.i32()
	}
	if r.err == nil && (n < 0 || int(n) > (len(r.buf)-r.pos)/size) {
		r.err = fmt.Errorf("count %d is more than the bytes left can hold", n)
	}
	if r.err != nil {
		return 0
	}
	return int(n)
}

func (r *reader) str() string {
	n := r.i32()
	switch {
	case r.err != nil || n == 0:
		return ""
	case n > 0:
		b := r.take(int(n))
		if r.err != nil {
			return ""
		}
		if b[n-1] != 0 {
			r.err = errors.New("string not terminated")
			return ""
		}
		runes := make([]rune, n-1)
		for i, c := range b[:n-1] {
			runes[i] = rune(c)
		}
		return string(runes)
	case n == -1<<31 || int(-n) > (len(r.buf)-r.pos)/2:
		r.fail()
		return ""
	}
	b := r.take(int(-n) * 2)
	u := make([]uint16, -n)
	for i := range u {
		u[i] = binary.LittleEndian.Uint16(b[2*i:])
	}
	if u[len(u)-1] != 0 {
		r.err = errors.New("string not terminated")
		return ""
	}
	return string(utf16.Decode(u[:len(u)-1]))
}

// StringTable reads export i as a string table, which keeps its entries after its properties:
// the object's guid flag, the table's namespace, its entries by key, and their metadata.
func (p Package) StringTable(i int) (map[string]string, error) {
	if i < 0 || i >= len(p.Exports) {
		return nil, fmt.Errorf("uasset: no export %d", i)
	}
	e := p.Exports[i]
	data := p.uexp[e.offset-p.header:][:e.size]
	_, n, err := gvas.DecodeExport(data, p.Names, gvas.Options{})
	if err != nil {
		return nil, fmt.Errorf("uasset: string table %d: %w", i, err)
	}
	r := &reader{buf: data, pos: n}
	if r.i32() != 0 {
		r.err = cmpErr(r.err, errors.New("an object guid, which a string table does not have"))
	}
	r.str()
	count := r.count(8)
	entries := make(map[string]string, count)
	for range count {
		if r.err != nil {
			break
		}
		k := r.str()
		entries[k] = r.str()
	}
	for range r.count(8) {
		if r.err != nil {
			break
		}
		r.str()
		for range r.count(12) {
			r.skip(8) // the metadata's name
			r.str()
		}
	}
	if r.err == nil && r.pos != len(data) {
		r.err = fmt.Errorf("%d bytes after the entries", len(data)-r.pos)
	}
	if r.err != nil {
		return nil, fmt.Errorf("uasset: string table %d: %w", i, r.err)
	}
	return entries, nil
}

func cmpErr(err, otherwise error) error {
	if err != nil {
		return err
	}
	return otherwise
}
