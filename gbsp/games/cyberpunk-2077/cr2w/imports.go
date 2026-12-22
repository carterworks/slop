package cr2w

import (
	"encoding/binary"
	"errors"
	"strings"
)

const (
	importTable = 2
	importLen   = 8
)

// Imports returns the paths of the resources a CR2W resource refers to.
// Reference properties number them from one.
func Imports(data []byte) ([]string, error) {
	if len(data) < headerLen+tableCount*12 || string(data[:4]) != "CR2W" {
		return nil, errors.New("cr2w: not a CR2W resource")
	}
	table := func(i int) (off, count uint64) {
		h := data[headerLen+12*i:]
		return uint64(binary.LittleEndian.Uint32(h)), uint64(binary.LittleEndian.Uint32(h[4:]))
	}
	sOff, sLen := table(stringTable)
	iOff, iCount := table(importTable)
	if sOff+sLen > uint64(len(data)) || iOff+iCount*importLen > uint64(len(data)) {
		return nil, errors.New("cr2w: import table overruns the file")
	}
	strs := string(data[sOff : sOff+sLen])
	out := make([]string, iCount)
	for i := range out {
		at := uint64(binary.LittleEndian.Uint32(data[iOff+uint64(i)*importLen:]))
		if at >= sLen {
			return nil, errors.New("cr2w: import outside the string table")
		}
		s, _, ok := strings.Cut(strs[at:min(at+maxName, sLen)], "\x00")
		if !ok {
			return nil, errors.New("cr2w: unterminated import")
		}
		out[i] = s
	}
	return out, nil
}
