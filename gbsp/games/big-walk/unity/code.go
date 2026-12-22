package unity

import (
	"bytes"
	"debug/pe"
	"encoding/binary"
	"io"
)

// Code is IL2CPP's compiled code, GameAssembly.dll: a PE file whose data holds, for each
// assembly, a code-gen module naming the assembly and pointing at its methods' code in token
// order. It is read where it is asked, never whole.
type Code struct {
	file *pe.File
	base uint64
}

// Module is one assembly's table of method code.
type Module struct {
	table uint64
	count uint64
}

func OpenCode(r io.ReaderAt) (*Code, error) {
	f, err := pe.NewFile(r)
	if err != nil {
		return nil, formatError("not a PE file")
	}
	h, ok := f.OptionalHeader.(*pe.OptionalHeader64)
	if !ok {
		return nil, formatError("not a 64-bit PE file")
	}
	return &Code{file: f, base: h.ImageBase}, nil
}

// At reads n bytes at a virtual address, from one section's bytes in the file.
func (c *Code) At(va uint64, n int) ([]byte, error) {
	for _, s := range c.file.Sections {
		start, size := c.base+uint64(s.VirtualAddress), uint64(s.Size)
		// Written so that no sum can wrap: the address and the length come from the file.
		if n >= 0 && va >= start && uint64(n) <= size && va-start <= size-uint64(n) {
			b := make([]byte, n)
			if _, err := s.ReadAt(b, int64(va-start)); err != nil {
				return nil, err
			}
			return b, nil
		}
	}
	return nil, formatError("address %#x is not in the file", va)
}

// Module finds the code-gen module of an assembly, such as "Assembly-CSharp.dll": the one place
// in the file's data that points at the assembly's name and is followed by a count of methods and
// a pointer to their table.
func (c *Code) Module(name string) (Module, error) {
	var names []uint64
	var found []Module
	var data [][]byte
	for _, s := range c.file.Sections {
		if s.Characteristics&pe.IMAGE_SCN_CNT_INITIALIZED_DATA == 0 || s.Characteristics&pe.IMAGE_SCN_MEM_EXECUTE != 0 {
			continue
		}
		b, err := s.Data()
		if err != nil {
			return Module{}, err
		}
		data = append(data, b)
		needle := append([]byte{0}, append([]byte(name), 0)...)
		for i := 0; ; {
			j := bytes.Index(b[i:], needle)
			if j < 0 {
				break
			}
			names = append(names, c.base+uint64(s.VirtualAddress)+uint64(i+j+1))
			i += j + 1
		}
	}
	for _, at := range names {
		pointer := binary.LittleEndian.AppendUint64(nil, at)
		for _, b := range data {
			for i := 0; ; {
				j := bytes.Index(b[i:], pointer)
				if j < 0 {
					break
				}
				k := i + j
				i = k + 1
				if k%8 != 0 || k+24 > len(b) {
					continue
				}
				m := Module{count: uint64(binary.LittleEndian.Uint32(b[k+8:])), table: binary.LittleEndian.Uint64(b[k+16:])}
				if m.count == 0 {
					continue
				}
				if _, err := c.At(m.table, int(m.count)*8); err == nil {
					found = append(found, m)
				}
			}
		}
	}
	if len(found) != 1 {
		return Module{}, formatError("%d code-gen modules for %s", len(found), name)
	}
	return found[0], nil
}

// Function returns the address of a method's code, by its token.
func (c *Code) Function(m Module, token uint32) (uint64, error) {
	row := uint64(token & 0xFFFFFF)
	if token>>24 != 0x06 || row == 0 || row > m.count {
		return 0, formatError("method token %#x is not in the module", token)
	}
	va, err := c.Slot(m.table + (row-1)*8)
	if err != nil {
		return 0, err
	}
	if va == 0 {
		return 0, formatError("method token %#x has no code", token)
	}
	return va, nil
}

// Slot reads the pointer-sized value at an address, such as a slot the code loads a string
// literal through.
func (c *Code) Slot(va uint64) (uint64, error) {
	b, err := c.At(va, 8)
	if err != nil {
		return 0, err
	}
	return binary.LittleEndian.Uint64(b), nil
}
