-- The recipe of the PoE2 build `p2-made-stages`: one character at three stages, each with its own tree, items, skills and
-- config under one title; a group with two active skills, a flask, a charm, a config condition. Made with PoB's own
-- functions. Answers the build's XML.
newBuild()

-- The nearest notable, the lowest id on a tie, so a run picks the same ones.
local function nearest(spec)
	local best
	for id, node in pairs(spec.nodes) do
		if type(id) == "number" and not node.alloc and node.type == "Notable" and not node.ascendancyName and node.path and #node.path > 0
			and (not best or #node.path < #best.path or #node.path == #best.path and id < best.id) then
			best = node
		end
	end
	return best
end

local function growTree(notables)
	local spec = build.spec
	spec:SelectClass(spec.tree.classNameMap.Ranger)
	for _ = 1, notables do
		spec:AllocNode(nearest(spec))
	end
	-- The quest rewards that offer no choice: PoB 2 has them on the tree since e3f7f4416, before that its config took them.
	for _, id in ipairs({ 9654, 14354, 17386, 34570, 46213, 48343, 49123, 49308, 55625 }) do
		spec:AllocNode(spec.nodes[id])
	end
end

local function wear(slot, text)
	local item = new("Item"):Item(text)
	if not item.base then
		error("the recipe's base is unknown to PoB: " .. text)
	end
	build.itemsTab:AddItem(item, true)
	build.itemsTab.slots[slot]:SetSelItemId(item.id)
end

local function learn(text)
	local groups = build.skillsTab.socketGroupList
	local before = #groups
	build.skillsTab:PasteSocketGroup(text)
	if #groups ~= before + 1 then
		error("the recipe's skill is unknown to PoB: " .. text)
	end
end

local function switchOn(slotName)
	local activate = build.itemsTab.slots[slotName].controls.activate
	activate.state = true
	activate.changeFunc(true)
end

local function bow(damage)
	return "Rarity: RARE\nCorpus Bow\nWarmonger Bow\nQuality: 20\nImplicits: 0\n" .. damage .. "% increased Physical Damage"
end
local function belt(life)
	return "Rarity: RARE\nCorpus Strap\nUtility Belt\nImplicits: 1\nHas 2 Charm Slots\n+" .. life
		.. " to maximum Life\n30% increased Damage during any Flask Effect"
end
local FLASK = "Rarity: MAGIC\nUltimate Life Flask\nImplicits: 0"
local CHARM = "Rarity: MAGIC\nRuby Charm\nImplicits: 0"

local STAGES = {
	{
		title = "Campaign",
		notables = 4,
		gear = { { "Weapon 1", bow(40) } },
		skills = { "Lightning Arrow 9/0  1" },
		config = { resistancePenalty = -20, enemyIsBoss = "None" },
	},
	{
		title = "Maps",
		notables = 10,
		gear = { { "Weapon 1", bow(90) }, { "Belt", belt(60) }, { "Flask 1", FLASK }, { "Charm 1", CHARM } },
		on = { "Flask 1", "Charm 1" },
		skills = { "Lightning Arrow 15/0  1\nIce Shot 15/0  1\nRage I 1/0  1", "Herald of Thunder 14/0  1" },
		config = { buffOnslaught = true, conditionEnemyShocked = true, enemyIsBoss = "Boss" },
	},
	{
		title = "Endgame",
		notables = 18,
		gear = { { "Weapon 1", bow(150) }, { "Belt", belt(110) }, { "Flask 1", FLASK }, { "Charm 1", CHARM } },
		on = { },
		skills = { "Ice Shot 20/20  1\nRage I 1/0  1", "Herald of Thunder 18/0  1" },
		config = { conditionEnemyShocked = true },
	},
}

local function frame()
	build.buildFlag = true
	runCallback("OnFrame")
	if launch.promptMsg then
		error("PoB refused the recipe: " .. launch.promptMsg)
	end
end

local function fill(stage)
	growTree(stage.notables)
	for _, piece in ipairs(stage.gear) do
		wear(piece[1], piece[2])
	end
	for _, slotName in ipairs(stage.on or { }) do
		switchOn(slotName)
	end
	for _, text in ipairs(stage.skills) do
		learn(text)
	end
	for option, value in pairs(stage.config) do
		build.configTab.input[option] = value
	end
	build.configTab:UpdateControls()
	build.configTab:BuildModList()
	frame()
end

-- The first stage takes the sets of the new build, PoB makes four new ones for each other.
for i, stage in ipairs(STAGES) do
	if i == 1 then
		build.treeTab.specList[1].title = stage.title
		build.itemsTab.itemSets[1].title = stage.title
		build.skillsTab.skillSets[1].title = stage.title
		build.configTab.configSets[1].title = stage.title
	else
		build:NewLoadout(stage.title)
	end
	fill(stage)
end
build:SetActiveLoadout(build:GetLoadoutByName("Maps"))
build.mainSocketGroup = 1
build.characterLevelAutoMode = false
build.characterLevel = 70
build.configTab:BuildModList()
frame()
return build:SaveDB("corpus")
