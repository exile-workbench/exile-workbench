-- The what-if changes of the corpus (the corpus spec C3): each presses the buttons of PoB's own window, so the
-- expected numbers come from the functions a player's click runs. Line numbers are those of the pins in engine-facts.md.
-- Written from PoB's files alone: nothing here may come from the pob module, whose numbers it judges.
-- Answers one function per kind; `measure.lua` runs the frame after it.
local function press(button, what)
	if not button:IsShown() then
		error("PoB's window does not show " .. what)
	elseif not button:IsEnabled() then
		error("PoB's window does not let press " .. what)
	end
	button.onClick()
end
local function popup(title)
	local open = main.popups[1]
	if not open or open.title ~= title then
		error("PoB opened no window " .. title .. " but " .. tostring(open and open.title))
	end
	return open.controls
end
-- One row of a list or a drop-down, and its place.
local function rowOf(list, what, wanted)
	for i, entry in ipairs(list) do
		if wanted(entry) then
			return entry, i
		end
	end
	error("PoB's window does not offer " .. what)
end

-- A double click on an item of the list: PoB edits a copy with the same id (P1:Classes/ItemListControl.lua:333, P2: :325).
local function editItem(slotName)
	local tab = build.itemsTab
	local slot = tab.slots[slotName] or error("no slot " .. slotName)
	local item = tab.items[slot.selItemId] or error("nothing is worn in " .. slotName)
	local copy = new("Item"):Item(item:BuildRaw())
	copy.id = item.id
	tab:SetDisplayItem(copy)
	return tab
end
-- The text worn before the change. Not pasted through the window: `CreateDisplayItemFromRaw` copies the worn anoint and
-- runes onto it (P1:Classes/ItemsTab.lua:2083, P2: :2015), another change than the one asked for.
local function wear(slotName, text)
	local item = new("Item"):Item(text)
	build.itemsTab:AddItem(item, true)
	build.itemsTab.slots[slotName]:SetSelItemId(item.id)
end

