-- The request `weights`: what each line of PoB's `QueryMods.lua` gives on a blank item in a slot.
-- The one file that may call PoB's quick calculator: its numbers make a trade query, never a row and never an answer.
local encode = require("ew.encode")
local changes = require("ew.changes")
local squire = require("ew.squire")
local requests = require("ew.serve").requests

local PAGE = 20

-- PoB's own class puts a line at its middle roll on an item. It opens no window and sends nothing this way.
local generator

local function queryMods()
	if not generator then
		-- It reads the lists while it is made. The window it is made for is left out: no step used here asks for it.
		generator = new("TradeQueryGenerator"):TradeQueryGenerator({ })
	end
	return generator.modData
end

local FIRST = { Explicit = 1, Implicit = 2 }

-- PoB weighs an id once, in the first of its lists that has it. A rune's gain is not the item's.
local function sectionNames(mods)
	local names = { }
	for name in pairs(mods) do
		if name ~= "Rune" then
			names[#names + 1] = name
		end
	end
	table.sort(names, function(a, b)
		local x, y = FIRST[a] or 3, FIRST[b] or 3
		if x ~= y then
			return x < y
		end
		return a < b
	end)
	return names
end

local function sortedKeys(of)
	local keys = { }
	for key in pairs(of) do
		keys[#keys + 1] = key
	end
	table.sort(keys)
	return keys
end

-- PoB 2 looks the tags of these up under a name its list of bases does not have, "Tower Shield" for "Tower Shield: Armour" and
-- "Staff: Warstaff" for "Quarterstaff" (TradeQueryGenerator.lua, tradeCategoryNames). So its file has their runes and what an essence
-- gives, and none of the lines they roll. Those are made here by PoB's own step.
local MISSED = {
	TowerShield = "Tower Shield", Targe = "Targe", CrestShield = "Crest Shield", Buckler = "Buckler", Quarterstaff = "Quarterstaff",
}
-- The lists PoB makes the lines of a worn item of (BuildModData).
local ROLLED = { "Item", "Desecrated", "Bloodmarked", "Corruption" }
local missedMods = { }

-- The first tag of the line that the base has decides. "default" is on every base, and PoB leaves it out.
local function canHave(tags, mod)
	for i, tag in ipairs(mod.weightKey) do
		if tag ~= "default" and tags[tag] then
			return mod.weightVal[i] > 0
		end
	end
	return false
end

local function rolledOn(type)
	local found = { }
	for _, base in pairs(data.itemBases) do
		if base.type == type and not base.hidden then
			for _, name in ipairs(ROLLED) do
				for key, mod in pairs(data.itemMods[name]) do
					if canHave(base.tags, mod) then
						found[name .. key] = mod
					end
				end
			end
		end
	end
	return found
end

-- In lists of their own: the lines of the other slots do not hang on whether one of these was asked for before.
local function missedOf(category)
	if not missedMods[category] then
		local whole, own = queryMods(), { }
		for _, name in ipairs({ "Explicit", "Corrupted" }) do
			own[name] = { }
			for key, entry in pairs(whole[name]) do
				own[name][key] = { tradeMod = entry.tradeMod, specialCaseData = { } }
			end
		end
		generator.modData = own
		generator:GenerateModData(rolledOn(MISSED[category]), nil, { [category] = true })
		generator.modData = whole
		missedMods[category] = own
	end
	return missedMods[category]
end

-- The lines of a category, each trade id once, in the order of the ids.
local function linesOf(category)
	local seen, list = { }, { }
	for _, mods in ipairs({ queryMods(), MISSED[category] and missedOf(category) }) do
		for _, section in ipairs(sectionNames(mods)) do
			for _, key in ipairs(sortedKeys(mods[section])) do
				local entry = mods[section][key]
				local id = entry.tradeMod.id
				if entry[category] and not seen[id] then
					seen[id] = true
					list[#list + 1] = entry
				end
			end
		end
	end
	table.sort(list, function(a, b)
		return a.tradeMod.id < b.tradeMod.id
	end)
	return #list > 0 and list or changes.refuse("bad-arguments", "PoB's QueryMods.lua lists no line for " .. category)
end

-- PoB 1 keeps its bases by name. PoB 2 keeps them by id, and several can share a name.
local function nameOf(key, base)
	return base.name or key
end

local function blankItem(baseName, base)
	local id = base.id and "\nBase Type Id: " .. base.id or ""
	-- The lines of a radius jewel count only with a radius, and PoB weighs them at the small one.
	local radius = base.subType == "Radius" and "\nRadius: Small\nImplicits: 0" or ""
	return new("Item"):Item("Rarity: RARE\nBlank\n" .. baseName .. id .. radius)
end

-- The worn item knows its own base. Another one is found by its name, the first by key when several share it.
local function blankOf(baseName, slot)
	local worn = build.itemsTab.items[slot.selItemId]
	if worn and worn.baseName == baseName then
		return blankItem(baseName, worn.base)
	end
	for _, key in ipairs(sortedKeys(data.itemBases)) do
		if nameOf(key, data.itemBases[key]) == baseName then
			return blankItem(baseName, data.itemBases[key])
		end
	end
	changes.refuse("unknown-item", "PoB has no base " .. baseName)
end

local function holds(list, name)
	for _, held in ipairs(list) do
		if held == name then
			return true
		end
	end
	return false
end

local function isOfTypes(base, on)
	local whole = base.subType and base.type .. ": " .. base.subType or base.type
	return not holds(on.apart, whole) and (holds(on.types, whole) or holds(on.types, base.type))
end

-- What PoB does with a need before it compares it (CalcPerform.lua, "attribute requirements").
local function needScale(modDB, base)
	if modDB:Flag(nil, "IgnoreAttributeRequirements") then
		return 0
	end
	local names = { "GlobalAttributeRequirements", "GlobalItemAttributeRequirements" }
	if base.weapon then
		names[3] = "GlobalWeaponAttributeRequirements"
	end
	return calcLib.mod(modDB, nil, unpack(names))
end

-- What he asks for is no more than his level until `squire.cannotWear` counts his attributes.
local function canSquireWear(item, level)
	return (item.requirements.level or 0) <= level and not (squire.cannotWear and squire.cannotWear(item))
end

local function canWear(item)
	local modDB, output, needs = build.calcsTab.mainEnv.modDB, build.calcsTab.mainOutput, item.requirements
	if (needs.level or 0) > build.characterLevel then
		return false
	end
	local scale = needScale(modDB, item.base)
	-- PoE1: Omniscience answers for all three attributes.
	local omni = modDB:Flag(nil, "OmniscienceRequirements") and calcLib.mod(modDB, nil, "OmniAttributeRequirements")
	for attribute, need in pairs({ Str = needs.strMod, Dex = needs.dexMod, Int = needs.intMod }) do
		local scaled = math.floor(need * scale)
		if omni then
			scaled = math.floor(scaled / (omni - 1))
		end
		if scaled > (output[omni and "Omni" or attribute] or 0) then
			return false
		end
	end
	return true
end

local function fitsWearer(item, slot, hisLevel)
	if hisLevel then
		return slot.accepts(item) and canSquireWear(item, hisLevel)
	end
	return build.itemsTab:IsItemValidForSlot(item, slot.slotName) and canWear(item)
end

-- of the bases the wearer can wear the one with the highest level requirement, a tie by name.
local function bestBase(on, slot, hisLevel)
	local found = { }
	for key, base in pairs(data.itemBases) do
		if not base.hidden and isOfTypes(base, on) then
			found[#found + 1] = { key = key, name = nameOf(key, base), base = base, level = base.req and base.req.level or 0 }
		end
	end
	table.sort(found, function(a, b)
		if a.level ~= b.level then
			return a.level > b.level
		elseif a.name ~= b.name then
			return a.name < b.name
		end
		return a.key < b.key
	end)
	for _, one in ipairs(found) do
		local item = blankItem(one.name, one.base)
		if fitsWearer(item, slot, hisLevel) then
			return item
		end
	end
	local types = table.concat(on.types, ", ")
	changes.refuse("does-not-fit", "PoB has no base of " .. types .. " that fits " .. slot.slotName .. " and can be worn today")
end

local function minionValue(output, name)
	return output and output.Minion and output.Minion[name]
end

-- `output` holds the pass of the build in `own` and the Squire's in `his`, each when a stat asks for it.
local function valueIn(output, name)
	local his, minion = name:match("^Squire%.(.+)$"), name:match("^Minion%.(.+)$")
	if his then
		return minionValue(output.his, his)
	elseif minion then
		return minionValue(output.own, minion)
	end
	return output.own[name]
end

local function isFinite(value)
	return type(value) == "number" and value == value and math.abs(value) ~= math.huge
end

-- Each stat with its number in the build as it is. The caller left out what cannot be divided by.
local function rulerOf(by, output)
	local ruler = { }
	for i, stat in ipairs(by) do
		local base = valueIn(output, stat.output)
		if not isFinite(base) or base == 0 then
			local told = base == nil and "not computed" or tostring(base)
			changes.refuse("bad-arguments", "no line can be weighed by " .. stat.output .. ": it is " .. told .. " in this build")
		end
		ruler[i] = { output = stat.output, weight = stat.weight, base = base }
	end
	return ruler
end

-- The score. Not a number when a stat is none in this state: nothing can be said of it.
local function scoreOf(ruler, output)
	local score = 0
	for _, stat in ipairs(ruler) do
		local value = valueIn(output, stat.output)
		if not isFinite(value) then
			return 0 / 0
		end
		score = score + stat.weight * (value - stat.base) / math.abs(stat.base)
	end
	return score
end

-- The value PoB puts on the item, as the site counts it: PoE1 writes the sign of a line apart.
local function middleOf(entry, category)
	local range = entry[category]
	local value = math.ceil((range.max - range.min) * (main.defaultItemAffixQuality or 0.5) + range.min)
	return entry.sign == "-" and -value or value
end

-- Lets PoB write the line on the blank item and measure it: nil for one that grants a skill.
local function weighed(entry, at)
	local text, output
	local understood = true
	local function measure()
		local told = { }
		for i, modLine in ipairs(at.item.explicitModLines) do
			told[i] = modLine.line
			understood = understood and modLine.extra == nil
		end
		text = table.concat(told, "\n")
		if #at.item.grantedSkills == at.granted then
			output = at.calculate()
		end
		return at.base
	end
	generator.alreadyWeightedMods, generator.modWeights = { }, { }
	generator.calcContext = {
		itemCategory = at.category,
		testItem = at.item,
		slot = at.slot,
		calcFunc = measure,
		baseOutput = at.base,
		options = { statWeights = { } },
	}
	-- PoB gives way to its window after 50 ms, with the one line already measured.
	local ok, failure = coroutine.resume(coroutine.create(generator.GenerateModWeights), generator, { entry })
	if not ok then
		error(failure, 0)
	end
	if not output then
		return nil
	end
	return {
		id = entry.tradeMod.id,
		text = StripEscapes(text),
		value = middleOf(entry, at.category),
		gain = scoreOf(at.ruler, output) - at.blank,
		understood = understood,
	}
end

local function isSameSkill(a, b)
	return a.activeEffect.srcInstance == b.activeEffect.srcInstance and a.activeEffect.grantedEffect == b.activeEffect.grantedEffect
end

-- Runs `act(...)` with `skill` as the build's main one. An item can take a granted group away: the groups are held by themselves, not by their places.
local function asMain(skill, act, ...)
	local groups, group = build.skillsTab.socketGroupList, skill.socketGroup
	local main, chosen = groups[build.mainSocketGroup], group.mainActiveSkill
	build.mainSocketGroup = isValueInArray(groups, group)
	for i, one in ipairs(group.displaySkillList) do
		if isSameSkill(one, skill) then
			group.mainActiveSkill = i
		end
	end
	local first, second = act(...)
	group.mainActiveSkill = chosen
	build.mainSocketGroup = isValueInArray(groups, main) or 1
	return first, second
end

-- Whether a stat of `by` is a number of the Squire, or one of the build's own.
local function reads(by, isHis)
	for _, stat in ipairs(by) do
		if (stat.output:find("^Squire%.") ~= nil) == isHis then
			return true
		end
	end
	return false
end

-- PoB counts a minion only while its skill is the main one, so a number of the Squire takes a pass of his own unless he is that
-- already. Only the passes run that a stat of `by` reads. Gives the numbers of the build, and the function for those with an item.
local function calculatorFor(by, actor)
	local summons = actor and actor.parent.mainSkill
	local isMain = summons and isSameSkill(summons, build.calcsTab.mainEnv.player.mainSkill)
	local own = reads(by, false)
	local quick, base = build.calcsTab:GetMiscCalculator()
	if isMain or not summons or not reads(by, true) then
		return { own = base, his = summons and base }, function(override)
			-- The key of PoB's cache does not see the item.
			wipeGlobalCache()
			local output = quick(override)
			return { own = output, his = summons and output }
		end
	end
	wipeGlobalCache()
	local hisQuick, hisBase = asMain(summons, build.calcsTab.calcs.getMiscCalculator, build)
	return { own = base, his = hisBase }, function(override)
		local output = { }
		if own then
			wipeGlobalCache()
			output.own = quick(override)
		end
		wipeGlobalCache()
		output.his = asMain(summons, hisQuick, override)
		return output
	end
end

-- What puts the item into the slot for a calculation. The next request puts the build back.
-- PoB 2 takes the off hand away beside a replaced main hand of a type it has no weapon data for, a sceptre: such a one is held
-- in the slot itself. It replaces an item of a minion's set by the slot without its owner, and there a two-handed weapon takes
-- the other hand, as PoB's window has it (ItemsTab.lua).
local function overrideOf(slot, item, isHis)
	if not isHis and slot.slotName:find("^Weapon 1") and not data.weaponTypeInfo[item.base.type] then
		local blankId = -1
		build.itemsTab.items[blankId], slot.selItemId = item, blankId
		return nil
	elseif not isHis then
		return { repSlotName = slot.slotName, repItem = item }
	end
	local name = slot.slotName:sub(#squire.PREFIX + 1)
	local override = { id = squire.itemSet().id, [name] = item }
	if name == "Weapon 1" and item.base.tags.twohand then
		override["Weapon 2"] = false
	end
	return { minionItems = override }
end

local function placeOf(request)
	local slot = squire.slotOf(request.slot) or changes.refuse("unknown-slot", "the build has no slot " .. request.slot)
	local isHis = not build.itemsTab.slots[request.slot]
	local actor = (isHis or reads(request.by, true)) and squire.actor() or nil
	if isHis and not actor then
		changes.refuse("bad-arguments", "the build gives the Squire no gear of his own, so nothing of his can be weighed: put an item on him first")
	end
	local base, calculate = calculatorFor(request.by, actor)
	local ruler = rulerOf(request.by, base)
	local hisLevel = isHis and actor.level or nil
	local item = request.on.base and blankOf(request.on.base, slot) or bestBase(request.on, slot, hisLevel)
	local override = overrideOf(slot, item, isHis)
	local at = { slot = slot, category = request.category, baseName = item.baseName, item = item, base = base, ruler = ruler, hisLevel = hisLevel }
	-- PoB changes the one blank item in place, line by line.
	at.calculate = function()
		return calculate(override)
	end
	at.granted = #item.grantedSkills
	at.blank = scoreOf(ruler, at.calculate())
	return at
end

local function pageOf(at, last, lines, skipped)
	return { base = at.baseName, hisLevel = at.hisLevel, lines = encode.list(lines), skipped = encode.list(skipped), last = last }
end

local function page(request)
	local entries, at, lines, skipped = linesOf(request.category), placeOf(request), { }, { }
	for i, entry in ipairs(entries) do
		if not request.after or entry.tradeMod.id > request.after then
			local line = weighed(entry, at)
			if line then
				lines[#lines + 1] = line
			else
				skipped[#skipped + 1] = entry.tradeMod.id
			end
			if #lines == PAGE and i < #entries then
				return pageOf(at, entry.tradeMod.id, lines, skipped)
			end
		end
	end
	return pageOf(at, encode.null, lines, skipped)
end

function requests.weights(request)
	changes.load(request.xml)
	local ok, answer = changes.attempt(page, request)
	return ok and answer or { refused = changes.refusalData(answer) }
end
