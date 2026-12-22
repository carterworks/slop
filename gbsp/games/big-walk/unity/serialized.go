package unity

import (
	"io"
)

// SerializedFile is the table of objects in one of a bundle's asset or level files.
type SerializedFile struct {
	Unity     string
	TypeTrees bool
	Types     []Type
	Objects   []Object
	Scripts   []ScriptRef
	Externals []string

	byID       map[int64]int
	r          io.ReaderAt
	size       int64
	dataOffset int64
}

type Type struct {
	ClassID     int32
	ScriptIndex int16
}

type Object struct {
	PathID int64
	Offset int64
	Size   uint32
	Type   int32
}

// ScriptRef names a MonoScript object: the file it is in (0 for this one, else 1 + an index into
// Externals) and its path id there.
type ScriptRef struct {
	File   int32
	PathID int64
}

const (
	minVersion = 22
	maxVersion = 22

	ClassGameObject    = 1
	ClassTransform     = 4
	ClassTexture2D     = 28
	ClassMonoBehaviour = 114
	ClassMonoScript    = 115
	ClassRectTransform = 224
)

// OpenSerialized reads the object table of a serialized file of size bytes held in r.
func OpenSerialized(r io.ReaderAt, size int64) (*SerializedFile, error) {
	head := make([]byte, 48)
	if size < int64(len(head)) {
		return nil, formatError("serialized file of %d bytes", size)
	}
	if _, err := r.ReadAt(head, 0); err != nil {
		return nil, formatError("serialized header: %v", err)
	}
	c := cursor{b: head}
	c.u32be()
	c.u32be()
	version := c.u32be()
	c.u32be()
	if version < minVersion || version > maxVersion {
		return nil, formatError("serialized file version %d", version)
	}
	bigEndian := c.u8() != 0
	c.take(3)
	metaSize := int64(c.u32be())
	fileSize := c.i64be()
	dataOffset := c.i64be()
	if fileSize != size || metaSize > maxInfoSize || 48+metaSize > size || dataOffset < 48+metaSize || dataOffset > size {
		return nil, formatError("serialized header does not fit the file")
	}
	meta := make([]byte, metaSize)
	if _, err := r.ReadAt(meta, 48); err != nil {
		return nil, formatError("serialized metadata: %v", err)
	}
	s := &SerializedFile{r: r, size: size, dataOffset: dataOffset}
	if err := s.readMetadata(&cursor{b: meta, le: !bigEndian}); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *SerializedFile) readMetadata(c *cursor) error {
	s.Unity = c.cstring()
	c.i32()
	s.TypeTrees = c.u8() != 0
	types := c.count(23)
	for i := 0; i < types && c.err == nil; i++ {
		t := Type{ClassID: c.i32()}
		c.u8()
		t.ScriptIndex = int16(c.u16())
		if t.ClassID == ClassMonoBehaviour {
			c.take(16)
		}
		c.take(16)
		if s.TypeTrees {
			skipTypeTree(c)
			deps := c.count(4)
			c.take(deps * 4)
		}
		s.Types = append(s.Types, t)
	}
	objects := c.count(24)
	for i := 0; i < objects && c.err == nil; i++ {
		c.align(4)
		o := Object{PathID: c.i64(), Offset: c.i64(), Size: c.u32(), Type: c.i32()}
		if o.Type < 0 || int(o.Type) >= len(s.Types) || o.Offset < 0 || o.Offset > s.size-s.dataOffset-int64(o.Size) {
			return formatError("object %d does not fit its file", o.PathID)
		}
		s.Objects = append(s.Objects, o)
	}
	scripts := c.count(12)
	for i := 0; i < scripts && c.err == nil; i++ {
		ref := ScriptRef{File: c.i32()}
		c.align(4)
		ref.PathID = c.i64()
		s.Scripts = append(s.Scripts, ref)
	}
	externals := c.count(22)
	for i := 0; i < externals && c.err == nil; i++ {
		c.cstring()
		c.take(16)
		c.i32()
		s.Externals = append(s.Externals, c.cstring())
	}
	if c.err != nil {
		return formatError("serialized metadata cut short")
	}
	return nil
}

func skipTypeTree(c *cursor) {
	nodes := c.count(32)
	strings := c.count(1)
	c.take(nodes*32 + strings)
}

func (s *SerializedFile) ClassID(o Object) int32 { return s.Types[o.Type].ClassID }

// Read returns an object's bytes, refusing one larger than limit.
func (s *SerializedFile) Read(o Object, limit int) ([]byte, error) {
	if int64(o.Size) > int64(limit) {
		return nil, formatError("object %d is %d bytes", o.PathID, o.Size)
	}
	b := make([]byte, o.Size)
	if _, err := s.r.ReadAt(b, s.dataOffset+o.Offset); err != nil {
		return nil, formatError("object %d: %v", o.PathID, err)
	}
	return b, nil
}

// ReadHead returns the first n bytes of an object, or all of a shorter one.
func (s *SerializedFile) ReadHead(o Object, n int) ([]byte, error) {
	b := make([]byte, min(int64(n), int64(o.Size)))
	if _, err := s.r.ReadAt(b, s.dataOffset+o.Offset); err != nil {
		return nil, formatError("object %d: %v", o.PathID, err)
	}
	return b, nil
}
