"""Bakes every OSRS pet from RuneLite's local game cache into docs/data, for the page in docs/."""
from multiprocessing import Pool
from pathlib import Path

from bake import Baker, groups_of, open_cache, skeleton_of, write_data
from cache import CONFIGS, NPC_GROUP, Cache, decode_npc

DATA = Path(__file__).parent.parent / "docs/data"
WORKERS = 6
# Item-only pets, shown through their menagerie NPC: pet rock, fishbowls, Humphrey Dumphrey, Spooky chair,
# Mayor of Catherby and the seven looks of Archibald.
STATIC_PETS = {6657, 6658, 6659, 6660, 14517, 14815, 15050, 15586, 15588, 15591, 15593, 15595, 15597, 15599}
# Hats the game adds to pets around Christmas, as separate models after the pet's own.
HATS = {
    **dict.fromkeys([10341, 41446, 41451, 41461, 41466, 41468, 41469, 43084, 50071, 59888, 59889, 59894, 63100, 63116,
                     63133, 63138, 63142], "Santa hat"),
    **dict.fromkeys([41447, 41452, 41453, 41454, 41460, 63141, 63143, *range(63153, 63175)], "party hat"),
    41464: "Christmas hats",  # the three heads of Prince Black Dragon
}
# Dogs whose Christmas outfit is part of the body model. Dressed model id -> the same dog without the outfit.
OUTFITS = {63148: 55846, 63149: 55848, 63150: 61989, 61971: 55852, 63151: 55853, 63152: 61995}
# Vertices that carry the wrong bone label in the game's own models, so they stay behind when their body part moves:
# the horns of Mr McGroot and a spike on Chaos Elemental Jr. Model id -> {wrong label: label of the vertices around it}.
LABEL_FIXES = {61850: {84: 40, 255: 40}, 28256: {255: 35}}
# The dogs' moves, as sequence ids. RuneLite names the two digs DOG_UPDATE_DIG and DOG_UPDATE_DIG_SMALL. Nothing in the game
# data names the move for Pet, so the two that fit are both offered.
DIG, DIG_SMALL = 14498, 14499
PETTED = {"Pet, head down": 7270, "Pet, head up": 6562}
# Their paws would sink into the ground with the normal dig.
SHORT_DOGS = {"Chihuahua", "Corgi", "Pug", "Spaniel", "Yorkie"}
CATS = ["Kitten", "Cat", "Overgrown cat", "Lazy cat", "Wily cat",
        "Hell-kitten", "Hellcat", "Overgrown hellcat", "Lazy hellcat", "Wily hellcat"]
# Pets whose skins have a different name. Skins with the same name are grouped automatically.
FAMILIES = {
    "Cat": CATS,
    "Baby Mole": ["Baby Mole-rat"],
    "Dark core": ["Corporeal Critter"],
    "TzRek-Jad": ["JalRek-Jad"],
    "Jal-Nib-Rek": ["TzRek-Zuk"],
    "Heron": ["Great blue heron"],
    "Rift guardian": ["Greatish guardian"],
    "Rocky": ["Red", "Ziggy"],
    "Beaver": ["Pheasant", "Fox"],
    "Giant Squirrel": ["Dark Squirrel", "Bone Squirrel"],
    "Olmlet": ["Puppadile", "Tektiny", "Enraged Tektiny", "Vanguard", "Vasa Minirio", "Vespina", "Flying Vespina"],
    "Noon": ["Midnight"],
    "Lil' Zik": ["Lil' Maiden", "Lil' Bloat", "Lil' Nylo", "Lil' Sot", "Lil' Xarp"],
    "Youngllef": ["Corrupted Youngllef"],
    "Little Nightmare": ["Little Parasite"],
    "Lil' Creator": ["Lil' Destructor"],
    "Tumeken's Guardian": ["Elidinis' Guardian", "Tumeken's Damaged Guardian", "Elidinis' Damaged Guardian",
                           "Zebo", "Kephriti", "Babi", "Akkhito"],
    "Nid": ["Rax"],
    "Bran": ["Ric"],
    "Gull": ["Gulliver"],
    # Not on the wiki's metamorphosis page: grouped because the cache lists them together with the same Metamorph option.
    "Orion": ["Xari", "Archie", "Chubbles", "Cole", "Zeke", "Mimi", "Dork"],
}
FAMILY_OF = {name: pet for pet, names in FAMILIES.items() for name in names}


