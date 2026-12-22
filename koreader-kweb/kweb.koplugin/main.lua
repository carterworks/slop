local Device = require("device")
local UIManager = require("ui/uimanager")
local WidgetContainer = require("ui/widget/container/widgetcontainer")
local InfoMessage = require("ui/widget/infomessage")
local QRMessage = require("ui/widget/qrmessage")
local logger = require("logger")
local _ = require("gettext")
local T = require("ffi/util").template

local Server = require("server")

-- Plugins are rebuilt on every document load and reader/file-manager switch,
-- so the socket and its state live here and survive those rebuilds.
local Shared = {
    settings = G_reader_settings:readSetting("kweb", { port = 8080, autostart = true }),
    plugin = nil,
}

-- The Kindle's INPUT chain defaults to DROP; KOReader's own SSH plugin opens
-- its port the same way. /usr/sbin is not on the shell PATH, hence the path.
local IPTABLES = "/usr/sbin/iptables"

local function firewall(port, add)
    if not Device:isKindle() then return end
    local flag = add and "-A" or "-D"
    os.execute(string.format("%s %s INPUT -p tcp --dport %d -m conntrack --ctstate NEW,ESTABLISHED -j ACCEPT",
        IPTABLES, flag, port))
    os.execute(string.format("%s %s OUTPUT -p tcp --sport %d -m conntrack --ctstate ESTABLISHED -j ACCEPT",
        IPTABLES, flag, port))
end

local KWeb = WidgetContainer:extend{
    name = "kweb",
}

local function plugin_dir()
    local source = debug.getinfo(1, "S").source or ""
    return source:match("@(.*)/[^/]+$") or "."
end

-- Dev mode re-reads the request-handling modules on every request, so the local
-- harness (dev/run-local.sh) can iterate without restarting KOReader.
local function dev_mode()
    if os.getenv("KWEB_DEV") == "1" then return true end
    local fd = io.open(plugin_dir() .. "/dev", "r")
    if fd then
        fd:close()
        return true
    end
    return false
end

function KWeb:build_api()
    for _, name in ipairs({ "api", "settings", "library" }) do
        package.loaded[name] = nil
    end
    local Library = require("library")
    Library:init()
    Shared.library = Library
    return require("api"):new{
        library = Library,
        settings = require("settings"),
        shared = Shared,
    }
end

function KWeb:init()
    Shared.plugin = self
    if not Shared.api then
        Shared.api = self:build_api()
    end
    if self.ui and self.ui.menu then
        self.ui.menu:registerToMainMenu(self)
    end
    if Shared.settings.autostart and not Shared.server then
        UIManager:nextTick(function() self:start() end)
    end
end

function KWeb:isRunning()
    return Shared.server ~= nil
end

function KWeb:page()
    if dev_mode() or not Shared.page_html then
        local fd = io.open(plugin_dir() .. "/web/index.html", "rb")
        if not fd then
            return "<h1>kweb: web/index.html missing</h1>"
        end
        Shared.page_html = fd:read("*a")
        fd:close()
    end
    return Shared.page_html
end

function KWeb:start()
    if Shared.server then return true end
    local port = Shared.settings.port or 8080
    local server = Server:new{
        host = "*",
        port = port,
        handler = function(req)
            local api = dev_mode() and self:build_api() or Shared.api
            return api:dispatch(req)
        end,
    }
    local ok, err = server:start()
    if not ok then
        logger.err("kweb: bind failed:", err)
        UIManager:show(InfoMessage:new{
            text = T(_("Web UI could not start on port %1.\n%2"), port, tostring(err)),
        })
        return false, err
    end
    Shared.server = server
    firewall(port, true)
    Shared.mq = UIManager:insertZMQ(server)
    logger.info("kweb: listening on port", port)
    return true
end

function KWeb:stop()
    if Shared.mq then
        UIManager:removeZMQ(Shared.mq)
        Shared.mq = nil
    end
    if Shared.server then
        Shared.server:stop()
        Shared.server = nil
        firewall(Shared.settings.port or 8080, false)
    end
end

function KWeb:url()
    local socket = require("socket")
    local udp = socket.udp()
    local ip
    if udp then
        udp:setpeername("10.255.255.255", 80)
        ip = udp:getsockname()
        udp:close()
    end
    return string.format("http://%s:%d", ip or "<kindle-ip>", Shared.settings.port or 8080)
end

function KWeb:onSuspend() if Shared.server then self:stop() end end
function KWeb:onEnterStandby() if Shared.server then self:stop() end end
function KWeb:onCloseWidget() if Shared.server then self:stop() end end
function KWeb:onExit() if Shared.server then self:stop() end end

function KWeb:onResume()
    if Shared.settings.autostart and not Shared.server then self:start() end
end
KWeb.onLeaveStandby = KWeb.onResume

function KWeb:addToMainMenu(menu_items)
    menu_items.kweb = {
        text = _("Web UI"),
        sorting_hint = "more_tools",
        sub_item_table = {
            {
                text_func = function()
                    return self:isRunning() and _("Stop web UI") or _("Start web UI")
                end,
                keep_menu_open = true,
                callback = function(touchmenu_instance)
                    if self:isRunning() then
                        Shared.settings.autostart = nil
                        self:stop()
                    else
                        Shared.settings.autostart = true
                        self:start()
                    end
                    G_reader_settings:saveSetting("kweb", Shared.settings)
                    G_reader_settings:flush()
                    if touchmenu_instance then touchmenu_instance:updateItems() end
                end,
            },
            {
                text_func = function()
                    return self:isRunning() and self:url() or _("Not running")
                end,
                enabled_func = function() return self:isRunning() end,
            },
            {
                text = _("Show QR code"),
                enabled_func = function() return self:isRunning() end,
                callback = function()
                    UIManager:show(QRMessage:new{
                        text = self:url(),
                        width = Device.screen:getWidth(),
                        height = Device.screen:getHeight(),
                    })
                end,
            },
            {
                text = _("Start with KOReader"),
                checked_func = function() return Shared.settings.autostart == true end,
                callback = function()
                    Shared.settings.autostart = not Shared.settings.autostart or nil
                    G_reader_settings:saveSetting("kweb", Shared.settings)
                    G_reader_settings:flush()
                end,
            },
            {
                text_func = function()
                    return T(_("Port: %1"), Shared.settings.port or 8080)
                end,
                keep_menu_open = true,
                callback = function(touchmenu_instance)
                    local InputDialog = require("ui/widget/inputdialog")
                    local dialog
                    dialog = InputDialog:new{
                        title = _("Web UI port"),
                        input = tostring(Shared.settings.port or 8080),
                        input_type = "number",
                        buttons = {{
                            {
                                text = _("Cancel"),
                                id = "close",
                                callback = function() UIManager:close(dialog) end,
                            },
                            {
                                text = _("OK"),
                                callback = function()
                                    local port = tonumber(dialog:getInputValue())
                                    UIManager:close(dialog)
                                    if port and port >= 1 and port <= 65535 then
                                        Shared.settings.port = port
                                        G_reader_settings:saveSetting("kweb", Shared.settings)
                                        G_reader_settings:flush()
                                        if self:isRunning() then
                                            self:stop()
                                            self:start()
                                        end
                                    end
                                    if touchmenu_instance then touchmenu_instance:updateItems() end
                                end,
                            },
                        }},
                    }
                    UIManager:show(dialog)
                    dialog:onShowKeyboard()
                end,
            },
            {
                text = _("Books folder: ") .. (Shared.library and Shared.library.root or ""),
                enabled = false,
            },
        },
    }
end

return KWeb
