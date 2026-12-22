-- GBSP's adapter for Noita. Once a second it writes the run in progress to mods/gbsp/live.json,
-- relative to the game's folder, which is the game's working directory. It needs the game's
-- unsafe mods allowed, for io and os; it changes nothing in the game.

dofile_once("data/scripts/gun/gun_actions.lua")
dofile_once("data/scripts/perks/perk_list.lua")

local OUT = "mods/gbsp/live.json"
local EVERY = 60

local spells_by_id = {}
for _, a in ipairs(actions or {}) do
	spells_by_id[a.id] = a
end

local perks_by_id = {}
for _, p in ipairs(perk_list or {}) do
	perks_by_id[p.id] = p
end

-- NEARBY is how far from the player offers are listed: about the width of the shop and perk altars between levels.
local NEARBY = 300

local function text(key)
	if type(key) ~= "string" or key == "" then
		return ""
	end
	return GameTextGetTranslatedOrNot(key)
end

-- place names where the player is; the game names a place with no biome by a word that is not a
-- translation key, which reads as no place.
local function place(x, y)
	local key = BiomeMapGetName(x, y)
	if type(key) ~= "string" or key:sub(1, 1) ~= "$" then
		return ""
	end
	return text(key)
end

local function encode(v, out)
	local t = type(v)
	if t == "table" then
		if v[1] ~= nil or next(v) == nil and getmetatable(v) == "array" then
			out[#out + 1] = "["
			for i, item in ipairs(v) do
				if i > 1 then out[#out + 1] = "," end
				encode(item, out)
			end
			out[#out + 1] = "]"
		else
			out[#out + 1] = "{"
			local first = true
			for k, item in pairs(v) do
				if not first then out[#out + 1] = "," end
				first = false
				encode(tostring(k), out)
				out[#out + 1] = ":"
				encode(item, out)
			end
			out[#out + 1] = "}"
		end
	elseif t == "string" then
		out[#out + 1] = '"' .. v:gsub('[%c"\\]', function(c)
			return string.format("\\u%04x", c:byte())
		end) .. '"'
	elseif t == "number" then
		if v ~= v or v == math.huge or v == -math.huge then
			out[#out + 1] = "null"
		elseif v == math.floor(v) and math.abs(v) < 2^53 then
			out[#out + 1] = string.format("%.0f", v)
		else
			out[#out + 1] = string.format("%.10g", v)
		end
	elseif t == "boolean" then
		out[#out + 1] = tostring(v)
	else
		out[#out + 1] = "null"
	end
end

-- list marks a table that is encoded as a JSON array even when empty.
local function list()
	return setmetatable({}, { __metatable = "array" })
end

local function child_named(entity, name)
	for _, c in ipairs(EntityGetAllChildren(entity) or {}) do
		if EntityGetName(c) == name then
			return c
		end
	end
end

local function spell_of(item)
	local action = EntityGetFirstComponentIncludingDisabled(item, "ItemActionComponent")
	if not action then
		return nil
	end
	local id = ComponentGetValue2(action, "action_id")
	local data = spells_by_id[id] or {}
	local spell = { id = id, name = text(data.name), mana = data.mana, uses = -1, slot = 0, alwaysCast = false }
	local comp = EntityGetFirstComponentIncludingDisabled(item, "ItemComponent")
	if comp then
		spell.uses = ComponentGetValue2(comp, "uses_remaining")
		spell.slot = ComponentGetValue2(comp, "inventory_slot")
		spell.alwaysCast = ComponentGetValue2(comp, "permanently_attached")
	end
	return spell
end

local function wand_of(item, ability, active)
	local function gun(field) return ComponentObjectGetValue2(ability, "gun_config", field) end
	local function cast(field) return ComponentObjectGetValue2(ability, "gunaction_config", field) end
	local wand = {
		name = text(ComponentGetValue2(ability, "ui_name")),
		active = active,
		shuffle = gun("shuffle_deck_when_empty"),
		spellsPerCast = gun("actions_per_round"),
		castDelay = cast("fire_rate_wait"),
		rechargeTime = gun("reload_time"),
		mana = ComponentGetValue2(ability, "mana"),
		manaMax = ComponentGetValue2(ability, "mana_max"),
		manaChargeSpeed = ComponentGetValue2(ability, "mana_charge_speed"),
		capacity = gun("deck_capacity"),
		spread = cast("spread_degrees"),
		speed = cast("speed_multiplier"),
		spells = list(),
	}
	for _, c in ipairs(EntityGetAllChildren(item) or {}) do
		local spell = spell_of(c)
		if spell then
			wand.spells[#wand.spells + 1] = spell
		end
	end
	table.sort(wand.spells, function(a, b) return a.slot < b.slot end)
	return wand
end

local function item_of(item)
	local comp = EntityGetFirstComponentIncludingDisabled(item, "ItemComponent")
	local thing = { name = comp and text(ComponentGetValue2(comp, "item_name")) or "", materials = list() }
	local sucker = EntityGetFirstComponentIncludingDisabled(item, "MaterialSuckerComponent")
	if sucker then
		thing.capacity = ComponentGetValue2(sucker, "barrel_size")
	end
	local inventory = EntityGetFirstComponentIncludingDisabled(item, "MaterialInventoryComponent")
	if inventory then
		for i, amount in ipairs(ComponentGetValue2(inventory, "count_per_material_type") or {}) do
			if amount > 0 then
				thing.materials[#thing.materials + 1] = { name = text(CellFactory_GetUIName(i - 1)), amount = amount }
			end
		end
		table.sort(thing.materials, function(a, b) return a.amount > b.amount end)
	end
	return thing
end

local function perk_of(id)
	local data = perks_by_id[id] or {}
	return { id = id, name = text(data.ui_name), description = text(data.ui_description) }
end

-- nearby lists what the player could take here: the perks on offer, which hold their id in a
-- storage component as the game's perk pickup reads it, and anything with a price.
local function nearby(x, y)
	local offers = { perks = list(), forSale = list() }
	for _, e in ipairs(EntityGetInRadiusWithTag(x, y, NEARBY, "item_perk") or {}) do
		local storage = EntityGetFirstComponentIncludingDisabled(e, "VariableStorageComponent")
		if storage then
			offers.perks[#offers.perks + 1] = perk_of(ComponentGetValue2(storage, "value_string"))
		end
	end
	for _, e in ipairs(EntityGetInRadius(x, y, NEARBY) or {}) do
		local cost = EntityGetParent(e) == 0 and EntityGetFirstComponent(e, "ItemCostComponent")
		if cost then
			local offer = { price = ComponentGetValue2(cost, "cost") }
			-- Flasks have an AbilityComponent too; only wands carry the tag.
			local ability = EntityGetFirstComponentIncludingDisabled(e, "AbilityComponent")
			if ability and EntityHasTag(e, "wand") then
				offer.wand = wand_of(e, ability, false)
			else
				offer.spell = spell_of(e)
			end
			if offer.wand or offer.spell then
				offers.forSale[#offers.forSale + 1] = offer
			end
		end
	end
	return offers
end

local function player_state(player)
	local x, y = EntityGetTransform(player)
	local state = { x = x, y = y, biome = place(x, y), wands = list(), items = list(), perks = list(), spells = list() }
	local damage = EntityGetFirstComponent(player, "DamageModelComponent")
	if damage then
		state.health = ComponentGetValue2(damage, "hp") * 25
		state.maxHealth = ComponentGetValue2(damage, "max_hp") * 25
	end
	local wallet = EntityGetFirstComponent(player, "WalletComponent")
	if wallet then
		state.gold = ComponentGetValue2(wallet, "money")
	end
	local inventory = EntityGetFirstComponent(player, "Inventory2Component")
	local held = inventory and ComponentGetValue2(inventory, "mActiveItem") or 0
	local quick = child_named(player, "inventory_quick")
	for _, item in ipairs(quick and EntityGetAllChildren(quick) or {}) do
		local ability = EntityGetFirstComponentIncludingDisabled(item, "AbilityComponent")
		if ability and EntityHasTag(item, "wand") then
			state.wands[#state.wands + 1] = wand_of(item, ability, item == held)
		else
			state.items[#state.items + 1] = item_of(item)
		end
	end
	local full = child_named(player, "inventory_full")
	for _, item in ipairs(full and EntityGetAllChildren(full) or {}) do
		local spell = spell_of(item)
		if spell then
			state.spells[#state.spells + 1] = spell
		end
	end
	for _, perk in ipairs(perk_list or {}) do
		local count = tonumber(GlobalsGetValue(get_perk_picked_flag_name(perk.id) .. "_PICKUP_COUNT", "0")) or 0
		if count > 0 then
			state.perks[#state.perks + 1] = perk_of(perk.id)
			state.perks[#state.perks].count = count
		end
	end
	state.orbs = GameGetOrbCountThisRun()
	state.nearby = nearby(x, y)
	return state
end

local function snapshot()
	local player = EntityGetWithTag("player_unit")[1]
	return {
		frame = GameGetFrameNum(),
		player = player and player_state(player) or nil,
		run = {
			seconds = tonumber(StatsGetValue("playtime")) or 0,
			enemiesKilled = tonumber(StatsGetValue("enemies_killed")) or 0,
			seed = StatsGetValue("world_seed") or "",
		},
	}
end

-- write replaces the file through a temporary one, so that the hub never reads half of it. On
-- Windows a rename does not replace a file, so the old one goes first; the hub keeps serving its
-- last good copy meanwhile.
local function write(state)
	local out = {}
	encode(state, out)
	local tmp = OUT .. ".tmp"
	local f = io.open(tmp, "wb")
	if not f then
		return
	end
	f:write(table.concat(out), "\n")
	f:close()
	if not os.rename(tmp, OUT) then
		os.remove(OUT)
		os.rename(tmp, OUT)
	end
end

function OnWorldPostUpdate()
	if GameGetFrameNum() % EVERY ~= 0 or not io then
		return
	end
	local ok, state = pcall(snapshot)
	if ok then
		write(state)
	end
end
