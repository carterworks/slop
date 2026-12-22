local DataStorage = require("datastorage")
local Device = require("device")
local lfs = require("libs/libkoreader-lfs")
local logger = require("logger")

local Library = {
    exts = {epub = true, pdf = true, mobi = true, azw3 = true, azw = true,
            txt = true, cbz = true, fb2 = true, kfx = true},
    cache_dir = "/mnt/us/.kweb/covers",
    root = "/mnt/us/documents",
}

local meta_cache = {}
local SEQ = 0

local function shell_quote(s)
    return "'" .. tostring(s):gsub("'", "'\\''") .. "'"
end

local function trim(s)
    return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function unescape(s)
    s = s:gsub("&lt;", "<"):gsub("&gt;", ">"):gsub("&quot;", '"')
         :gsub("&apos;", "'"):gsub("&#(%d+);", function(d)
            return string.char(tonumber(d) % 256)
         end)
    return s:gsub("&amp;", "&")
end

local function url_unescape(s)
    return (s:gsub("%%(%x%x)", function(hex) return string.char(tonumber(hex, 16)) end))
end

local function dirname(p)
    return (p:match("^(.*)/[^/]*$")) or ""
end

local function hash(s)
    local h = 5381
    for i = 1, #s do h = (h * 33 + s:byte(i)) % 4294967296 end
    return string.format("%08x", h)
end

-- Kindles have unzip; KOReader exposes no Lua zip reader for epub internals.
local function unzip_entry(book, entry)
    local tmp = string.format("/tmp/kweb-%d-%d", os.time(), SEQ)
    SEQ = SEQ + 1
    os.execute(string.format("unzip -p %s %s >%s 2>/dev/null",
        shell_quote(book), shell_quote(entry), shell_quote(tmp)))
    local fd = io.open(tmp, "rb")
    local data = fd and fd:read("*a")
    if fd then fd:close() end
    os.remove(tmp)
    if not data or data == "" then return nil end
    return data
end

