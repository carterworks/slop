package cr2w_test

import (
	"bytes"
	"encoding/binary"
	"runtime"
	"slices"
	"testing"
	"time"

	"gbsp/games/cyberpunk-2077/cr2w"
)

type field struct {
	name, typ uint16
	value     []byte
}

// class serializes fields the way a package does: a count, a descriptor per
// field with its offset from the class start, then the values.
func class(fields ...field) []byte {
	head := binary.LittleEndian.AppendUint16(nil, uint16(len(fields)))
	off := 2 + 8*len(fields)
	var body []byte
	for _, f := range fields {
		head = binary.LittleEndian.AppendUint16(head, f.name)
		head = binary.LittleEndian.AppendUint16(head, f.typ)
		head = binary.LittleEndian.AppendUint32(head, uint32(off+len(body)))
		body = append(body, f.value...)
	}
	return append(head, body...)
}

// pkg builds a package with the given refs, names and chunks, each chunk a
// class index then its bytes.
func pkg(refs, names []string, chunks [][]byte, classes []uint32) []byte {
	var refDesc, refData, nameDesc, nameData, chunkDesc, chunkData []byte
	refDescAt := 0
	refDataAt := refDescAt + 4*len(refs)
	for _, r := range refs {
		refDesc = binary.LittleEndian.AppendUint32(refDesc, uint32(refDataAt+len(refData))|uint32(len(r))<<23)
		refData = append(refData, r...)
	}
	nameDescAt := refDataAt + len(refData)
	nameDataAt := nameDescAt + 4*len(names)
	for _, n := range names {
		nameDesc = binary.LittleEndian.AppendUint32(nameDesc, uint32(nameDataAt+len(nameData))|uint32(len(n)+1)<<23)
		nameData = append(append(nameData, n...), 0)
	}
	chunkDescAt := nameDataAt + len(nameData)
	chunkDataAt := chunkDescAt + 8*len(chunks)
	for i, c := range chunks {
		chunkDesc = binary.LittleEndian.AppendUint32(chunkDesc, classes[i])
		chunkDesc = binary.LittleEndian.AppendUint32(chunkDesc, uint32(chunkDataAt+len(chunkData)))
		chunkData = append(chunkData, c...)
	}
	return assemble(refDesc, refData, nameDesc, nameData, chunkDesc, chunkData)
}

// assemble lays out a package from its six sections, as pkg does.
func assemble(refDesc, refData, nameDesc, nameData, chunkDesc, chunkData []byte) []byte {
	const cruids = 2
	at := 0
	head := []byte{4, 2, 7, 0}
	head = binary.LittleEndian.AppendUint32(head, cruids)
	for _, s := range [][]byte{refDesc, refData, nameDesc, nameData, chunkDesc, chunkData} {
		head = binary.LittleEndian.AppendUint32(head, uint32(at))
		at += len(s)
	}
	head = append(head, 0, 0, cruids, 0)
	head = append(head, make([]byte, 8*cruids)...)
	return bytes.Join([][]byte{head, refDesc, refData, nameDesc, nameData, chunkDesc, chunkData}, nil)
}

func u16(v uint16) []byte { return binary.LittleEndian.AppendUint16(nil, v) }

func TestParsePackage(t *testing.T) {
	names := []string{"entMeshComponent", "name", "CName", "mesh", "raRef:CMesh", "localTransform", "WorldTransform", "x", "Int32", "box"}
	refs := []string{`base\a.mesh`, `base\b.mesh`}
	transform := class(field{7, 8, binary.LittleEndian.AppendUint32(nil, 42)})
	chunk := class(field{1, 2, u16(9)}, field{3, 4, u16(1)}, field{5, 6, transform})
	data := pkg(refs, names, [][]byte{chunk, class()}, []uint32{0, 9})

	p, err := cr2w.ParsePackage(data)
	if err != nil {
		t.Fatal(err)
	}
	if got := []string{p.Chunks[0].Class, p.Chunks[1].Class}; !slices.Equal(got, []string{"entMeshComponent", "box"}) {
		t.Fatalf("classes = %q", got)
	}
	fields, err := p.Fields(p.Chunks[0].Data)
	if err != nil {
		t.Fatal(err)
	}
	if len(fields) != 3 || fields[0].Name != "name" || fields[0].Type != "CName" || fields[2].Type != "WorldTransform" {
		t.Fatalf("fields = %+v", fields)
	}
	if name, err := p.Name(cr2w.Get(fields, "name")); err != nil || name != "box" {
		t.Fatalf("name = %q, %v", name, err)
	}
	if ref, err := p.Ref(cr2w.Get(fields, "mesh")); err != nil || ref != `base\b.mesh` {
		t.Fatalf("mesh = %q, %v", ref, err)
	}
	inner, err := p.Fields(cr2w.Get(fields, "localTransform"))
	if err != nil || len(inner) != 1 || binary.LittleEndian.Uint32(inner[0].Value) != 42 {
		t.Fatalf("localTransform = %+v, %v", inner, err)
	}
}

