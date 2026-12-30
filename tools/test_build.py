"""Checks that the lists in build.py still fit the game, and that docs/ holds everything the page asks for."""
import json
import math
import re
import unittest

from bake import groups_of
from build import DATA, DIG, DIG_SMALL, HATS, PetBaker, add_dog_moves, bake_skin, family, is_pet
from cache import CACHE_DIR, CONFIGS, MODELS, NPC_GROUP, decode_model, decode_npc


class BuildTest(unittest.TestCase):
    def test_renamed_skins_and_puppies_join_their_pet(self):
        self.assertEqual([family(n) for n in ("Midnight", "Pug puppy", "Vorki")], ["Noon", "Pug", "Vorki"])

    def test_dogs_get_the_moves_of_their_menu_options(self):
        moves = {}
        for name, options in (("Husky", ["Dig", "Pet"]), ("Pug", ["Dig", "Pet"]), ("Pug puppy", ["Pet"]),
                              ("Vorki", ["Talk-to"])):
            npc = {"name": name, "ops": dict(enumerate(options)), "anims": {}}
            add_dog_moves(npc)
            moves[name] = npc["anims"].get("Dig"), len(npc["anims"])
        self.assertEqual(moves, {"Husky": (DIG, 3), "Pug": (DIG_SMALL, 3), "Pug puppy": (None, 2), "Vorki": (None, 0)})

    @unittest.skipUnless(CACHE_DIR.exists(), "needs RuneLite's game cache")
    def test_mr_mcgroots_horns_stay_whole_while_he_grazes(self):
        baker = PetBaker()
        npc = decode_npc(baker.cache.files(CONFIGS, NPC_GROUP)[16316])
        model, _ = baker.model(npc)
        _, poses = baker.frames(model, npc["anims"]["Idle"])
        horns = model.faces[-len(decode_model(baker.cache.container(MODELS, npc["models"][2])).faces):]
        self.assertEqual(npc["models"][2:], [61850])
        for verts, _ in poses:  # the corners that a horn shares with the head follow the head, a unit apart
            for a, b, _ in horns:
                self.assertAlmostEqual(math.dist(verts[a], verts[b]), math.dist(model.verts[a], model.verts[b]), delta=2)

    @unittest.skipUnless(CACHE_DIR.exists(), "needs RuneLite's game cache")
    def test_every_pet_of_the_menagerie_is_in_the_viewer(self):
        menagerie = 764  # the NPC category of pets that stand in a player's house
        npcs = {i: decode_npc(data) for i, data in PetBaker().cache.files(CONFIGS, NPC_GROUP).items()}
        shown = {npc["name"].lower() for i, npc in npcs.items() if is_pet(i, npc)}
        wanted = {npc["name"].lower() for npc in npcs.values() if npc.get("category") == menagerie and npc["models"]}
        self.assertEqual(wanted - shown, set())

    @unittest.skipUnless(CACHE_DIR.exists(), "needs RuneLite's game cache")
    def test_christmas_looks_are_separate_skins(self):
        npcs = PetBaker().cache.files(CONFIGS, NPC_GROUP)
        for npc_id, look in ((16364, "party hat"), (16385, "Christmas outfit")):  # Chihuahua, Bernese Mountain Dog
            skin, festive, _, _ = bake_skin(npc_id, decode_npc(npcs[npc_id]))
            self.assertEqual(festive["name"], look)
            self.assertNotEqual((skin["c"], skin.get("body")), (festive["c"], festive.get("body")))

    @unittest.skipUnless(CACHE_DIR.exists(), "needs RuneLite's game cache")
    def test_a_hat_is_never_painted_under_the_whole_body(self):
        baker = PetBaker()
        npcs = {i: decode_npc(data) for i, data in baker.cache.files(CONFIGS, NPC_GROUP).items()}
        hidden = []
        for npc_id, npc in npcs.items():
            if is_pet(npc_id, npc) and HATS.keys() & set(npc["models"]):
                model, body_faces = baker.model(npc)
                if min(model.priorities[body_faces:]) < min(model.priorities[:body_faces]):
                    hidden.append(npc["name"])
        self.assertEqual(hidden, [])


class SiteTest(unittest.TestCase):
    def test_the_packs_hold_everything_that_the_skins_need(self):
        index = json.loads((DATA / "index.json").read_text())
        held = {key for entries in index["packs"].values() for key, _ in entries}
        needed = {texture["px"] for texture in index["textures"].values()}
        for pet in index["pets"]:
            needed.update(*groups_of(pet["skins"]))
        self.assertEqual(held, needed)

    def test_the_folder_holds_the_packs_and_nothing_else(self):
        packs = json.loads((DATA / "index.json").read_text())["packs"]
        sizes = {file.name: file.stat().st_size for file in DATA.iterdir() if file.name != "index.json"}
        self.assertEqual(sizes, {name: sum(size for _, size in entries) for name, entries in packs.items()})

    def test_the_page_loads_nothing_from_other_sites(self):
        files = [file for file in DATA.parent.iterdir() if file.suffix in (".html", ".css", ".js")]
        links = {link for file in files for link in re.findall(r"https?://[^/\"'`]+", file.read_text())}
        # The wiki is a link to click, and w3.org is the name of the SVG format in the icon.
        self.assertEqual(links, {"https://oldschool.runescape.wiki", "http://www.w3.org"})


if __name__ == "__main__":
    unittest.main()
