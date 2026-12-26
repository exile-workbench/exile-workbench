-- The popups PoB's window opens over the numbers of its side bar (the corpus spec C3), read with no window: the
-- line of PoB's own list of numbers, then the two calls a hover makes (`SetDisplayStat`, P1:Modules/Build.lua:1521,
-- P2: :1488). Written from PoB's files alone: nothing here may come from the pob module, whose lines it judges.
-- Answers a list of { output name, sections }. Read too where the side bar leaves the line out, as the critical chance
-- that equals the one before the hit check and the speed of a channelled skill. Left out where PoB has no popup.
local WANTED = {
	Life = true,
	Mana = true,
	FireResist = true,
	ColdResist = true,
	LightningResist = true,
	ChaosResist = true,
	PreEffectiveCritChance = true,
	CritChance = true,
	Speed = true,
}
-- The columns of a modifier row: value, type, stat, source, source name, flags, tags. Value, type and stat as the
-- modifier holds them: the window rounds the value and words the type into it.
local function cellsOf(row)
	if type(row.value) == "table" then
		error("a row of the popup holds no plain value: " .. row.mod.name)
	end
	return {
		row.value,
		row.mod.type,
		row.mod.name,
		row.source or "",
		StripEscapes(row.sourceName or ""),
		row.flags or "",
		row.tags or "",
	}
end
-- Any other table, as its columns show it (PoE2 lists under life what each slot gives).
local function shownCells(row, colList)
	local cells = { }
	for i, col in ipairs(colList) do
		local cell = row[col.key]
		cells[i] = type(cell) == "number" and cell or StripEscapes(tostring(cell or ""))
	end
	return cells
end
-- PoB leaves rows it holds for equal in the order of the process, so the order is made here: by the columns named, a
-- bigger number first.
local function inOrder(rows, columns)
	table.sort(rows, function(a, b)
		for _, i in ipairs(columns) do
			if a[i] ~= b[i] then
				if type(a[i]) == "number" and type(b[i]) == "number" then
					return a[i] > b[i]
				end
				return tostring(a[i]) < tostring(b[i])
			end
		end
		return false
	end)
	return rows
end
local MODIFIER_ORDER = { 2, 3, 1, 4, 5, 6, 7 }

local function sectionOf(section)
	if section.type == "TEXT" then
		local text = { }
		for i, line in ipairs(section.lines) do
			text[i] = StripEscapes(line)
		end
		return { text = text }
	elseif section.type ~= "TABLE" then
		error("a section of the popup is no text and no table: " .. section.type)
	end
	local rows = { }
	if section.rowList[1].mod then
		for i, row in ipairs(section.rowList) do
			rows[i] = cellsOf(row)
		end
		return { label = section.label, rows = inOrder(rows, MODIFIER_ORDER) }
	end
	local columns, order = { }, { }
	for i, col in ipairs(section.colList) do
		columns[i], order[i] = col.label, i
	end
	for i, row in ipairs(section.rowList) do
		rows[i] = shownCells(row, section.colList)
	end
	return { columns = columns, rows = inOrder(rows, order) }
end
-- What the side bar puts on a line for the hover (`AddDisplayStatList`, P1:Modules/Build.lua:2452-2477, P2: :2449-2474).
local function popupOf(statData, actorName)
	local key = build:GetStatBreakdownKey(statData, actorName)
	if not key then
		return
	end
	local ignored = { }
	for _, label in ipairs(statData.ignoredSections or { }) do
		ignored[label] = true
	end
	local control = build.controls.breakdown
	control:SetBreakdownData(build:GetSidebarBreakdown(key, statData.modNames, ignored, actorName), false, actorName)
	if not control.shown then
		return
	end
	local sections = { }
	for i, section in ipairs(control.sectionList) do
		sections[i] = sectionOf(section)
	end
	control:SetBreakdownData()
	return sections
end

-- One line per output: the one the side bar shows, else the first that fits the skill (PoB lists the speed three times).
local function linesOf(statList, actor)
	local names, lines = { }, { }
	for _, statData in ipairs(statList) do
		local name, value = statData.stat, actor.output[statData.stat]
		if WANTED[name] and value and build.calcsTab:CheckFlag(statData, actor, build.calcsTab.mainEnv.player) then
			local shown = not statData.condFunc or statData.condFunc(value, actor.output)
			if not lines[name] then
				names[#names + 1] = name
			end
			if not lines[name] or shown and not lines[name].shown then
				lines[name] = { statData = statData, shown = shown }
			end
		end
	end
	return names, lines
end

return function()
	local popups = { }
	local function read(statList, actorName, prefix)
		local names, lines = linesOf(statList, build.calcsTab.mainEnv[actorName])
		for _, name in ipairs(names) do
			local sections = popupOf(lines[name].statData, actorName)
			if sections then
				popups[#popups + 1] = { prefix .. name, sections }
			end
		end
	end
	read(build.displayStats, "player", "")
	if build.calcsTab.mainEnv.minion then
		read(build.minionDisplayStats, "minion", "Minion.")
	end
	return popups
end