def family(name):
    return FAMILY_OF.get(name) or name.removesuffix(" puppy")


class PetBaker(Baker):
    hats, label_fixes = HATS, LABEL_FIXES


def is_pet(npc_id, npc):
    can_pick_up = any(op.lower() == "pick-up" for op in npc["ops"].values())
    return npc_id in STATIC_PETS or npc["follower"] and can_pick_up


def add_emotes(npcs, pool):
    """Gives pets with an Emote option the other sequences on their skeleton.

    The game server picks the emote, so the cache does not name it. Emotes are moves of the pet's boss, which share
    the pet's skeleton.
    """
    _, seqs = open_cache()
    skeletons = dict(zip(seqs, pool.map(skeleton_of, seqs, chunksize=100)))
    for npc in npcs:
        skeleton = skeletons.get(npc["anims"].get("Idle"))
        if "Emote" in npc["ops"].values() and skeleton is not None:
            npc["emotes"] = [i for i, other in skeletons.items() if other == skeleton and i not in npc["anims"].values()]


def add_dog_moves(npc):
    options = npc["ops"].values()
    if "Dig" in options:
        npc["anims"]["Dig"] = DIG_SMALL if npc["name"] in SHORT_DOGS else DIG
    if "Pet" in options:
        npc["anims"] |= PETTED


def bake_skin(npc_id, npc):
    """Returns the skin, its Christmas version or None, and the data both use."""
    baker = PetBaker()
    skin, festive = baker.skin(npc_id, npc), None
    if "body" in skin:
        festive = {key: value for key, value in skin.items() if key != "body"}
        festive["name"] = next(HATS[i] for i in npc["models"] if i in HATS)
    elif OUTFITS.keys() & set(npc["models"]):
        festive = {**skin, "name": "Christmas outfit"}
        skin = baker.skin(npc_id, {**npc, "models": [OUTFITS.get(i, i) for i in npc["models"]]})
    return skin, festive, baker.blobs, baker.textures


def check_families(pets):
    """A renamed skin would otherwise turn into a pet of its own without anyone noticing."""
    unknown = [name for pet, names in FAMILIES.items() for name in [pet, *names]
               if name not in {skin["name"] for skin in pets.get(pet, [])}]
    if unknown:
        raise ValueError(f"FAMILIES names that are not in the cache: {unknown}")


def listing(pet, skins, festives):
    """Returns the pet's skins in order, with a number after equal names, and then the Christmas versions."""
    order = CATS if pet == "Cat" else [pet, *FAMILIES.get(pet, [])]
    skins = sorted(skins, key=lambda s: (order.index(s["name"]) if s["name"] in order else len(order), s["id"]))
    names = [skin["name"] for skin in skins]
    for at, skin in enumerate(skins):
        if names.count(names[at]) > 1:
            skin["name"] += f" {names[:at + 1].count(names[at])}"
    dressed = [{**festive, "name": f"{skin['name']}, {festive['name']}"}
               for skin in skins if (festive := festives[skin["id"]])]
    return {"name": pet, "skins": skins + dressed}


def main():
    npcs = {i: decode_npc(data) for i, data in Cache().files(CONFIGS, NPC_GROUP).items()}
    found = [(i, npc) for i, npc in npcs.items() if is_pet(i, npc)]
    for _, npc in found:
        add_dog_moves(npc)
    pets, festives, blobs, textures = {}, {}, {}, {}
    with Pool(WORKERS) as pool:
        add_emotes([npc for _, npc in found], pool)
        found.sort(key=lambda item: -len(item[1].get("emotes", [])))  # longest jobs first keeps every worker busy
        for (_, npc), (skin, festive, skin_blobs, skin_textures) in zip(found, pool.starmap(bake_skin, found, chunksize=1)):
            pets.setdefault(family(npc["name"]), []).append(skin)
            festives[skin["id"]] = festive
            blobs |= skin_blobs
            textures |= skin_textures
    check_families(pets)
    listed = [listing(pet, skins, festives) for pet, skins in sorted(pets.items(), key=lambda item: item[0].lower())]
    groups = [[texture["px"] for texture in textures.values()]]
    for pet in listed:
        groups += groups_of(pet["skins"])
    write_data(DATA, {"pets": listed, "textures": textures}, groups, blobs)
    print(f"{len(listed)} pets, {sum(len(pet['skins']) for pet in listed)} skins, "
          f"{sum(len(data) for data in blobs.values()) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
