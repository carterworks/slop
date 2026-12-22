package main

import (
	"archive/zip"
	"crypto/sha1"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"encoding/xml"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed index.html
var indexHTML []byte

var (
	root      = flag.String("root", "/mnt/us/documents", "directory that holds books")
	addr      = flag.String("addr", ":8080", "listen address")
	pass      = flag.String("pass", "", "basic auth password; empty disables auth")
	cacheDir  = flag.String("cache", "/mnt/us/.kindleweb/covers", "cover cache directory")
	bookExts  = map[string]bool{".epub": true, ".pdf": true, ".mobi": true, ".azw3": true, ".azw": true, ".txt": true, ".cbz": true, ".fb2": true}
	metaCache = struct {
		sync.Mutex
		m map[string]metaEntry
	}{m: map[string]metaEntry{}}
)

type metaEntry struct {
	size, mod int64
	title     string
	author    string
	series    string
	cover     string // cached cover filename, empty when none
}

type Book struct {
	Path   string `json:"path"`
	Name   string `json:"name"`
	Title  string `json:"title"`
	Author string `json:"author"`
	Series string `json:"series"`
	Size   int64  `json:"size"`
	Mod    int64  `json:"mod"`
	Format string `json:"format"`
	Cover  bool   `json:"cover"`
}

type Status struct {
	Battery    int    `json:"battery"`
	Charging   bool   `json:"charging"`
	Wifi       string `json:"wifi"`
	IP         string `json:"ip"`
	Frontlight int    `json:"frontlight"`
	FreeBytes  uint64 `json:"freeBytes"`
	TotalBytes uint64 `json:"totalBytes"`
	BookCount  int    `json:"bookCount"`
	Uptime     string `json:"uptime"`
	Version    string `json:"version"`
}

func main() {
	flag.Parse()
	if err := os.MkdirAll(*cacheDir, 0o755); err != nil {
		log.Printf("cover cache: %v", err)
	}
	abs, err := filepath.Abs(*root)
	if err != nil {
		log.Fatal(err)
	}
	*root = abs

	mux := http.NewServeMux()
	mux.HandleFunc("/", page)
	mux.HandleFunc("/api/books", booksHandler)
	mux.HandleFunc("/api/cover", coverHandler)
	mux.HandleFunc("/api/upload", uploadHandler)
	mux.HandleFunc("/api/delete", deleteHandler)
	mux.HandleFunc("/api/status", statusHandler)
	mux.HandleFunc("/api/frontlight", frontlightHandler)
	mux.HandleFunc("/api/wifi", wifiHandler)
	mux.HandleFunc("/api/action", actionHandler)

	srv := &http.Server{Addr: *addr, Handler: auth(mux), ReadHeaderTimeout: 10 * time.Second}
	log.Printf("serving %s on %s", *root, *addr)
	log.Fatal(srv.ListenAndServe())
}

func auth(next http.Handler) http.Handler {
	if *pass == "" {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, p, ok := r.BasicAuth()
		if !ok || subtle.ConstantTimeCompare([]byte(p), []byte(*pass)) != 1 {
			w.Header().Set("WWW-Authenticate", `Basic realm="kindle"`)
			http.Error(w, "auth required", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func page(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Write(indexHTML)
}

func booksHandler(w http.ResponseWriter, r *http.Request) {
	list, err := listBooks()
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	writeJSON(w, list)
}

func listBooks() ([]Book, error) {
	var out []Book
	err := filepath.WalkDir(*root, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if p != *root && (strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".sdr") || name == "System Volume Information") {
				return filepath.SkipDir
			}
			return nil
		}
		ext := strings.ToLower(filepath.Ext(name))
		if !bookExts[ext] || strings.HasPrefix(name, ".") {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(*root, p)
		b := Book{Path: rel, Name: name, Title: strings.TrimSuffix(name, filepath.Ext(name)),
			Size: info.Size(), Mod: info.ModTime().Unix(), Format: strings.TrimPrefix(ext, ".")}
		if ext == ".epub" {
			m := lookupMeta(p, info)
			if m.title != "" {
				b.Title = m.title
			}
			b.Author = m.author
			b.Series = m.series
			b.Cover = m.cover != ""
		}
		out = append(out, b)
		return nil
	})
	sort.SliceStable(out, func(i, j int) bool {
		a, b := strings.ToLower(out[i].Author+" "+out[i].Title), strings.ToLower(out[j].Author+" "+out[j].Title)
		if out[i].Author == "" || out[j].Author == "" {
			a, b = strings.ToLower(out[i].Title), strings.ToLower(out[j].Title)
		}
		return a < b
	})
	return out, err
}

func lookupMeta(p string, info os.FileInfo) metaEntry {
	key := p
	size, mod := info.Size(), info.ModTime().Unix()
	metaCache.Lock()
	cached, ok := metaCache.m[key]
	metaCache.Unlock()
	if ok && cached.size == size && cached.mod == mod {
		return cached
	}
	m := metaEntry{size: size, mod: mod}
	title, author, series, cover, err := parseEpub(p)
	if err == nil {
		m.title, m.author, m.series = title, author, series
		if len(cover) > 0 {
			name := fmt.Sprintf("%x.img", sha1.Sum([]byte(fmt.Sprintf("%s|%d|%d", p, size, mod))))
			out := filepath.Join(*cacheDir, name)
			if _, statErr := os.Stat(out); statErr != nil {
				if os.WriteFile(out, cover, 0o644) == nil {
					m.cover = name
				}
			} else {
				m.cover = name
			}
		}
	}
	metaCache.Lock()
	metaCache.m[key] = m
	metaCache.Unlock()
	return m
}

type container struct {
	Rootfiles []struct {
		FullPath string `xml:"full-path,attr"`
	} `xml:"rootfiles>rootfile"`
}

type opfPackage struct {
	Metadata struct {
		Title   []string `xml:"title"`
		Creator []string `xml:"creator"`
		Meta    []struct {
			Name     string `xml:"name,attr"`
			Content  string `xml:"content,attr"`
			Property string `xml:"property,attr"`
		} `xml:"meta"`
	} `xml:"metadata"`
	Manifest struct {
		Items []struct {
			ID         string `xml:"id,attr"`
			Href       string `xml:"href,attr"`
			MediaType  string `xml:"media-type,attr"`
			Properties string `xml:"properties,attr"`
		} `xml:"item"`
	} `xml:"manifest"`
}

func parseEpub(p string) (title, author, series string, cover []byte, err error) {
	zr, err := zip.OpenReader(p)
	if err != nil {
		return "", "", "", nil, err
	}
	defer zr.Close()
	read := func(name string) ([]byte, error) {
		for _, f := range zr.File {
			if f.Name == name {
				rc, err := f.Open()
				if err != nil {
					return nil, err
				}
				defer rc.Close()
				return io.ReadAll(io.LimitReader(rc, 16<<20))
			}
		}
		return nil, fmt.Errorf("missing %s", name)
	}

	var c container
	data, err := read("META-INF/container.xml")
	if err != nil {
		return "", "", "", nil, err
	}
	if err = xml.Unmarshal(data, &c); err != nil || len(c.Rootfiles) == 0 {
		return "", "", "", nil, errors.New("bad container.xml")
	}
	opfPath := c.Rootfiles[0].FullPath
	data, err = read(opfPath)
	if err != nil {
		return "", "", "", nil, err
	}
	var o opfPackage
	if err = xml.Unmarshal(data, &o); err != nil {
		return "", "", "", nil, err
	}
	if len(o.Metadata.Title) > 0 {
		title = strings.Join(o.Metadata.Title, " / ")
	}
	var creators []string
	for _, cr := range o.Metadata.Creator {
		creators = append(creators, strings.TrimSpace(cr))
	}
	author = strings.Join(creators, ", ")
	coverID := ""
	for _, m := range o.Metadata.Meta {
		if m.Name == "calibre:series" {
			series = m.Content
		}
		if m.Name == "cover" {
			coverID = m.Content
		}
	}
	dir := filepath.Dir(opfPath)
	href := ""
	for _, it := range o.Manifest.Items {
		if it.ID == coverID || strings.Contains(it.Properties, "cover-image") ||
			(coverID == "" && strings.Contains(strings.ToLower(it.ID), "cover") && strings.HasPrefix(it.MediaType, "image/")) {
			href = it.Href
			break
		}
	}
	if href != "" {
		h, _ := urlUnescape(href)
		cover, _ = read(filepath.ToSlash(filepath.Join(dir, h)))
	}
	return title, author, series, cover, nil
}

func urlUnescape(s string) (string, error) {
	r := strings.NewReplacer("%20", " ", "%2F", "/", "%2f", "/")
	if !strings.Contains(s, "%") {
		return s, nil
	}
	return r.Replace(s), nil
}

func safeJoin(rel string) (string, error) {
	clean := filepath.Clean("/" + rel)
	full := filepath.Join(*root, clean)
	if !strings.HasPrefix(full, *root+string(os.PathSeparator)) {
		return "", errors.New("path escapes root")
	}
	return full, nil
}

func coverHandler(w http.ResponseWriter, r *http.Request) {
	rel := r.URL.Query().Get("p")
	full, err := safeJoin(rel)
	if err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	info, err := os.Stat(full)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	m := lookupMeta(full, info)
	if m.cover == "" {
		http.NotFound(w, r)
		return
	}
	data, err := os.ReadFile(filepath.Join(*cacheDir, m.cover))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", http.DetectContentType(data))
	w.Header().Set("Cache-Control", "max-age=86400")
	w.Write(data)
}

func uploadHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", 405)
		return
	}
	mr, err := r.MultipartReader()
	if err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	var saved []string
	var errs []string
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		name := filepath.Base(part.FileName())
		if name == "" || name == "." || name == "/" {
			continue
		}
		ext := strings.ToLower(filepath.Ext(name))
		if !bookExts[ext] && ext != ".jpg" && ext != ".png" {
			errs = append(errs, name+": unsupported type")
			continue
		}
		dst, err := safeJoin(name)
		if err != nil {
			errs = append(errs, name+": "+err.Error())
			continue
		}
		tmp := dst + ".part"
		f, err := os.Create(tmp)
		if err != nil {
			errs = append(errs, name+": "+err.Error())
			continue
		}
		n, err := io.Copy(f, part)
		f.Close()
		if err != nil {
			os.Remove(tmp)
			errs = append(errs, name+": "+err.Error())
			continue
		}
		if err := os.Rename(tmp, dst); err != nil {
			os.Remove(tmp)
			errs = append(errs, name+": "+err.Error())
			continue
		}
		log.Printf("uploaded %s (%d bytes)", name, n)
		saved = append(saved, name)
	}
	writeJSON(w, map[string]any{"saved": saved, "errors": errs})
}

func deleteHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", 405)
		return
	}
	var req struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	full, err := safeJoin(req.Path)
	if err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	if err := os.Remove(full); err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	os.RemoveAll(full[:len(full)-len(filepath.Ext(full))] + ".sdr")
	writeJSON(w, map[string]any{"ok": true})
}

func statusHandler(w http.ResponseWriter, r *http.Request) {
	var st Status
	if data, err := os.ReadFile("/sys/class/power_supply/bd71827_bat/capacity"); err == nil {
		st.Battery, _ = strconv.Atoi(strings.TrimSpace(string(data)))
	}
	if data, err := os.ReadFile("/sys/class/power_supply/bd71827_bat/status"); err == nil {
		s := strings.TrimSpace(string(data))
		st.Charging = s == "Charging" || s == "Full"
	}
	st.Wifi = lipcGet("com.lab126.wifid", "cmState")
	st.Frontlight = frontlightLevel()
	if addrs, err := net.InterfaceAddrs(); err == nil {
		for _, a := range addrs {
			if ipn, ok := a.(*net.IPNet); ok && !ipn.IP.IsLoopback() && ipn.IP.To4() != nil {
				st.IP = ipn.IP.String()
				break
			}
		}
	}
	var fs syscall.Statfs_t
	if syscall.Statfs(*root, &fs) == nil {
		st.FreeBytes = fs.Bavail * uint64(fs.Bsize)
		st.TotalBytes = fs.Blocks * uint64(fs.Bsize)
	}
	if list, err := listBooks(); err == nil {
		st.BookCount = len(list)
	}
	if data, err := os.ReadFile("/proc/uptime"); err == nil {
		if secs, err := strconv.ParseFloat(strings.Fields(string(data))[0], 64); err == nil {
			st.Uptime = (time.Duration(secs) * time.Second).Round(time.Minute).String()
		}
	}
	st.Version = "1.0"
	writeJSON(w, st)
}

