package unity

import (
	"cmp"
	"math"
	"slices"
	"strings"
)

// Files is every serialized file in a bundle, opened, by its path in the bundle.
type Files struct {
	byPath map[string]*SerializedFile
	paths  []string
}

func OpenFiles(b *Bundle) (*Files, error) {
	fs := &Files{byPath: map[string]*SerializedFile{}}
	for _, f := range b.Files {
		if strings.HasSuffix(f.Path, ".resS") || strings.HasSuffix(f.Path, ".resource") {
			continue
		}
		r, _ := b.Open(f.Path)
		s, err := OpenSerialized(r, f.Size)
		if err != nil {
			return nil, err
		}
		fs.byPath[f.Path] = s
		fs.paths = append(fs.paths, f.Path)
	}
	return fs, nil
}

// Ref names an object across a bundle's files.
type Ref struct {
	File   string
	PathID int64
}

// Resolve turns a reference written in file into one across the bundle.
func (fs *Files) Resolve(file string, p PPtr) (Ref, bool) {
	s := fs.byPath[file]
	if s == nil || p.PathID == 0 {
		return Ref{}, false
	}
	if p.File == 0 {
		return Ref{file, p.PathID}, true
	}
	if p.File < 0 || int(p.File) > len(s.Externals) {
		return Ref{}, false
	}
	return Ref{s.Externals[p.File-1], p.PathID}, true
}

func (fs *Files) Object(r Ref) (*SerializedFile, Object, bool) {
	s := fs.byPath[r.File]
	if s == nil {
		return nil, Object{}, false
	}
	o, ok := s.Find(r.PathID)
	return s, o, ok
}

// Read reads an object of the given class by reference.
func (fs *Files) Read(r Ref, class int32, limit int) ([]byte, error) {
	s, o, ok := fs.Object(r)
	if !ok {
		return nil, formatError("no object %s:%d", r.File, r.PathID)
	}
	if s.ClassID(o) != class {
		return nil, formatError("object %s:%d is of class %d, not %d", r.File, r.PathID, s.ClassID(o), class)
	}
	return s.Read(o, limit)
}

func (s *SerializedFile) Find(pathID int64) (Object, bool) {
	if s.byID == nil {
		s.byID = make(map[int64]int, len(s.Objects))
		for i, o := range s.Objects {
			s.byID[o.PathID] = i
		}
	}
	i, ok := s.byID[pathID]
	if !ok {
		return Object{}, false
	}
	return s.Objects[i], true
}

// FoundBehaviour is a MonoBehaviour of a script that was asked for.
type FoundBehaviour struct {
	Ref
	Class string
	Behaviour
}

const maxBehaviour = 1 << 20

// Behaviours finds every MonoBehaviour, in every file, whose script is one of the classes named,
// in the given assembly and the global namespace.
func (fs *Files) Behaviours(assembly string, classes ...string) ([]FoundBehaviour, error) {
	scripts := map[Ref]string{}
	for _, path := range fs.paths {
		s := fs.byPath[path]
		for _, o := range s.Objects {
			if s.ClassID(o) != ClassMonoScript {
				continue
			}
			data, err := s.Read(o, maxBehaviour)
			if err != nil {
				return nil, err
			}
			sc, err := ParseScript(data)
			if err != nil {
				return nil, err
			}
			if sc.Assembly == assembly && sc.Namespace == "" && slices.Contains(classes, sc.Class) {
				scripts[Ref{path, o.PathID}] = sc.Class
			}
		}
	}
	var found []FoundBehaviour
	for _, path := range fs.paths {
		s := fs.byPath[path]
		// In file order, so that the bundle's block cache serves neighbours.
		objects := slices.Clone(s.Objects)
		slices.SortFunc(objects, func(a, b Object) int { return cmp.Compare(a.Offset, b.Offset) })
		for _, o := range objects {
			if s.ClassID(o) != ClassMonoBehaviour {
				continue
			}
			head, err := s.ReadHead(o, behaviourHead)
			if err != nil {
				return nil, err
			}
			script, ok := fs.Resolve(path, scriptOf(head))
			if !ok {
				continue
			}
			class, ok := scripts[script]
			if !ok {
				continue
			}
			data, err := s.Read(o, maxBehaviour)
			if err != nil {
				return nil, err
			}
			m, err := ParseBehaviour(data)
			if err != nil {
				return nil, err
			}
			found = append(found, FoundBehaviour{Ref{path, o.PathID}, class, m})
		}
	}
	return found, nil
}

