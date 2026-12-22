-- Settings come from two places:
--   * CreOptions / KoptOptions: every reading option, applied with a
--     ConfigChange event that ReaderCoptListener/ReaderKoptListener handle.
--   * Dispatcher's action list: device, screen and general toggles.
-- Both paths are the ones KOReader's own menus use.
local Device = require("device")
local Dispatcher = require("dispatcher")
local Event = require("ui/event")
local UIManager = require("ui/uimanager")
local logger = require("logger")

local Settings = { last_set = {} }

local RECENT_WRITE_SECONDS = 30

local GROUPS = {
    copt = "Text layout",
    kopt = "PDF / page",
}

local function text(value)
    if type(value) == "boolean" then return value and "on" or "off" end
    if type(value) == "table" then
        local parts = {}
        for i, v in ipairs(value) do parts[i] = text(v) end
        return table.concat(parts, ", ")
    end
    return tostring(value)
end

-- Only cre/kopt options KOReader will actually act on are worth listing.
local function option_pages(module)
    local ok, mod = pcall(require, module)
    if not ok or type(mod) ~= "table" then return nil end
    return mod
end

local function values_of(option)
    if option.values and #option.values > 0 then return option.values end
    if option.args and #option.args > 0 then return option.args end
end

local function labels_of(option, values)
    local labels = option.toggle or option.labels
    if type(labels) ~= "table" then return nil end
    if #labels ~= #values then return nil end
    return labels
end

local function describe_option(option, prefix, group)
    if type(option) ~= "table" or not option.name then return nil end
    if option.show == false then return nil end
    local label = option.name_text or option.alt_name_text
    if type(label) ~= "string" then label = option.name end

    local item = {
        key = prefix .. "_" .. option.name,
        option = option.name,
        prefix = prefix,
        label = label,
        group = group,
    }

    local more = option.more_options_param
    if type(more) == "table" and more.value_min and more.value_max then
        item.kind = "number"
        item.min = more.value_min
        item.max = more.value_max
        item.step = more.value_step or 1
        item.unit = more.unit
        item.default = option.default_value
    else
        local values = values_of(option)
        if not values then return nil end
        local labels = labels_of(option, values)
        item.kind = "select"
        item.options = {}
        for i, value in ipairs(values) do
            item.options[#item.options + 1] = {
                value = value,
                label = labels and labels[i] or text(value),
            }
        end
        item.default = option.default_value
    end
    return item
end