-- The last passive of a path, reached by exactly the passives the case names: another path would be another case.
local function reached(path)
	local target = build.spec.nodes[path[#path]] or error("no passive " .. path[#path])
	if target.alloc or not target.path then
		error("the passive is allocated or cannot be reached: " .. target.id)
	end
	local wanted = { }
	for _, id in ipairs(path) do
		wanted[id] = true
	end
	for _, node in ipairs(target.path) do
		if not wanted[node.id] then
			error("PoB goes through another passive: " .. node.id)
		end
	end
	if #target.path ~= #path then
		error("PoB's path has " .. #target.path .. " passives")
	end
	return target
end

-- A click in the list of skill groups.
local function openGroup(index)
	local tab = build.skillsTab
	tab:SetDisplayGroup(tab.socketGroupList[index] or error("no skill group " .. index))
	return tab
end
local function gemNamed(name)
	local found
	for id, gem in pairs(build.data.gems) do
		if gem.name == name and not gem.grantedEffect.legacy then
			if found then
				error("two gems are named " .. name)
			end
			found = id
		end
	end
	return found or error("PoB has no gem " .. name)
end
-- The choice in a gem's field, then its level and quality typed (`CreateGemSlot`, P1:Classes/SkillsTab.lua:744, P2: :790).
-- The field's own handler is called with what `UpdateGem` gives it (P1:Classes/GemSelectControl.lua:469, P2: :449): the
-- list in front of it is sorted with the quick calculator, which the corpus never runs.
local function chooseGem(tab, place, case)
	local slot = tab.gemSlots[place] or error("PoB's window has no gem field " .. place)
	slot.nameSpec.gemChangeFunc(gemNamed(case.gem), true, false, true)
	slot.level:SetText(case.level, true)
	slot.quality:SetText(case.quality, true)
	local gem = tab.displayGroup.gemList[place]
	if gem.nameSpec ~= case.gem or gem.level ~= case.level or gem.quality ~= case.quality then
		error("PoB holds " .. gem.nameSpec .. " " .. gem.level .. "/" .. gem.quality)
	end
end
local function placeOf(tab, name)
	local _, place = rowOf(tab.displayGroup.gemList, "the gem " .. name, function(gem)
		return gem.nameSpec == name
	end)
	return place
end

return {
	-- `Anoint...`, a notable of the list, the button below it, `Save` (P1:Classes/ItemsTab.lua:564, :3253, :3177, :1935,
	-- P2: :651, :3038, :2968, :1823).
	["anoint"] = function(case)
		if case.wear then
			wear(case.slot, case.wear)
		end
		local tab = editItem(case.slot)
		press(tab.controls.displayItemAnoint, "Anoint...")
		local controls = popup("Anoint Item")
		local list = controls.notableDB
		list:SetSortMode("NAME")
		list:ListBuilder()
		list.selValue = rowOf(list.list, "the notable " .. case.notable, function(node)
			return node.id == case.notable
		end)
		press(controls.save, "the button of the anoint")
		press(tab.controls.addDisplayItem, "Save")
	end,
	-- A rune chosen in the item's drop-down, `Save` (P2:Classes/ItemsTab.lua:799-807, :1823).
	["rune"] = function(case)
		local tab = editItem(case.slot)
		local drop = tab.controls["displayItemRune" .. case.socket]
		if not drop:IsShown() then
			error("the item has no socket " .. case.socket)
		end
		local _, place = rowOf(drop.list, "the rune " .. case.rune, function(rune)
			return rune.name == case.rune
		end)
		drop:SetSel(place)
		press(tab.controls.addDisplayItem, "Save")
	end,
	-- A left click on a passive (P1:Classes/PassiveTreeView.lua:521, P2: :568). With an attribute: the same click with its
	-- key held, which sets `attributeIndex` for every attribute passive of the path (P2: :393-404,
	-- P2:Classes/PassiveSpec.lua:1121).
	["add-passive"] = function(case)
		local spec = build.spec
		local target = reached(case.path)
		for _, id in ipairs(case.path) do
			if spec.nodes[id].isAttribute then
				spec.attributeIndex = spec:GetAttributeIndexForNodeId(id, case.attribute)
			end
		end
		spec:AllocNode(target)
		for _, id in ipairs(case.path) do
			local node = spec.allocNodes[id] or error("PoB did not allocate " .. id)
			if node.isAttribute and node.dn ~= case.attribute then
				error("the attribute passive " .. id .. " is " .. node.dn)
			end
		end
	end,
	-- A gem chosen in the empty field below the last one, another gem chosen in the field of one, or the `x` beside one
	-- (P1:Classes/SkillsTab.lua:748, P2: :794).
	["gem"] = function(case)
		local tab = openGroup(case.group)
		if case.action == "add" then
			chooseGem(tab, #tab.displayGroup.gemList + 1, case)
		elseif case.action == "replace" then
			chooseGem(tab, placeOf(tab, case.old), case)
		else
			press(tab.gemSlots[placeOf(tab, case.gem)].delete, "the x of the gem")
		end
	end,
	-- A click on a mastery, then on an effect of its window (P1:Classes/PassiveTreeView.lua:519, :545,
	-- P1:Classes/TreeTab.lua:1034, P1:Classes/PassiveMasteryControl.lua:58, P1:Classes/TreeTab.lua:1015).
	["mastery"] = function(case)
		local spec = build.spec
		local node = spec.allocNodes[case.node] or reached({ case.node })
		build.treeTab:OpenMasteryPopup(node)
		local effects = popup(node.name).effect
		local effect, place = rowOf(effects.list, "the effect " .. case.effect, function(entry)
			return entry.id == case.effect
		end)
		effects.selIndex, effects.selValue = place, effect
		effects:OnSelClick(place, effect)
		if spec.masterySelections[case.node] ~= case.effect or not spec.allocNodes[case.node] then
			error("PoB did not take the effect")
		end
	end,
	-- A right click on a passive, a tattoo of the drop-down, `Add` (P1:Classes/PassiveTreeView.lua:542,
	-- P1:Classes/TreeTab.lua:861, :899, :949).
	["tattoo"] = function(case)
		local spec = build.spec
		local node = spec.allocNodes[case.node] or error("the passive is not allocated: " .. case.node)
		build.treeTab:ModifyNodePopup(node)
		local controls = popup("Replace Modifier of Node")
		local _, place = rowOf(controls.modSelect.list, "the tattoo " .. case.tattoo, function(entry)
			return spec.tree.tattoo.nodes[entry.id].dn == case.tattoo
		end)
		controls.modSelect:SetSel(place)
		press(controls.save, "Add")
		if spec.allocNodes[case.node].dn ~= case.tattoo then
			error("PoB did not take the tattoo")
		end
	end,
}
