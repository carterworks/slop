-- Minimal HTTP/1.0 server, driven by UIManager:insertZMQ() so it never blocks
-- the reader between requests. One connection at a time, closed after each.
local socket = require("socket")
local logger = require("logger")

local Server = {
    host = "*",
    port = 8080,
    max_body = 64 * 1024 * 1024,
}

-- Bodies over this size are exposed as a reader instead of being held whole in
-- Lua memory. Uploads are the reason: a book several MB long would otherwise
-- cost a multiple of its size in strings (body, concat, part) at once.
local STREAM_OVER = 1024 * 1024
local READ_CHUNK = 64 * 1024

local REASONS = {
    [200] = "OK", [204] = "No Content", [400] = "Bad Request",
    [403] = "Forbidden", [404] = "Not Found", [405] = "Method Not Allowed",
    [411] = "Length Required", [413] = "Payload Too Large",
    [500] = "Internal Server Error",
}

function Server:new(o)
    o = o or {}
    setmetatable(o, self)
    self.__index = self
    return o
end

function Server:start()
    local srv, err = socket.bind(self.host, self.port)
    if not srv then return false, err end
    srv:settimeout(0.01)
    self.socket = srv
    return true
end

function Server:stop()
    if self.socket then
        self.socket:close()
        self.socket = nil
    end
end

function Server:waitEvent()
    local client = self.socket:accept()
    if not client then return end
    local ok, err = pcall(self.serve, self, client)
    if not ok then logger.err("kweb: request failed:", err) end
    client:close()
end

function Server:serve(client)
    local req, err = self:readRequest(client)
    if not req then
        client:settimeout(2)
        self:respond(client, 400, "text/plain; charset=utf-8", "bad request: " .. tostring(err))
        return
    end
    local ok, status, ctype, body = pcall(self.handler, req)
    -- LuaJIT lets the heap grow to twice its live size before collecting, and
    -- the allocator keeps those pages. A request can allocate a whole book
    -- list, so collect once it is done: the response string stays live, the
    -- scan tables do not. This is what keeps RSS flat under repeated polls.
    collectgarbage("collect")
    if not ok then
        logger.err("kweb: handler error:", status)
        status, ctype, body = 500, "text/plain; charset=utf-8", tostring(status)
    end
    client:settimeout(10)
    self:respond(client, status, ctype, body)
end

function Server:readRequest(client)
    client:settimeout(5)
    local line = client:receive("*l")
    if not line then return nil, "no request line" end
    local method, target = line:match("^(%u+)%s+(%S+)")
    if not method then return nil, "malformed request line" end

    local headers = {}
    while true do
        local h = client:receive("*l")
        if h == nil then return nil, "truncated headers" end
        if h == "" then break end
        local key, value = h:match("^([^:%s]+):%s*(.-)%s*$")
        if key then headers[key:lower()] = value end
    end

    local path, query = target, ""
    local mark = target:find("?", 1, true)
    if mark then
        path, query = target:sub(1, mark - 1), target:sub(mark + 1)
    end

    local body = ""
    local body_reader
    local length = tonumber(headers["content-length"])
    if length and length > 0 then
        if length > self.max_body then return nil, "body too large" end
        -- Only uploads can be large; anything else is a malformed client and
        -- must not be left unread on the socket.
        if length > STREAM_OVER and path ~= "/api/upload" then
            return nil, "body too large"
        end
        client:settimeout(30)
        if length > STREAM_OVER then
            local remaining = length
            body_reader = function(n)
                n = math.min(n or READ_CHUNK, remaining)
                if n <= 0 then return nil end
                local chunk, rerr, partial = client:receive(n)
                local data = chunk or partial
                if not data or #data == 0 then return nil, rerr or "truncated body" end
                remaining = remaining - #data
                return data
            end
        else
            local chunks, got = {}, 0
            while got < length do
                local chunk, rerr, partial = client:receive(math.min(READ_CHUNK, length - got))
                local data = chunk or partial
                if not data or #data == 0 then return nil, rerr or "truncated body" end
                chunks[#chunks + 1] = data
                got = got + #data
            end
            body = table.concat(chunks)
        end
    elseif headers["transfer-encoding"] then
        return nil, "chunked bodies unsupported"
    end

    return {method = method, path = path, query = query, headers = headers,
            body = body, body_reader = body_reader}
end

function Server:respond(client, status, ctype, body)
    body = body or ""
    local head = table.concat({
        string.format("HTTP/1.0 %d %s", status, REASONS[status] or "Unknown"),
        "Content-Type: " .. (ctype or "application/octet-stream"),
        "Content-Length: " .. #body,
        "Cache-Control: no-store",
        "Connection: close",
        "",
    }, "\r\n")
    client:send(head .. "\r\n")
    if #body > 0 then client:send(body) end
end

return Server