local function add_options(items, seen, module, prefix, ui)
    local pages = option_pages(module)
    if not pages then return end
    for _, page in ipairs(pages) do
        if type(page) == "table" and type(page.options) == "table" then
            for _, option in ipairs(page.options) do
                local item = describe_option(option, prefix, GROUPS[prefix])
                if item and not seen[item.key] then
                    seen[item.key] = true
                    item.value = Settings:current(ui, item)
                    items[#items + 1] = item
                end
            end
        end
    end
end

-- Dispatcher's action list is a local of dispatcher.lua; upvalues are the only
-- way to enumerate every registered action, including plugin-provided ones.
local function settings_list()
    local key = Dispatcher.execute
    if not key then return nil end
    for i = 1, 64 do
        local name, value = debug.getupvalue(key, i)
        if not name then break end
        if name == "settingsList" then return value end
    end
end

local function group_of(action)
    if action.screen then return "Screen" end
    if action.device then return "Device" end
    if action.general then return "General" end
    return "Other"
end

-- Actions whose value lives somewhere other than the settings files.
local READ_OVERRIDES = {
    set_night_mode = function() return G_reader_settings:isTrue("night_mode") end,
    set_reverse_sorting = function() return G_reader_settings:isTrue("reverse_collate") end,
    set_mixed_sorting = function() return G_reader_settings:isTrue("collate_mixed") end,
    set_inverse_reading_order = function() return G_reader_settings:isTrue("inverse_reading_order") end,
    enable_statistics = function()
        local statistics = G_reader_settings:readSetting("statistics")
        return type(statistics) == "table" and statistics.is_enabled or false
    end,
    set_frontlight = function()
        if Device:hasFrontlight() then return Device:getPowerDevice():frontlightIntensity() end
    end,
    set_frontlight_warmth = function()
        if Device:hasNaturalLight() then return Device:getPowerDevice():getFrontlightWarmth() end
    end,
}

local function describe_action(key, action)
    local category = action.category
    local item = {
        key = key,
        action = key,
        label = action.title or key,
        group = group_of(action),
    }
    if category == "absolutenumber" then
        if action.min == nil or action.max == nil then return nil end
        item.kind = "number"
        item.min = action.min
        item.max = action.max
        item.step = action.step or 1
        item.unit = action.unit
        item.default = action.default
    elseif category == "string" or category == "configurable" then
        local values = action.args
        if not values and action.configurable then values = action.configurable.values end
        if not values or #values == 0 then return nil end
        local labels = action.toggle
        item.kind = "select"
        item.options = {}
        for i, value in ipairs(values) do
            item.options[#item.options + 1] = {
                value = value,
                label = labels and labels[i] or text(value),
            }
        end
    else
        return nil
    end
    return item
end

local function add_actions(items, seen, ui)
    local list = settings_list()
    if not list then
        logger.warn("kweb: could not introspect dispatcher")
        return
    end
    for key, action in pairs(list) do
        -- dispatcher also carries entries mirroring cre/kopt options; the option
        -- version has the real label and value list, so keep that one
        if type(action) == "table" and action.condition ~= false
                and not seen[key] and not seen["copt_" .. key] then
            local item = describe_action(key, action)
            if item then
                seen[key] = true
                item.value = Settings:current(ui, item)
                items[#items + 1] = item
            end
        end
    end
end

function Settings:doc_settings(ui)
    if ui and ui.doc_settings then return ui.doc_settings end
    local ok, ReaderUI = pcall(require, "apps/reader/readerui")
    if ok and ReaderUI.instance then return ReaderUI.instance.doc_settings end
end

local function storages(item)
    if item.prefix then return { item.prefix .. "_" .. item.option } end
    if item.key:sub(1, 5) == "kopt_" then return { item.key } end
    -- cre actions keep the module prefix in the sidecar, without it elsewhere
    return { "copt_" .. item.key, item.key }
end

function Settings:current(ui, item)
    local recent = item.key and self.last_set[item.key]
    if recent and os.time() - recent.at < RECENT_WRITE_SECONDS then
        return recent.value
    end
    local override = READ_OVERRIDES[item.key]
    if override then
        local ok, value = pcall(override)
        if ok and value ~= nil then return value end
    end
    local doc_settings = self:doc_settings(ui)
    for _, storage in ipairs(storages(item)) do
        if doc_settings then
            local value = doc_settings:readSetting(storage)
            if value ~= nil then return value end
        end
        local value = G_reader_settings:readSetting(storage)
        if value ~= nil then return value end
    end
    return item.default
end

function Settings:snapshot(ui)
    local items, seen = {}, {}
    add_options(items, seen, "ui/data/creoptions", "copt", ui)
    add_options(items, seen, "ui/data/koptoptions", "kopt", ui)
    add_actions(items, seen, ui)

    -- some options share a label (font_size and font_fine_tune are both "Font Size")
    local counts = {}
    for _, item in ipairs(items) do
        local signature = item.group .. "|" .. item.label:lower()
        counts[signature] = (counts[signature] or 0) + 1
    end
    for _, item in ipairs(items) do
        if counts[item.group .. "|" .. item.label:lower()] > 1 then
            item.label = string.format("%s (%s)", item.label, item.key)
        end
    end

    table.sort(items, function(a, b)
        if a.group ~= b.group then return a.group < b.group end
        return a.label:lower() < b.label:lower()
    end)
    return items
end

local function match_option_value(item, value)
    for _, option in ipairs(item.options or {}) do
        if tostring(option.value) == tostring(value) then return option.value end
    end
end

function Settings:set(ui, key, value)
    local list_key
    for _, item in ipairs(self:snapshot(ui)) do
        if item.key == key then
            list_key = item
            break
        end
    end
    if not list_key then return false, "unknown setting: " .. tostring(key) end

    if list_key.kind == "number" then
        value = tonumber(value)
        if not value then return false, "not a number" end
        if list_key.min and value < list_key.min then value = list_key.min end
        if list_key.max and value > list_key.max then value = list_key.max end
    else
        local matched = match_option_value(list_key, value)
        if matched == nil then return false, "not an allowed value" end
        value = matched
    end

    local ok, err = pcall(function()
        if list_key.option then
            local event = Event:new("ConfigChange", list_key.option, value)
            local reader = self:doc_settings(ui)
            if reader and ui and ui.handleEvent then
                ui:handleEvent(event)
            else
                UIManager:sendEvent(event)
            end
        else
            Dispatcher:execute({ [key] = value })
        end
    end)
    if not ok then
        logger.warn("kweb: apply failed:", err)
        return false, tostring(err)
    end

    self.last_set[key] = { value = value, at = os.time() }
    -- Reading options are per-document. ConfigChange queues its own save, which
    -- lands later, so record it now or an immediate read-back shows the old value.
    if list_key.prefix then
        local storage = list_key.prefix .. "_" .. list_key.option
        local doc_settings = self:doc_settings(ui)
        if doc_settings then doc_settings:saveSetting(storage, value) end
        G_reader_settings:saveSetting(storage, value)
        G_reader_settings:flush()
    end
    return true
end

return Settings
