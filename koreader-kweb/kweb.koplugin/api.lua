local Device = require("device")
local NetworkMgr = require("ui/network/manager")
local UIManager = require("ui/uimanager")
local json = require("json")
local logger = require("logger")
local socket = require("socket")

local Api = {}

local function url_decode(s)
    s = s:gsub("+", " ")
    return (s:gsub("%%(%x%x)", function(hex) return string.char(tonumber(hex, 16)) end))
end

local function query_params(query)
    local params = {}
    for pair in (query or ""):gmatch("[^&]+") do
        local key, value = pair:match("^([^=]+)=(.*)$")
        if key then params[url_decode(key)] = url_decode(value) end
    end
    return params
end

local function json_body(req)
    if not req.body or req.body == "" then return {} end
    local ok, decoded = pcall(json.decode, req.body)
    if not ok or type(decoded) ~= "table" then return nil end
    return decoded
end

-- Content-Disposition parts, binary safe: plain finds, never patterns. The body
-- may be a string or a socket reader (large uploads), so parts are consumed as
-- they arrive and written straight to disk instead of being collected.
local function body_reader(req)
    if req.body_reader then return req.body_reader end
    local body, pos = req.body or "", 1
    return function(n)
        if pos > #body then return nil end
        local data = body:sub(pos, pos + n - 1)
        pos = pos + n
        return data
    end
end