func frontlightLevel() int {
	return atoiSafe(lipcGet("com.lab126.powerd", "flIntensity"))
}

func frontlightHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		writeJSON(w, map[string]any{"level": frontlightLevel()})
		return
	}
	var req struct {
		Level int `json:"level"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	if req.Level < 0 {
		req.Level = 0
	}
	if req.Level > 24 {
		req.Level = 24
	}
	if out, err := run("lipc-set-prop", "com.lab126.powerd", "flIntensity", strconv.Itoa(req.Level)); err != nil {
		http.Error(w, strings.TrimSpace(out+" "+err.Error()), 500)
		return
	}
	writeJSON(w, map[string]any{"level": req.Level})
}

func wifiHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		writeJSON(w, map[string]any{"enabled": lipcGet("com.lab126.wifid", "enable") == "1",
			"state": lipcGet("com.lab126.wifid", "cmState")})
		return
	}
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	v := "0"
	if req.Enabled {
		v = "1"
	}
	if out, err := run("lipc-set-prop", "com.lab126.wifid", "enable", v); err != nil {
		http.Error(w, strings.TrimSpace(out+" "+err.Error()), 500)
		return
	}
	writeJSON(w, map[string]any{"enabled": req.Enabled})
}

func actionHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", 405)
		return
	}
	var req struct {
		Action string `json:"action"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	switch req.Action {
	case "refresh":
		// gc16 waveform + -c is the only flash-free full repaint eips exposes here.
		go run("/usr/sbin/eips", "-c")
		writeJSON(w, map[string]any{"ok": true})
	case "reboot":
		writeJSON(w, map[string]any{"ok": true})
		go func() {
			time.Sleep(300 * time.Millisecond)
			run("/sbin/reboot")
		}()
	case "koreader":
		writeJSON(w, map[string]any{"ok": true})
		go run("/mnt/us/koreader/koreader.sh")
	default:
		http.Error(w, "unknown action", 400)
	}
}

func lipcGet(service, prop string) string {
	out, err := run("lipc-get-prop", service, prop)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(out)
}

func run(name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	done := make(chan struct{})
	var out []byte
	var err error
	go func() {
		out, err = cmd.CombinedOutput()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(4 * time.Second):
		if cmd.Process != nil {
			cmd.Process.Kill()
		}
		return "", errors.New("timed out")
	}
	return string(out), err
}

func atoiSafe(s string) int {
	n, _ := strconv.Atoi(strings.TrimSpace(s))
	return n
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
