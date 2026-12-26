-- Measures one build on PoB itself: every plain output of the main pass, then each case on a freshly loaded build.
-- Globals from the host: EW_XML (the build), EW_CASES (the case list as a Lua table text), EW_STILL (on a
-- plain build alone: the ring and its lines, or an empty table; without it neither popups nor ring lines are measured).
-- Answers JSON.
local function str(s)
	return '"' .. tostring(s):gsub('[%c"\\\127-\255]', function(c)
		return string.format("\\u%04x", c:byte())
	end) .. '"'
end
local function scalar(v)
	if v == nil then
		return "null"
	elseif type(v) == "boolean" then
		return tostring(v)
	elseif type(v) ~= "number" then
		return str(v)
	elseif v ~= v then
		return '"nan"'
	elseif v == math.huge then
		return '"inf"'
	elseif v == -math.huge then
		return '"-inf"'
	end
	return string.format("%.17g", v)
end
local function array(list)
	local parts = { }
	for i, v in ipairs(list) do
		parts[i] = scalar(v)
	end
	return "[" .. table.concat(parts, ",") .. "]"
end
local function object(fields)
	local parts = { }
	for i, field in ipairs(fields) do
		parts[i] = str(field[1]) .. ":" .. field[2]
	end
	return "{" .. table.concat(parts, ",") .. "}"
end

local function copyPlain(from, prefix, to)
	for k, v in pairs(from) do
		local t = type(v)
		if type(k) == "string" and (t == "number" or t == "boolean" or t == "string") then
			to[prefix .. k] = v
		end
	end
	return to
end
-- The numbers of a minion skill sit in a table of their own.
local function plainOutputs()
	local output = build.calcsTab.mainOutput
	return copyPlain(output.Minion or { }, "Minion.", copyPlain(output, "", { }))