local function stream_multipart(req, boundary, on_file)
    local read = body_reader(req)
    local delim = "\r\n--" .. boundary
    local buf = "\r\n" -- the first boundary has no leading CRLF
    local write, finish
    local state = "preamble"

    local function fill()
        local data = read(64 * 1024)
        if not data then return false end
        buf = buf .. data
        return true
    end

    local function close_part(complete)
        if finish then finish(complete) end
        write, finish = nil, nil
    end

    while true do
        if state == "data" then
            local pos = buf:find(delim, 1, true)
            if pos then
                if write then write(buf:sub(1, pos - 1)) end
                close_part(true)
                buf = buf:sub(pos + #delim)
                state = "boundary"
            else
                local keep = #delim - 1
                if #buf > keep then
                    local cut = #buf - keep
                    if write then write(buf:sub(1, cut)) end
                    buf = buf:sub(cut + 1)
                end
                if not fill() then
                    close_part(false)
                    return false, "truncated part"
                end
            end
        elseif state == "preamble" then
            local pos = buf:find(delim, 1, true)
            if pos then
                buf = buf:sub(pos + #delim)
                state = "boundary"
            else
                local keep = #delim - 1
                if #buf > keep then buf = buf:sub(#buf - keep + 1) end
                if not fill() then return true end
            end
        elseif state == "boundary" then
            while #buf < 2 do
                if not fill() then return true end
            end
            if buf:sub(1, 2) == "--" then return true end
            if buf:sub(1, 2) ~= "\r\n" then return false, "bad boundary" end
            buf = buf:sub(3)
            state = "headers"
        else
            local stop = buf:find("\r\n\r\n", 1, true)
            if stop then
                local headers = buf:sub(1, stop - 1)
                buf = buf:sub(stop + 4)
                local filename = headers:match('filename="([^"]*)"')
                if filename then write, finish = on_file(filename) end
                state = "data"
            else
                if #buf > 32 * 1024 then return false, "headers too large" end
                if not fill() then return false, "truncated headers" end
            end
        end
    end
end

-- One UDP socket per status poll is cheap, but the UI polls every 20s for as
-- long as the server runs. A minute-old address is accurate enough.
local ip_cache = { at = 0, value = nil }

local function local_ip()
    local now = os.time()
    if ip_cache.value and now - ip_cache.at < 60 then return ip_cache.value end
    local udp = socket.udp()
    if not udp then return nil end
    udp:setpeername("10.255.255.255", 80)
    local ip = udp:getsockname()
    udp:close()
    if ip then ip_cache = { at = now, value = ip } end
    return ip
end

-- The plugin lives inside KOReader's process, so its own allocations and the
-- process RSS are what the device has to fit. Report both: the Lua heap shows
-- leaks and the RSS shows allocator retention. statm is ~40 bytes, status is
-- several kB, and status may be polled for the life of the process.
local function memory()
    local lua_kb = math.floor(collectgarbage("count"))
    local fd = io.open("/proc/self/statm", "r")
    if not fd then return { lua_kb = lua_kb } end
    local text = fd:read("*l")
    fd:close()
    local resident = text and tonumber(text:match("^%d+%s+(%d+)"))
    -- statm counts pages; Kindle/Kobo Linux uses 4 kB pages.
    return { lua_kb = lua_kb, rss_kb = resident and resident * 4 or nil }
end

function Api:new(o)
    o = o or {}
    setmetatable(o, self)
    self.__index = self
    return o
end

function Api:respond_json(value)
    local ok, encoded = pcall(json.encode, value)
    if not ok then
        logger.warn("kweb: json encode failed", encoded)
        return 500, "text/plain; charset=utf-8", "json encode failed"
    end
    return 200, "application/json", encoded
end

function Api:dispatch(req)
    local plugin = self.shared.plugin
    local path = req.path

    if path == "/" or path == "/index.html" then
        return 200, "text/html; charset=utf-8", plugin:page()
    end

    if path == "/api/books" then
        local books = self.library:scan()
        if #books == 0 then return 200, "application/json", "[]" end
        return self:respond_json(books)
    end

    if path == "/api/cover" then
        local params = query_params(req.query)
        local data, ctype = self.library:cover_bytes(params.c)
        if not data then return 404, "text/plain", "no cover" end
        return 200, ctype, data
    end

    if path == "/api/status" then
        return self:respond_json(self:status())
    end

    if path == "/api/settings" then
        if req.method == "POST" then
            local body = json_body(req)
            if not body then return 400, "text/plain", "bad json" end
            local ok, err = self.settings:set(plugin.ui, body.key, body.value)
            if not ok then return 400, "text/plain", tostring(err) end
            return self:respond_json({ok = true, items = self.settings:snapshot(plugin.ui)})
        end
        return self:respond_json({items = self.settings:snapshot(plugin.ui)})
    end

    if path == "/api/upload" then
        if req.method ~= "POST" then return 405, "text/plain", "POST only" end
        local boundary = req.headers["content-type"]
            and req.headers["content-type"]:match("boundary=(.+)$")
        if not boundary then return 400, "text/plain", "no multipart boundary" end
        local saved, errors = {}, {}
        local ok, err = stream_multipart(req, boundary, function(filename)
            local name = filename:gsub("^.*[/\\]", "")
            local ext = (name:match("%.([%w]+)$") or ""):lower()
            if name == "" then return nil end
            if not self.library.exts[ext] then
                errors[#errors + 1] = name .. ": unsupported type"
                return nil
            end
            local dest = self.library.root .. "/" .. name
            local fd = io.open(dest .. ".part", "wb")
            if not fd then
                errors[#errors + 1] = name .. ": cannot write"
                return nil
            end
            local failed = false
            return function(data)
                       if failed or not fd then return end
                       if not fd:write(data) then
                           failed = true
                           fd:close()
                           fd = nil
                       end
                   end,
                   function(complete)
                       if fd then
                           fd:close()
                           fd = nil
                       end
                       if complete and not failed then
                           os.remove(dest)
                           os.rename(dest .. ".part", dest)
                           self.library:forget(name)
                           saved[#saved + 1] = name
                       else
                           os.remove(dest .. ".part")
                       end
                   end
        end)
        if not ok then
            return 400, "text/plain", "bad multipart body: " .. tostring(err)
        end
        return self:respond_json({saved = saved, errors = #errors > 0 and errors or nil})
    end

    if path == "/api/delete" then
        if req.method ~= "POST" then return 405, "text/plain", "POST only" end
        local body = json_body(req)
        if not body or not body.path then return 400, "text/plain", "bad json" end
        local full = self.library:full_path(body.path)
        if not full then return 400, "text/plain", "bad path" end
        os.remove(full)
        os.execute("rm -rf " .. string.format("%q", (full:gsub("%.[^./]+$", ".sdr"))))
        self.library:forget(body.path)
        return self:respond_json({ok = true})
    end

    if path == "/api/action" then
        if req.method ~= "POST" then return 405, "text/plain", "POST only" end
        local body = json_body(req)
        if not body then return 400, "text/plain", "bad json" end
        return self:action(body.action)
    end

    return 404, "text/plain; charset=utf-8", "not found"
end

function Api:status()
    local status = {}
    local ok, capacity = pcall(function()
        local powerd = Device:getPowerDevice()
        return powerd:getCapacity(), powerd:isCharging()
    end)
    if ok then
        status.battery = capacity
    end
    status.wifi = NetworkMgr:isConnected() and "connected" or "off"
    status.ip = local_ip()
    status.books = self.library:count()
    status.root = self.library.root
    status.memory = memory()
    local version = pcall(function() return require("version").version end)
    status.version = type(version) == "string" and version or nil
    return status
end

function Api:action(name)
    if name == "restart_koreader" then
        UIManager:restartKOReader()
        return self:respond_json({ok = true})
    elseif name == "wifi_on" then
        NetworkMgr:turnOnWifi()
        return self:respond_json({ok = true})
    elseif name == "wifi_off" then
        NetworkMgr:turnOffWifi()
        return self:respond_json({ok = true})
    end
    return 400, "text/plain", "unknown action"
end

return Api
