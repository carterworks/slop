package core

import (
	"encoding/gob"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
)

// CacheDir is the folder the game plugin with this id caches in: gbsp/<id>/ under
// os.UserCacheDir. It is not created until WriteCache writes into it.
func CacheDir(id string) (string, error) {
	dir, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "gbsp", id), nil
}

// ReadCache decodes into values, which are pointers, what WriteCache wrote to file under key. It
// reports false for a missing or damaged file, or one written under another key, which the
// caller treats as a miss and rebuilds. Make key with Fingerprint over the files the cache was
// built from and ShapeOf the cached types.
func ReadCache(file, key string, values ...any) bool {
	f, err := os.Open(file)
	if err != nil {
		return false
	}
	defer f.Close()
	dec := gob.NewDecoder(f)
	var got string
	if dec.Decode(&got) != nil || got != key {
		return false
	}
	for _, v := range values {
		if dec.Decode(v) != nil {
			return false
		}
	}
	return true
}

// WriteCache gob-encodes key and then values to file, creating its folder. It writes a temporary
// file beside it and renames it into place, so that a reader never sees half of one and a failed
// write leaves the old file as it was.
func WriteCache(file, key string, values ...any) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(file), filepath.Base(file)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	enc := gob.NewEncoder(tmp)
	err = enc.Encode(key)
	for _, v := range values {
		err = errors.Join(err, enc.Encode(v))
	}
	if err := errors.Join(err, tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), file)
}

// ShapeOf describes types and every struct type they hold, through fields, pointers, slices,
// arrays and maps: each struct's fields, in order, with their names and types. Put it in a cache
// key, because gob decodes a value written for other fields without complaint and leaves the
// differing ones zero. The concrete types behind an interface are not followed.
func ShapeOf(types ...reflect.Type) string {
	var b strings.Builder
	seen := map[reflect.Type]bool{}
	var walk func(t reflect.Type)
	walk = func(t reflect.Type) {
		if seen[t] {
			return
		}
		seen[t] = true
		b.WriteString(t.String())
		var held []reflect.Type
		switch t.Kind() {
		case reflect.Struct:
			b.WriteString("{")
			for i := range t.NumField() {
				f := t.Field(i)
				fmt.Fprintf(&b, "%s %s;", f.Name, f.Type)
				held = append(held, f.Type)
			}
			b.WriteString("}")
		case reflect.Map:
			held = []reflect.Type{t.Key(), t.Elem()}
		case reflect.Pointer, reflect.Slice, reflect.Array:
			held = []reflect.Type{t.Elem()}
		}
		b.WriteString("\n")
		for _, h := range held {
			walk(h)
		}
	}
	for _, t := range types {
		walk(t)
	}
	return b.String()
}