end
local function sortedKeys(...)
	local seen, keys = { }, { }
	for i = 1, select("#", ...) do
		for k in pairs((select(i, ...))) do
			if not seen[k] then
				seen[k] = true
				keys[#keys + 1] = k
			end
		end
	end
	table.sort(keys)
	return keys
end
-- A NaN equals itself here: it is a value PoB answered.
local function same(a, b)
	return a == b or a ~= a and b ~= b
end

local function load(text)
	launch.promptMsg = nil
	loadBuildFromXML(text or EW_XML, "corpus")
	if launch.promptMsg or main.mode ~= "BUILD" or not build.targetVersion then
		error("PoB refused the build: " .. tostring(launch.promptMsg or main.mode))
	end
end
-- What PoB's window does after a change: one frame with the build flag set.
local function recalculate()
	build.buildFlag = true
	runCallback("OnFrame")
end
local function facts()
	local skill = build.calcsTab.mainEnv.player.mainSkill
	-- Sorted: PoB 2 lists some warnings in another order in another process.
	local warnings = { }
	for i, line in ipairs(build.controls.warnings.lines) do
		warnings[i] = line
	end
	table.sort(warnings)
	return {
		{ "level", scalar(build.characterLevel) },
		{ "mainSkill", scalar(skill and skill.activeEffect.grantedEffect.name or "") },
		{ "weaponSet", scalar(build.calcsTab.mainEnv.weaponSet) },
		{ "warnings", array(warnings) },
	}
end

-- What moved, each with its two values.
local function movedOutputs(before, after)
	local moved = { }
	for _, k in ipairs(sortedKeys(before, after)) do
		if not same(before[k], after[k]) then
			moved[#moved + 1] = { k, "[" .. scalar(before[k]) .. "," .. scalar(after[k]) .. "]" }
		end
	end
	return object(moved)
end

local function slotNamed(name)
	return build.itemsTab.slots[name] or error("no slot " .. name)
end
local function itemsChanged()
	-- PoB 1 only: a gem in a socket of its own colour.
	if build.skillsTab.UpdateSocketGroups then
		build.skillsTab:UpdateSocketGroups()
	end
end
-- The kinds made with the buttons of PoB's window. PoB's src folder is `vendor/<game>/src`: the repository is three up.
local LUA = EW_SRC .. "/../../../tools/pob-corpus/src/lua/"
local buttons = assert(loadfile(LUA .. "changes.lua"))()
local readPopups = assert(loadfile(LUA .. "popups.lua"))()
local apply = {
	["empty-slot"] = function(case)
		local slot = slotNamed(case.slot)
		if slot.selItemId == 0 then
			error("the slot is empty already: " .. case.slot)
		end
		slot:SetSelItemId(0)
		itemsChanged()
	end,
	["equip-text"] = function(case)
		local item = new("Item"):Item(case.text)
		build.itemsTab:AddItem(item, true)
		slotNamed(case.slot):SetSelItemId(item.id)
		itemsChanged()
	end,
	["remove-passive"] = function(case)
		build.spec:DeallocNode(build.spec.allocNodes[case.node] or error("the passive is not allocated: " .. case.node))
	end,
	["config"] = function(case)
		local tab = build.configTab
		for _, step in ipairs(case.steps) do
			tab.input[step.option] = step.value
			tab:UpdateControls()
			tab:BuildModList()
			recalculate()
		end
	end,
	["custom-mods"] = function(case)
		local tab = build.configTab
		local set = tab.configSets[tab.activeConfigSetId]
		set.customModsList = set.customModsList or { }
		table.insert(set.customModsList, { title = "corpus", enabled = true, text = case.text })
		tab:BuildModList()
	end,
	["main-skill"] = function(case)
		build.mainSocketGroup = case.group
		if case.skill then
			build.skillsTab.socketGroupList[case.group].mainActiveSkill = case.skill
		end
	end,
	["flask"] = function(case)
		local slot, on = slotNamed(case.slot), case.on == "on"
		if (slot.active or false) == on then
			error("the slot is " .. case.on .. " already: " .. case.slot)
		end
		slot.active = on
		build.itemsTab.activeItemSet[case.slot].active = on
	end,
	["stage"] = function(case)
		-- Another stage has another level: PoB estimates it from the passives, one frame after they change.
		build.characterLevelAutoMode = true
		build:SetActiveLoadout({ specId = case.tree, itemSetId = case.items, skillSetId = case.skills, configSetId = case.config })
		recalculate()
	end,
	["sets"] = function(case)
		if case.tree then
			build.characterLevelAutoMode = true
			build.treeTab:SetActiveSpec(case.tree)
		end
		if case.items then
			build.itemsTab:SetActiveItemSet(case.items)
		end
		if case.skills then
			build.skillsTab:SetActiveSkillSet(case.skills)
		end
		if case.config then
			build.configTab:SetActiveConfigSet(case.config)
		end
		recalculate()
	end,
}

-- A file PoB does not take: what is left behind, since nothing is raised.
local broken = {
	root = function(xml)
		return (xml:gsub("(</?)PathOfBuilding2?>", "%1OtherProgram>"))
	end,
	tree = function(xml)
		return (xml:gsub('treeVersion="[^"]*"', 'treeVersion="99_9"'))
	end,
	target = function(xml)
		return (xml:gsub('targetVersion="[^"]*"', 'targetVersion="9_9"'))
	end,
}
local function refused(case)
	local text = broken[case.broken](EW_XML)
	if text == EW_XML then
		error("nothing was broken in the file: " .. case.broken)
	end
	load()
	loadBuildFromXML(text, "corpus")
	return object({
		{ "id", str(case.id) },
		{ "state", object({
			{ "mode", scalar(main.mode) },
			{ "targetVersion", scalar(build.targetVersion) },
			{ "class", scalar(build.spec and build.spec.curClassName) },
			{ "message", scalar(launch.promptMsg) },
		}) },
	})
end

load()
local base = plainOutputs()
local used, ascendancy = build.spec:CountAllocNodes()
local identity = {
	{ "pobVersion", scalar(launch.versionNumber) },
	{ "class", scalar(build.spec.curClassName) },
	{ "ascendancy", scalar(build.spec.curAscendClassName) },
	{ "tree", scalar(build.spec.treeVersion) },
	{ "passives", scalar(used) },
	{ "ascendancyPassives", scalar(ascendancy) },
}
for _, fact in ipairs(facts()) do
	identity[#identity + 1] = fact
end
local outputs = { }
for i, k in ipairs(sortedKeys(base)) do
	outputs[i] = { k, scalar(base[k]) }
end

-- A list of texts already in JSON.
local function list(parts)
	return "[" .. table.concat(parts, ",") .. "]"
end
local function popups()
	local fields = { }
	for i, popup in ipairs(readPopups()) do
		local sections = { }
		for j, section in ipairs(popup[2]) do
			local rows = { }
			for k, row in ipairs(section.rows or { }) do
				rows[k] = array(row)
			end
			local head = section.columns and { "columns", array(section.columns) } or { "label", scalar(section.label) }
			sections[j] = section.text and object({ { "text", array(section.text) } }) or object({ head, { "rows", list(rows) } })
		end
		fields[i] = { popup[1], list(sections) }
	end
	return object(fields)
end

-- The changed build after a save and a load answers the same. Without the save's `ModRange` elements: PoB 2 numbers them
-- another way than it reads them, so an item with runes loses its rolls (S40 R11); the item's text holds each roll.
local function checkSaved(after)
	load((build:SaveDB("corpus"):gsub("<ModRange[^>]*/>", "")))
	local again = plainOutputs()
	for _, k in ipairs(sortedKeys(after, again)) do
		if not same(after[k], again[k]) then
			error("the saved build answers another " .. k .. ": " .. tostring(after[k]) .. ", " .. tostring(again[k]))
		end
	end
end

local function loadAgain()
	load()
	-- PoB moves an automatic level when passives move: pinned, so a case shows one change.
	build.characterLevelAutoMode = false
	local before = plainOutputs()
	for _, k in ipairs(sortedKeys(base, before)) do
		if not same(base[k], before[k]) then
			error("a second load of the build answers another " .. k)
		end
	end
	return before
end
local function measured(case)
	local before = loadAgain()
	local change = buttons[case.kind] or apply[case.kind]
	change(case)
	recalculate()
	local after = plainOutputs()
	local fields = { { "id", str(case.id) } }
	for _, fact in ipairs(facts()) do
		fields[#fields + 1] = fact
	end
	fields[#fields + 1] = { "changed", movedOutputs(before, after) }
	if buttons[case.kind] then
		checkSaved(after)
	end
	return object(fields)
end

-- The worn ring gives way to one of no lines, and that one to the same ring with one line: only the line differs.
local function wearRing(slot, text)
	apply["equip-text"]({ slot = slot, text = text })
	recalculate()
	return plainOutputs()
end
local function still(wanted)
	local ringMoved
	local lines = { }
	for i, line in ipairs(wanted.lines) do
		local plain = loadAgain()
		local bare = wearRing(wanted.slot, wanted.ring)
		ringMoved = ringMoved or movedOutputs(plain, bare)
		local after = wearRing(wanted.slot, wanted.ring .. "\n" .. line.line)
		local held = build.itemsTab.items[slotNamed(wanted.slot).selItemId].explicitModLines
		if #held ~= 1 or held[1].line ~= line.line then
			error("PoB holds another line than " .. line.line)
		end
		lines[i] = object({
			{ "id", str(line.id) },
			-- What PoB did not understand of the line; null when it read it whole.
			{ "rest", scalar(held[1].extra) },
			{ "changed", movedOutputs(bare, after) },
		})
	end
	return object({ { "ring", ringMoved }, { "lines", list(lines) } })
end

local more = { }
if EW_STILL then
	more[1] = { "popups", popups() }
	local wanted = assert(loadstring("return " .. EW_STILL))()
	if wanted.lines then
		more[2] = { "still", still(wanted) }
	end
end
local cases = { }
-- The text is the tool's own table, written by its host.
for i, case in ipairs(assert(loadstring("return " .. EW_CASES))()) do
	local ok, answer = pcall(case.kind == "refused" and refused or measured, case)
	if not ok then
		error("case " .. case.id .. ": " .. tostring(answer), 0)
	end
	cases[i] = answer
end
return object({
	{ "identity", object(identity) },
	{ "outputs", object(outputs) },
	{ "cases", list(cases) },
	{ "writesRefused", scalar(#EW_WRITES) },
	unpack(more),
})
