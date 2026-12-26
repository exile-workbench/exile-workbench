-- The recipe of the PoE2 build `p2-made-two-sets`: a bow on weapon set 1, a spear and buckler on set 2, weapon-set
-- passives, attribute picks, a charm, runes. PoB 2 ships no build file, so this one is made with PoB's own functions.
-- Answers the build's XML.
newBuild()
local spec = build.spec
spec:SelectClass(spec.tree.classNameMap.Ranger)
for id, ascendancy in pairs(spec.curClass.classes) do
	if ascendancy.name == "Deadeye" then
		spec:SelectAscendClass(id)
	end
end

-- The nearest passive of a type, the lowest id on a tie, so a run picks the same ones.
local function nearest(wanted, ascendancy)
	local best
	for id, node in pairs(spec.nodes) do
		if type(id) == "number" and not node.alloc and node.type == wanted and node.path and #node.path > 0
			and (node.ascendancyName ~= nil) == ascendancy
			and (not best or #node.path < #best.path or #node.path == #best.path and id < best.id) then
			best = node
		end
	end
	return best
end
local function allocate(wanted, count, mode, ascendancy)
	spec.allocMode = mode
	for _ = 1, count do
		local node = nearest(wanted, ascendancy or false)
		if node then
			spec:AllocNode(node)
		end
	end
	spec.allocMode = 0
end
allocate("Notable", 14, 0)
allocate("Notable", 2, 0, true)
allocate("Notable", 3, 1)
allocate("Notable", 3, 2)
-- The quest rewards that offer no choice: PoB 2 has them on the tree since e3f7f4416, before that its config took them.
for _, id in ipairs({ 9654, 14354, 17386, 34570, 46213, 48343, 49123, 49308, 55625 }) do
	spec:AllocNode(spec.nodes[id])
end
-- Every other attribute passive becomes another attribute than the default.
local attributes = { }
for id, node in pairs(spec.allocNodes) do
	if node.isAttribute then
		attributes[#attributes + 1] = id
	end
end
table.sort(attributes)
for i, id in ipairs(attributes) do
	spec:SwitchAttributeNode(id, i % 3 + 1)
end

build.characterLevelAutoMode = false
build.characterLevel = 88
build.configTab:BuildModList()

local GEAR = {
	{ "Weapon 1", [[Rarity: RARE
Corpus Bow
Warmonger Bow
Quality: 20
Sockets: S S
Rune: Greater Iron Rune
Rune: Greater Storm Rune
Implicits: 0
+3 to Level of all Projectile Skills
120% increased Physical Damage
Adds 20 to 34 Physical Damage
12% increased Attack Speed]] },
	{ "Weapon 2", [[Rarity: RARE
Corpus Quiver
Broadhead Quiver
Implicits: 0
20% increased Damage with Bow Skills
Adds 5 to 9 Fire damage to Attacks]] },
	{ "Weapon 1 Swap", [[Rarity: RARE
Corpus Spear
Grand Spear
Quality: 20
Implicits: 0
100% increased Physical Damage
Adds 15 to 30 Physical Damage]] },
	{ "Weapon 2 Swap", [[Rarity: RARE
Corpus Buckler
Oak Buckler
Implicits: 0
60% increased Evasion Rating
+40 to maximum Life]] },
	{ "Body Armour", [[Rarity: RARE
Corpus Coat
Armoured Vest
Quality: 20
Sockets: S S
Rune: Greater Body Rune
Rune: Greater Desert Rune
Implicits: 0
+90 to maximum Life
80% increased Evasion Rating
Gain Deflection Rating equal to 20% of Evasion Rating
+30% to Cold Resistance]] },
	{ "Helmet", [[Rarity: RARE
Corpus Hood
Hunter Hood
Implicits: 0
+70 to maximum Life
+35% to Fire Resistance
+20 to Strength]] },
	{ "Ring 1", [[Rarity: RARE
Corpus Band
Sapphire Ring
Implicits: 1
+25% to Cold Resistance
+30% to Lightning Resistance
+50 to maximum Life]] },
	{ "Ring 2", [[Rarity: RARE
Corpus Loop
Amethyst Ring
Implicits: 1
+10% to Chaos Resistance
Adds 6 to 11 Physical Damage to Attacks
+45 to maximum Mana]] },
	{ "Amulet", [[Rarity: RARE
Corpus Pendant
Solar Amulet
Implicits: 1
+12 to Spirit
+40 to Dexterity
+18% increased Critical Hit Chance]] },
	{ "Belt", [[Rarity: RARE
Corpus Strap
Utility Belt
Implicits: 1
Has 2 Charm Slots
+80 to maximum Life]] },
	{ "Charm 1", [[Rarity: MAGIC
Staunching Charm
Implicits: 0]] },
}
for _, piece in ipairs(GEAR) do
	local item = new("Item"):Item(piece[2])
	if not item.base then
		error("the recipe's base is unknown to PoB: " .. piece[2])
	end
	build.itemsTab:AddItem(item, true)
	build.itemsTab.slots[piece[1]]:SetSelItemId(item.id)
end

local GROUPS = {
	"Weapon Set: Set 1\nLightning Arrow 19/20  1\nRage I 1/0  1\nPierce I 1/0  1",
	"Weapon Set: Set 2\nWhirling Slash 18/0  1\nSwift Affliction I 1/0  1",
	"Herald of Thunder 18/0  1",
}
for i, text in ipairs(GROUPS) do
	build.skillsTab:PasteSocketGroup(text)
	if #build.skillsTab.socketGroupList < i then
		error("the recipe's skill is unknown to PoB: " .. text)
	end
end
build.mainSocketGroup = 1
build.buildFlag = true
runCallback("OnFrame")
return build:SaveDB("corpus")