local function parse_opf(opf)
    local meta = {}
    meta.title = opf:match("<dc:title[^>]*>(.-)</dc:title>") or opf:match("<title[^>]*>(.-)</title>")
    local authors = {}
    for a in opf:gmatch("<dc:creator[^>]*>(.-)</dc:creator>") do
        a = trim(unescape(a))
        if a ~= "" then authors[#authors + 1] = a end
    end
    meta.author = table.concat(authors, ", ")
    meta.series = opf:match('<meta[^>]-name="calibre:series"[^>]-content="([^"]*)"')
        or opf:match('<meta[^>]-content="([^"]*)"[^>]-name="calibre:series"')
    if meta.title then meta.title = trim(unescape(meta.title)) end
    if meta.series then meta.series = trim(unescape(meta.series)) end

    local cover_id = opf:match('<meta[^>]-name="cover"[^>]-content="([^"]*)"')
        or opf:match('<meta[^>]-content="([^"]*)"[^>]-name="cover"')
    for tag in opf:gmatch("<item%s[^>]->") do
        local id = tag:match('id="([^"]*)"')
        local href = tag:match('href="([^"]*)"')
        local props = tag:match('properties="([^"]*)"') or ""
        if href and ((cover_id and id == cover_id) or props:find("cover%-image")) then
            meta.cover_href = href
            break
        end
    end
    return meta
end

function Library:read_epub_meta(full)
    local container = unzip_entry(full, "META-INF/container.xml")
    if not container then return nil end
    local opf_path = container:match('full%-path="([^"]+)"')
    if not opf_path then return nil end
    opf_path = url_unescape(opf_path)
    local opf = unzip_entry(full, opf_path)
    if not opf then return nil end
    local meta = parse_opf(opf)
    meta.opf_dir = dirname(opf_path)
    return meta
end

function Library:cover_file(full, rel, meta)
    if not meta or not meta.cover_href then return nil end
    local href = url_unescape(meta.cover_href)
    local entry = meta.opf_dir ~= "" and (meta.opf_dir .. "/" .. href) or href
    local ext = (href:match("%.([%w]+)$") or "jpg"):lower()
    local name = hash(rel) .. "." .. ext
    local out = self.cache_dir .. "/" .. name
    if not lfs.attributes(out) then
        local data = unzip_entry(full, entry)
        if not data then return nil end
        os.execute("mkdir -p " .. shell_quote(self.cache_dir))
        local fd = io.open(out, "wb")
        if not fd then return nil end
        fd:write(data)
        fd:close()
    end
    return name
end

-- KFX (no readable metadata) falls back to the file name, which carries the
-- content id: "_B0C738F623" for store books, a 32-char hex id otherwise. Calibre's
-- per-author folders also name files "author - Title_ Subtitle".
local function clean_title(name)
    local title = name:gsub("%.[^.]+$", "")
    title = title:gsub("_([%w]+)$", function(id)
        if #id == 32 or id:match("^B0") then return "" end
        return "_" .. id
    end)
    title = title:gsub("^%-%s+", "")
    return (title:gsub("_%s", ": "))
end

local function junk(name)
    return name:match("^cvm_") or name:find("_crash_", 1, true)
        or name:match("^Indexer_Dump") or name:match("^My Clippings")
end

local function describe(entry)
    if junk(entry) then return nil end
    local ext = entry:match("%.([%w]+)$")
    ext = ext and ext:lower()
    if not ext or not Library.exts[ext] then return nil end
    return ext
end

function Library:walk(visit)
    local function step(dir, depth, prefix)
        if depth > 3 then return end
        local ok, iter, state = pcall(lfs.dir, dir)
        if not ok then return end
        for name in iter, state do
            if name ~= "." and name ~= ".." and name:sub(1, 1) ~= "." then
                local full = dir .. "/" .. name
                local attr = lfs.attributes(full)
                if attr and attr.mode == "directory" then
                    if not name:match("%.sdr$") and name ~= "dictionaries" then
                        step(full, depth + 1, prefix .. name .. "/")
                    end
                elseif attr and attr.mode == "file" then
                    local ext = describe(name)
                    if ext then visit(full, name, prefix .. name, attr, ext) end
                end
            end
        end
    end
    step(self.root, 1, "")
end

function Library:scan()
    local out = {}
    self:walk(function(full, name, rel, attr, ext)
        local cached = meta_cache[rel]
        if not cached or cached.mod ~= attr.modification or cached.size ~= attr.size then
            cached = {size = attr.size, mod = attr.modification}
            if ext == "epub" then
                local ok, meta = pcall(self.read_epub_meta, self, full)
                if ok and meta then
                    cached.title = meta.title
                    cached.author = meta.author
                    cached.series = meta.series
                    local ok2, cover = pcall(self.cover_file, self, full, rel, meta)
                    if ok2 then cached.cover = cover end
                else
                    logger.warn("kweb: epub metadata failed for", rel, meta)
                end
            end
            meta_cache[rel] = cached
        end
        out[#out + 1] = {
            path = rel,
            name = name,
            title = cached.title or clean_title(name),
            author = cached.author or "",
            series = cached.series or "",
            format = ext,
            size = attr.size,
            cover = cached.cover or nil,
        }
    end)

    local function key(b)
        return ((b.author ~= "" and (b.author .. " · ") or "") .. b.title):lower()
    end
    table.sort(out, function(a, b) return key(a) < key(b) end)
    self.book_count = #out
    return out
end

function Library:count()
    if self.book_count == nil then
        local n = 0
        self:walk(function() n = n + 1 end)
        self.book_count = n
    end
    return self.book_count
end

function Library:cover_bytes(cover_name)
    if not cover_name or cover_name:find("[^%w%.]") then return nil end
    local fd = io.open(self.cache_dir .. "/" .. cover_name, "rb")
    if not fd then return nil end
    local data = fd:read("*a")
    fd:close()
    local ext = cover_name:match("%.([%w]+)$"):lower()
    local ctype = ({jpg = "image/jpeg", jpeg = "image/jpeg", png = "image/png",
                    gif = "image/gif", webp = "image/webp"})[ext] or "application/octet-stream"
    return data, ctype
end

function Library:full_path(rel)
    if not rel or rel == "" or rel:find("%.%.") or rel:sub(1, 1) == "/" then return nil end
    return self.root .. "/" .. rel
end

function Library:forget(rel)
    meta_cache[rel] = nil
    self.book_count = nil
end

function Library:init()
    self.book_count = nil
    -- KWEB_* let the plugin run outside a Kindle, see dev/run-local.sh
    local root = os.getenv("KWEB_LIBRARY")
    if root then
        self.root = root
    elseif lfs.attributes("/mnt/us/documents") then
        self.root = "/mnt/us/documents"
    else
        self.root = DataStorage:getDataDir()
    end
    local cache = os.getenv("KWEB_CACHE")
    if cache then
        self.cache_dir = cache
    elseif Device:isKindle() then
        self.cache_dir = "/mnt/us/.kweb/covers"
    else
        self.cache_dir = DataStorage:getDataDir() .. "/kweb-covers"
    end
    os.execute("mkdir -p " .. shell_quote(self.cache_dir))
end

return Library