// Chain returns a game object's transform and then each parent's, up to the scene's root.
func (fs *Files) Chain(file string, gameObject PPtr) ([]Transform, error) {
	t, err := fs.transformOf(file, gameObject)
	if err != nil {
		return nil, err
	}
	chain := []Transform{t}
	for t.Father.PathID != 0 {
		if len(chain) > maxDepth || t.Father.File != 0 {
			return nil, formatError("transform parents too deep or in another file")
		}
		data, err := fs.readTransform(file, t.Father.PathID)
		if err != nil {
			return nil, err
		}
		if t, err = ParseTransform(data.bytes, data.rect); err != nil {
			return nil, err
		}
		chain = append(chain, t)
	}
	return chain, nil
}

// WorldPosition places the first transform of a chain in the world.
func WorldPosition(chain []Transform) (Vector3, error) {
	var p Vector3
	for _, t := range chain {
		p = t.Rotation.rotate(Vector3{p.X * t.Scale.X, p.Y * t.Scale.Y, p.Z * t.Scale.Z})
		p = Vector3{p.X + t.Position.X, p.Y + t.Position.Y, p.Z + t.Position.Z}
	}
	if len(chain) == 0 || !p.finite() {
		return Vector3{}, formatError("position is not a number")
	}
	return p, nil
}

const maxDepth = 256

func (fs *Files) transformOf(file string, gameObject PPtr) (Transform, error) {
	if gameObject.File != 0 {
		return Transform{}, formatError("game object in another file")
	}
	data, err := fs.Read(Ref{file, gameObject.PathID}, ClassGameObject, maxBehaviour)
	if err != nil {
		return Transform{}, err
	}
	g, err := ParseGameObject(data)
	if err != nil {
		return Transform{}, err
	}
	if len(g.Components) == 0 || g.Components[0].File != 0 {
		return Transform{}, formatError("game object without a transform")
	}
	t, err := fs.readTransform(file, g.Components[0].PathID)
	if err != nil {
		return Transform{}, err
	}
	return ParseTransform(t.bytes, t.rect)
}

type transformBytes struct {
	bytes []byte
	rect  bool
}

func (fs *Files) readTransform(file string, pathID int64) (transformBytes, error) {
	s, o, ok := fs.Object(Ref{file, pathID})
	if !ok {
		return transformBytes{}, formatError("no transform %d", pathID)
	}
	class := s.ClassID(o)
	if class != ClassTransform && class != ClassRectTransform {
		return transformBytes{}, formatError("object %d is not a transform", pathID)
	}
	data, err := s.Read(o, maxBehaviour)
	return transformBytes{data, class == ClassRectTransform}, err
}

func (q Quaternion) rotate(v Vector3) Vector3 {
	// v + 2w(u×v) + 2u×(u×v), with u the quaternion's vector part.
	ux, uy, uz, w := float64(q.X), float64(q.Y), float64(q.Z), float64(q.W)
	vx, vy, vz := float64(v.X), float64(v.Y), float64(v.Z)
	cx, cy, cz := uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx
	dx, dy, dz := uy*cz-uz*cy, uz*cx-ux*cz, ux*cy-uy*cx
	return Vector3{float32(vx + 2*(w*cx+dx)), float32(vy + 2*(w*cy+dy)), float32(vz + 2*(w*cz+dz))}
}

func (v Vector3) finite() bool {
	for _, f := range []float32{v.X, v.Y, v.Z} {
		if math.IsNaN(float64(f)) || math.IsInf(float64(f), 0) {
			return false
		}
	}
	return true
}

func (fs *Files) File(path string) *SerializedFile { return fs.byPath[path] }
