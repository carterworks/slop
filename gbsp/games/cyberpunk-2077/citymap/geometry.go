package citymap

import (
	"fmt"
	"io/fs"
	"log"
	"math"
	"slices"

	"gbsp/games/cyberpunk-2077/archive"
)

// layer is one kind of map geometry. Layers are drawn in order, later ones
// over earlier ones.
type layer int

const (
	layerWater layer = iota
	layerLand
	layerBuildings
	layerRoadEdges
	layerRoads
	layerMetro
	layerCount
)

// geometry holds each layer's triangles in world metres (X east, Y north),
// six numbers per triangle: x0, y0, x1, y1, x2, y2.
type geometry [layerCount][]float32

// The in-game world map is a 3D scene: one entity whose components place
// stylised meshes of the city in world space.
const mapEntity = `base\entities\cameras\3dmap\3dmap_view.ent`

// readGeometry reads the map's layers through an install.
func readGeometry(in *archive.Install) (*geometry, error) {
	segs, err := readFile(in, mapEntity)
	if err != nil {
		return nil, err
	}
	comps, err := entityComponents(segs)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", mapEntity, err)
	}
	mesh := func(name string) []vec3 {
		var tris []vec3
		if err == nil {
			tris, err = meshTriangles(in, comps, name)
		}
		return tris
	}
	water, terrain, cliffs := mesh("water_mesh"), mesh("terrain_mesh"), mesh("3dmap_cliffs")
	var g geometry
	g[layerRoadEdges] = flat(mesh("3dmap_roads_borders"))
	g[layerRoads] = flat(mesh("3dmap_roads"))
	g[layerMetro] = flat(mesh("3dmap_metro"))
	if err != nil {
		return nil, err
	}
	// The sea is a flat sheet: terrain below it is seabed, so land is what
	// rises above it.
	level := math.Inf(-1)
	for _, v := range water {
		level = max(level, v[2])
	}
	if g[layerBuildings], err = buildings(in, comps); err != nil {
		return nil, err
	}
	g[layerWater] = flat(water)
	g[layerLand] = append(above(terrain, level), flat(cliffs)...)
	return &g, nil
}

func entityComponents(segs [][]byte) (map[string]component, error) {
	f, err := parseExport(segs[0], "entEntityTemplate")
	if err != nil {
		return nil, err
	}
	compiled, err := buffer(f.get("compiledData"), segs)
	if err != nil {
		return nil, err
	}
	return components(compiled)
}

// meshTriangles returns the triangles of the named component's mesh, three
// vertices each, placed in the world.
func meshTriangles(in *archive.Install, comps map[string]component, name string) ([]vec3, error) {
	c, ok := comps[name]
	if !ok {
		return nil, fmt.Errorf("%s: no component %s", mapEntity, name)
	}
	segs, err := readFile(in, c.mesh)
	if err != nil {
		return nil, err
	}
	m, err := decodeMesh(segs)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", c.mesh, err)
	}
	out := make([]vec3, len(m.tris))
	for k, i := range m.tris {
		out[k] = c.apply(m.verts[i])
	}
	return out, nil
}

// flat drops the height of triangles, and those that lie nowhere a map
// could show.
func flat(tris []vec3) []float32 {
	out := make([]float32, 0, 2*len(tris))
	for t := 0; t+3 <= len(tris); t += 3 {
		tri := tris[t : t+3]
		if slices.ContainsFunc(tri, func(v vec3) bool { return !(math.Abs(v[0]) < 1e6 && math.Abs(v[1]) < 1e6) }) {
			continue
		}
		for _, v := range tri {
			out = append(out, float32(v[0]), float32(v[1]))
		}
	}
	return out
}

// above returns the parts of triangles that lie above height z, seen from above.
func above(tris []vec3, z float64) []float32 {
	var out []float32
	for t := 0; t+3 <= len(tris); t += 3 {
		var poly []vec3
		for i := range 3 {
			a, b := tris[t+i], tris[t+(i+1)%3]
			if a[2] >= z {
				poly = append(poly, a)
			}
			if (a[2] >= z) != (b[2] >= z) {
				f := (z - a[2]) / (b[2] - a[2])
				poly = append(poly, vec3{a[0] + f*(b[0]-a[0]), a[1] + f*(b[1]-a[1]), z})
			}
		}
		for i := 2; i < len(poly); i++ {
			out = append(out, flat([]vec3{poly[0], poly[i-1], poly[i]})...)
		}
	}
	return out
}

// readFile returns a resource and its buffers from the first archive that
// has it and can read it. A mod archive that fails is skipped, as the game
// does; a game archive that fails is an error.
func readFile(in *archive.Install, path string) ([][]byte, error) {
	h := archive.Hash(path)
	mods := len(in.Set) - len(in.Game())
	for i, a := range in.Set {
		f, ok := a.File(h)
		if !ok {
			continue
		}
		segs, err := a.ReadAll(f)
		if err == nil && len(segs) == 0 {
			err = errFormat
		}
		if err != nil && i < mods {
			log.Printf("citymap: ignoring a mod's %s: %v", path, err)
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		return segs, nil
	}
	return nil, fmt.Errorf("%s: %w", path, fs.ErrNotExist)
}