func TestParsePackageRejectsDamage(t *testing.T) {
	names := []string{"entMeshComponent", "name", "CName"}
	data := pkg([]string{`base\a.mesh`}, names, [][]byte{class(field{1, 2, u16(0)})}, []uint32{0})
	if _, err := cr2w.ParsePackage(data); err != nil {
		t.Fatal(err)
	}
	for n := range len(data) {
		if p, err := cr2w.ParsePackage(data[:n]); err == nil {
			for _, c := range p.Chunks {
				p.Fields(c.Data)
			}
		}
	}
	for i := range len(data) {
		for _, bit := range []byte{1, 0x80} {
			bad := bytes.Clone(data)
			bad[i] ^= bit
			if p, err := cr2w.ParsePackage(bad); err == nil {
				for _, c := range p.Chunks {
					if fields, err := p.Fields(c.Data); err == nil {
						for _, f := range fields {
							p.Name(f.Value)
							p.Ref(f.Value)
							p.Fields(f.Value)
						}
					}
				}
			}
		}
	}
}

func nameTable(descs []uint32, data []byte) []byte {
	var desc []byte
	for _, d := range descs {
		desc = binary.LittleEndian.AppendUint32(desc, d+uint32(4*len(descs)))
	}
	return assemble(nil, nil, desc, data, nil, nil)
}

func heapInUse() uint64 {
	var m runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&m)
	return m.HeapAlloc
}

func TestParsePackageKeepsOnlyTheNamesItReads(t *testing.T) {
	const names = 100_000
	var descs []uint32
	var data []byte
	for range names {
		descs = append(descs, uint32(len(data)))
		data = append(data, 'a', 0)
	}
	input := nameTable(descs, data)
	before := heapInUse()
	p, err := cr2w.ParsePackage(input)
	if err != nil {
		t.Fatal(err)
	}
	retained := heapInUse() - before
	runtime.KeepAlive(p)
	if limit := uint64(16 << 20); retained > limit {
		t.Fatalf("%d names in %d bytes keep %d MiB alive, want at most %d MiB", names, len(input), retained>>20, limit>>20)
	}
}

func TestParsePackageRefusesMoreNamesThanBytes(t *testing.T) {
	input := nameTable(make([]uint32, 262_144), append(bytes.Repeat([]byte{'a'}, 4000), 0))
	start := time.Now()
	if _, err := cr2w.ParsePackage(input); err == nil {
		t.Fatal("a package of 262144 names in 4001 bytes parsed")
	}
	if d := time.Since(start); d > time.Second {
		t.Fatalf("took %v", d)
	}
}

// chunkPackage builds a package whose chunks are given by class and by
// offset into one run of chunk data, so that chunks can share bytes.
func chunkPackage(names []string, data []byte, classes, offsets []uint32) []byte {
	var nameDesc, nameData, chunkDesc []byte
	nameDataAt := 4 * len(names)
	for _, n := range names {
		nameDesc = binary.LittleEndian.AppendUint32(nameDesc, uint32(nameDataAt+len(nameData))|uint32(len(n)+1)<<23)
		nameData = append(append(nameData, n...), 0)
	}
	dataAt := len(nameDesc) + len(nameData) + 8*len(classes)
	for i, c := range classes {
		chunkDesc = binary.LittleEndian.AppendUint32(chunkDesc, c)
		chunkDesc = binary.LittleEndian.AppendUint32(chunkDesc, uint32(dataAt)+offsets[i])
	}
	return assemble(nil, nil, nameDesc, nameData, chunkDesc, data)
}

func TestParsePackageRefusesChunksThatShareBytes(t *testing.T) {
	data := chunkPackage([]string{"box"}, class(), []uint32{0, 0}, []uint32{0, 0})
	if _, err := cr2w.ParsePackage(data); err == nil {
		t.Fatal("two chunks at one offset parsed")
	}
}

func TestFieldsStopsAfterABudgetOfFields(t *testing.T) {
	const fields = 60_000
	blob := class(make([]field, fields)...)
	p, err := cr2w.ParsePackage(chunkPackage([]string{"box"}, blob, []uint32{0}, []uint32{0}))
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	calls := 0
	for ; calls < 1000; calls++ {
		if _, err := p.Fields(p.Chunks[0].Data); err != nil {
			break
		}
	}
	runtime.ReadMemStats(&after)
	if calls > 3 {
		t.Errorf("%d reads of a %d-field class all succeeded", calls, fields)
	}
	if d := time.Since(start); d > time.Second {
		t.Errorf("took %v", d)
	}
	if n := after.TotalAlloc - before.TotalAlloc; n > 64<<20 {
		t.Errorf("allocated %d MiB", n>>20)
	}
}
