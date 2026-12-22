package uasset

import (
	"bytes"
	"encoding/binary"
	"reflect"
	"runtime"
	"testing"

	"gbsp/games/deep-rock-galactic/gvas"
	"gbsp/games/deep-rock-galactic/uasset/uassettest"
)

var thing = gvas.Properties{
	{Name: "Id", Value: gvas.Struct{Struct: "Guid", Value: gvas.Guid{7, 7}}},
	{Name: "Title", Value: gvas.Text{History: 0, Namespace: "", Key: "k1", Source: "A Thing"}},
}

func madeUp() (uasset, uexp []byte) {
	return uassettest.Package(
		uassettest.Export{Class: "ThingClass", Name: "Thing_A", Properties: thing, Extra: []byte{1, 2, 3, 4}},
		uassettest.Export{Class: "Other", Name: "Second", Properties: gvas.Properties{{Name: "N", Value: gvas.Int(3)}}},
	)
}

func TestExportsAreReadWithTheirClassesAndProperties(t *testing.T) {
	p, err := Read(madeUp())
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Exports) != 2 || p.Exports[0].Class != "ThingClass" || p.Exports[0].ObjectName != "Thing_A" ||
		p.Exports[1].Class != "Other" || p.Exports[1].ObjectName != "Second" {
		t.Fatalf("exports %+v", p.Exports)
	}
	got, err := p.Properties(0, gvas.Options{})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, thing) {
		t.Fatalf("got %#v", got)
	}
	if got, err := p.Properties(1, gvas.Options{}); err != nil || got[0].Value != gvas.Int(3) {
		t.Fatalf("second: %v %v", got, err)
	}
	if _, err := p.Properties(2, gvas.Options{}); err == nil {
		t.Fatal("export 2 of 2: no error")
	}
}

func TestAnUnversionedPackageIsReadAs427(t *testing.T) {
	p, err := Read(uassettest.Unversioned(uassettest.Export{Class: "C", Name: "N", Properties: thing}))
	if err != nil {
		t.Fatal(err)
	}
	if got, err := p.Properties(0, gvas.Options{}); err != nil || !reflect.DeepEqual(got, thing) {
		t.Fatalf("got %v %v", got, err)
	}
}

func TestAPackageNotCookedFor427IsRefused(t *testing.T) {
	uasset, uexp := madeUp()
	for name, at := range map[string]int{"magic": 0, "summary version": 4, "package version": 12} {
		b := bytes.Clone(uasset)
		b[at]++
		if _, err := Read(b, uexp); err == nil {
			t.Errorf("%s changed: no error", name)
		}
	}
}

func TestDamagedPackagesAreRefusedOrRead(t *testing.T) {
	uasset, uexp := madeUp()
	for n := range len(uasset) {
		if _, err := Read(uasset[:n], uexp); err == nil {
			t.Fatalf(".uasset cut to %d bytes: no error", n)
		}
	}
	read := func(a, e []byte) {
		if p, err := Read(a, e); err == nil {
			for i := range p.Exports {
				p.Properties(i, gvas.Options{})
			}
		}
	}
	for n := range len(uexp) {
		read(uasset, uexp[:n])
	}
	for i := range uasset {
		for _, flip := range []byte{0xff, 0x80, 0x01} {
			b := bytes.Clone(uasset)
			b[i] ^= flip
			read(b, uexp)
		}
	}
	for i := 0; i+4 <= len(uasset); i++ {
		b := bytes.Clone(uasset)
		binary.LittleEndian.PutUint32(b[i:], 0x7ffffff0)
		var before, after runtime.MemStats
		runtime.ReadMemStats(&before)
		read(b, uexp)
		runtime.ReadMemStats(&after)
		if n := after.TotalAlloc - before.TotalAlloc; n > 1<<20 {
			t.Fatalf("u32 at %d made huge: %d bytes allocated", i, n)
		}
	}
}

func FuzzRead(f *testing.F) {
	uasset, uexp := madeUp()
	f.Add(uasset, uexp)
	f.Fuzz(func(t *testing.T, uasset, uexp []byte) {
		p, err := Read(uasset, uexp)
		if err != nil {
			return
		}
		for i := range p.Exports {
			p.Properties(i, gvas.Options{})
		}
	})
}

func TestAStringTableIsReadWhole(t *testing.T) {
	extra := uassettest.StringTable("Words", []string{"A", "B"}, []string{"First words", "Second"})
	p, err := Read(uassettest.Unversioned(uassettest.Export{Class: "StringTable", Name: "Words", Extra: extra}))
	if err != nil {
		t.Fatal(err)
	}
	got, err := p.StringTable(0)
	if err != nil {
		t.Fatal(err)
	}
	if want := map[string]string{"A": "First words", "B": "Second"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
	for n := range len(extra) {
		p, _ := Read(uassettest.Unversioned(uassettest.Export{Class: "StringTable", Name: "Words", Extra: extra[:n]}))
		if _, err := p.StringTable(0); err == nil {
			t.Fatalf("cut to %d bytes: no error", n)
		}
	}
	p, _ = Read(uassettest.Unversioned(uassettest.Export{Class: "StringTable", Name: "Words", Extra: append(extra, 0)}))
	if _, err := p.StringTable(0); err == nil {
		t.Fatal("a byte left over: no error")
	}
}
