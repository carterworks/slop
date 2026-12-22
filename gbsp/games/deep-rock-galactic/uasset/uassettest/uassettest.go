// Package uassettest makes up cooked packages, laid out as UE 4.27 cooks them, to test readers
// with.
package uassettest

import (
	"encoding/binary"
	"slices"

	"gbsp/games/deep-rock-galactic/gvas"
)

// Export is one object of a made-up package: its class, which becomes an import, its name and
// its tagged properties. Extra follows the properties, as a class's own data does.
type Export struct {
	Class, Name string
	Properties  gvas.Properties
	Extra       []byte
}

const exportSize = 104

func u32(b []byte, v uint32) []byte { return binary.LittleEndian.AppendUint32(b, v) }

func str(b []byte, s string) []byte {
	b = u32(b, uint32(len(s)+1))
	return append(append(b, s...), 0)
}

// Package returns a .uasset and a .uexp holding exports.
func Package(exports ...Export) (uasset, uexp []byte) { return build(522, nil, exports) }

// Unversioned returns a package cooked unversioned, as games ship them: its version fields are 0.
func Unversioned(exports ...Export) (uasset, uexp []byte) { return build(0, nil, exports) }

// WithImports returns an unversioned package that imports objects first, so that the export
// properties can refer to the n-th of them as gvas.PackageIndex(-n).
func WithImports(objects []string, exports ...Export) (uasset, uexp []byte) {
	return build(0, objects, exports)
}

func build(version int32, objects []string, exports []Export) (uasset, uexp []byte) {
	var names []string
	index := func(s string) uint32 {
		for i, n := range names {
			if n == s {
				return uint32(i)
			}
		}
		names = append(names, s)
		return uint32(len(names) - 1)
	}
	var datas [][]byte
	for _, e := range exports {
		data, err := gvas.EncodeExport(e.Properties, &names)
		if err != nil {
			panic(err)
		}
		datas = append(datas, append(data, e.Extra...))
	}
	imports := slices.Clone(objects)
	var classes []string
	for _, e := range exports {
		index(e.Class)
		index(e.Name)
		known := false
		for _, c := range classes {
			known = known || c == e.Class
		}
		if !known {
			classes = append(classes, e.Class)
		}
	}
	scriptPkg, classClass := index("/Script/Made"), index("Class")
	var importTable []byte
	for _, o := range objects {
		importTable = u32(u32(importTable, scriptPkg), 0)
		importTable = u32(u32(importTable, classClass), 0)
		importTable = u32(importTable, 0)
		importTable = u32(u32(importTable, index(o)), 0)
	}
	for _, c := range classes {
		imports = append(imports, c)
		importTable = u32(u32(importTable, scriptPkg), 0)
		importTable = u32(u32(importTable, classClass), 0)
		importTable = u32(importTable, 0)
		importTable = u32(u32(importTable, index(c)), 0)
	}

	var nameMap []byte
	for _, n := range names {
		nameMap = u32(str(nameMap, n), 0)
	}
	summary := func(header, nameOffset, exportOffset, importOffset int) []byte {
		b := u32(nil, 0x9E2A83C1)
		for _, v := range []int32{-7, 0, version, 0, 0, int32(header)} {
			b = u32(b, uint32(v))
		}
		b = str(b, "None")
		b = u32(b, 0x80000000)
		for _, v := range []int{len(names), nameOffset, 0, 0, len(exports), exportOffset, len(imports), importOffset} {
			b = u32(b, uint32(v))
		}
		return b
	}
	summarySize := len(summary(0, 0, 0, 0))
	nameOffset := summarySize
	importOffset := nameOffset + len(nameMap)
	exportOffset := importOffset + len(importTable)
	header := exportOffset + len(exports)*exportSize

	var exportTable []byte
	offset := header
	for i, e := range exports {
		class := 0
		for k, c := range imports {
			if c == e.Class {
				class = -(k + 1)
			}
		}
		row := u32(nil, uint32(int32(class)))
		row = u32(u32(row, 0), 0)
		row = u32(row, 0)
		row = u32(u32(row, index(e.Name)), 0)
		row = u32(row, 0)
		row = binary.LittleEndian.AppendUint64(row, uint64(len(datas[i])))
		row = binary.LittleEndian.AppendUint64(row, uint64(offset))
		row = append(row, make([]byte, exportSize-len(row))...)
		exportTable = append(exportTable, row...)
		offset += len(datas[i])
		uexp = append(uexp, datas[i]...)
	}
	uasset = summary(header, nameOffset, exportOffset, importOffset)
	uasset = append(append(append(uasset, nameMap...), importTable...), exportTable...)
	return uasset, u32(uexp, 0x9E2A83C1)
}

// StringTable is the data a string table keeps after its properties, for an Export's Extra.
func StringTable(namespace string, keys, values []string) []byte {
	b := str(u32(nil, 0), namespace)
	b = u32(b, uint32(len(keys)))
	for i, k := range keys {
		b = str(str(b, k), values[i])
	}
	return u32(b, 0)
}
