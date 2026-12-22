-- GBSP's adapter for Cyberpunk 2077, a script that Cyber Engine Tweaks runs. About once a second
-- it writes where V is, what V is tracking and the player's waypoint to live.json in its own
-- folder, the only folder Cyber Engine Tweaks lets a script write to. It only reads the game.

local OUT, TMP = "live.json", "live.json.tmp"
local EVERY = 1
-- LuaJIT has atan2; Lua 5.3 and later take the same arguments in atan.
local atan2 = math.atan2 or math.atan

local function point(v)
	return { x = v.x, y = v.y, z = v.z }
end

local function defined(handle)
	return handle ~= nil and IsDefined(handle)
end

-- text resolves the localisation keys the journal holds, in the game's language and for V's voice.
local function text(s)
	if type(s) ~= "string" then
		return ""
	end
	if s:find("^LocKey#") then
		return GetLocalizedText(s)
	end
	return s
end

local function player()
	-- The main menu has a player of its own, standing at the world's origin.
	if Game.GetSystemRequestsHandler():IsPreGame() then
		return nil
	end
	local p = Game.GetPlayer()
	if not defined(p) then
		return nil
	end
	local at, ahead = p:GetWorldPosition(), p:GetWorldForward()
	local v = point(at)
	-- Degrees clockwise from north, which is +y in the world as on the map.
	v.heading = (math.deg(atan2(ahead.x, ahead.y)) + 360) % 360
	return v
end

local logged = {}

-- part returns read() or, when the game no longer has what it calls, nil and false, and logs that
-- once.
local function part(name, read)
	local ok, v = pcall(read)
	if ok then
		return v, true
	end
	if not logged[name] then
		logged[name] = true
		spdlog.error(name .. ": " .. tostring(v))
	end
	return nil, false
end

local function ancestor(jm, entry, class)
	while defined(entry) and not entry:IsA(class) do
		entry = jm:GetParentEntry(entry)
	end
	return entry
end

-- tracked is the objective the game's HUD shows, with the places its map pins point at.
local function tracked()
	local jm = Game.GetJournalManager()
	local objective = jm:GetTrackedEntry()
	if not defined(objective) or not objective:IsA("gameJournalQuestObjective") then
		return nil
	end
	local out = { objective = text(objective:GetDescription()), targets = {} }
	local quest = ancestor(jm, objective, "gameJournalQuest")
	out.quest = defined(quest) and text(quest:GetTitle(jm)) or ""
	part("counter", function()
		local total = jm:GetObjectiveTotalCounter(objective)
		if total > 0 then
			out.current, out.total = jm:GetObjectiveCurrentCounter(objective), total
		end
	end)
	part("targets", function()
		local hash = jm:GetEntryHash(objective)
		if hash < 0 then
			hash = hash + 2 ^ 32
		end
		local found, places = Game.GetMappinSystem():GetQuestMappinPositionsByObjective(hash)
		if found then
			for _, at in ipairs(places) do
				out.targets[#out.targets + 1] = point(at)
			end
		end
	end)
	return out
end

-- waypoint is the place the player marked on the game's map.
local function waypoint()
	local mappins = Game.GetMappinSystem()
	local pin = mappins:GetMappin(mappins:GetManuallyTrackedMappinID())
	if not defined(pin) then
		return nil
	end
	return point(pin:GetWorldPosition())
end

-- write replaces OUT whole. A rename onto a file that exists fails on Windows, so the old one goes
-- first; the hub keeps serving its last good copy while OUT is missing.
local function write(body)
	local f = io.open(TMP, "w")
	if not f then
		return
	end
	f:write(body)
	f:close()
	if not os.rename(TMP, OUT) then
		os.remove(OUT)
		os.rename(TMP, OUT)
	end
end

local since = EVERY

registerForEvent("onUpdate", function(delta)
	since = since + delta
	if since < EVERY then
		return
	end
	since = 0
	local state, read = {}, false
	state.player, read = part("player", player)
	-- Writing nothing lets the state go stale, which the client shows as the game last seen then;
	-- {"player":null} would claim the game is at its menu.
	if not read then
		return
	end
	-- json.encode writes a table with no keys as [], and leaves out what is nil.
	if not state.player then
		return write('{"player":null}')
	end
	state.tracked = part("tracked", tracked)
	state.waypoint = part("waypoint", waypoint)
	local body = part("encode", function() return json.encode(state) end)
	if body then
		write(body)
	end
end)
