// The page: the list of pets, their skins and moves, and the player.
import { START_VIEW, createCamera } from "./camera.js";
import { loadIndex } from "./data.js";
import { loadAnim, loadSkin } from "./model.js";
import { TICK, createRenderer } from "./renderer.js";

const THUMB = 144; // pixels
const $ = id => document.getElementById(id);
const canvas = $("gl"), camera = createCamera(canvas);
let pets = [], renderer = null; // filled by start()
let current = null, selection = 0, clock = 0, paused = false, spinning = false;

// --- Pictures on the buttons ---

/** Draws a skin's first frame on the main canvas and copies it out; the next animation frame repaints the canvas. */
async function drawThumbnail(skin, target) {
  const mesh = await loadSkin(skin, renderer.loadTexture), { frames } = await loadAnim(skin.anims[0], mesh);
  const { width, height } = canvas;
  canvas.width = canvas.height = target.width = target.height = THUMB;
  renderer.draw(mesh, frames[0], { ...START_VIEW, zoom: 1.6 }, 0);
  target.getContext("2d").drawImage(canvas, 0, 0);
  canvas.width = width;
  canvas.height = height;
  if (current) render();
}

const skinOf = new WeakMap(); // canvas on a button -> its skin
const inSight = new IntersectionObserver(entries => entries.forEach(({ isIntersecting, target }) => {
  if (!isIntersecting) return;
  inSight.unobserve(target);
  drawThumbnail(skinOf.get(target), target).catch(console.error); // the button still has its name
}));

function button(label, onclick, skin) {
  const b = document.createElement("button");
  b.type = "button";
  b.onclick = onclick;
  if (skin) {
    const picture = document.createElement("canvas");
    picture.setAttribute("aria-hidden", "true");
    skinOf.set(picture, skin);
    b.append(picture);
    inSight.observe(picture);
  }
  b.append(label);
  return b;
}

const press = (box, index) =>
  [...box.querySelectorAll("button")].forEach((b, i) => b.setAttribute("aria-pressed", i === index));

// --- What is on screen ---

function showPet(index, skinIndex = 0, wanted = {}) {
  const pet = pets[index];
  press($("list"), index);
  camera.reset();
  // One skin needs no choice, and its picture is already in the list.
  const skins = pet.skins.map((skin, i) => button(skin.name, () => showSkin(pet, i), skin));
  $("skins").replaceChildren(...skins.length > 1 ? skins : []);
  return showSkin(pet, skinIndex, wanted);
}

/** Shows a skin with the wanted animation, or else the one that is on now, and stops at the wanted frame if there is one. */
async function showSkin(pet, index, { animName, frame } = {}) {
  const skin = pet.skins[index], mine = ++selection;
  if (!current?.anim.emote) animName ??= current?.anim.name;
  const anim = skin.anims.find(a => a.name === animName) ?? skin.anims[0];
  const slow = setTimeout(() => { if (mine === selection) $("info").textContent = "Loading…"; }, 200);
  try {
    const mesh = await loadSkin(skin, renderer.loadTexture), motion = await loadAnim(anim, mesh);
    if (mine !== selection) return; // something else was picked while this loaded
    current = { skin, mesh, motion, anim };
  } catch (error) {
    console.error(error);
    if (mine === selection) $("info").textContent = "Could not load this pet";
    return;
  } finally {
    clearTimeout(slow);
  }
  clock = 0;
  $("info").textContent = "";
  $("name").textContent = skin.name;
  // The wiki finds the page by NPC number, and searches for the name if it does not know the number.
  $("wiki").href = "https://oldschool.runescape.wiki/w/Special:Lookup?"
    + new URLSearchParams({ type: "npc", id: skin.id, name: pet.name });
  press($("skins"), index);
  showMoves(pet, index);
  if (frame >= 1 && frame <= current.motion.ticks.length) showFrame(Math.floor(frame) - 1);
  else writeAddress();
}

/** Fills the row with moves. The keyboard focus stays on the move that was picked. */
function showMoves(pet, index) {
  const { skin, anim } = current, pick = animName => showSkin(pet, index, { animName });
  const emotes = skin.anims.filter(a => a.emote), listed = emotes.length > 1 ? emotes : [];
  const single = skin.anims.filter(a => !listed.includes(a)), hadFocus = $("anims").contains(document.activeElement);
  const parts = single.map(a => button(a.name, () => pick(a.name)));
  if (listed.length) parts.push(movePicker(listed, anim, pick));
  $("anims").replaceChildren(...parts);
  press($("anims"), single.indexOf(anim));
  if (hadFocus) (parts[single.indexOf(anim)] ?? parts.at(-1)).focus();
}

/** The game data does not say which boss moves are the pet's emotes, so all of them can be picked. */
function movePicker(emotes, anim, onpick) {
  const select = document.createElement("select"), seconds = a => a.t.reduce((x, y) => x + y, 0) * TICK / 1000;
  select.setAttribute("aria-label", "Emotes and boss moves");
  select.append(new Option("Emotes and boss moves", ""),
    ...emotes.map(a => new Option(`${a.name}, ${seconds(a).toFixed(1)} s`, a.name)));
  select.options[0].disabled = true;
  select.value = anim.emote ? anim.name : "";
  select.className = anim.emote ? "on" : "";
  select.onchange = () => onpick(select.value);
  return select;
}

// --- The address keeps what is on screen, so a reload or a copied link brings it back ---

function writeAddress() {
  const fields = { look: current.skin.name, anim: current.anim.id ?? "", ...paused && { frame: frameNow() + 1 } };
  history.replaceState(null, "", "#" + new URLSearchParams(fields));
}

function openAddress() {
  const fields = new URLSearchParams(location.hash.slice(1)), isWanted = skin => skin.name === fields.get("look");
  const index = Math.max(0, pets.findIndex(pet => pet.skins.some(isWanted))), { skins } = pets[index];
  const skinIndex = Math.max(0, skins.findIndex(isWanted));
  const anim = skins[skinIndex].anims.find(({ id }) => String(id) === fields.get("anim"));
  setPaused(false);
  showPet(index, skinIndex, { animName: anim?.name, frame: Number(fields.get("frame")) });
  $("list").children[index].scrollIntoView({ block: "nearest" });
}

// --- Player ---

/** Index of the frame that shows now. */
function frameNow() {
  const { ticks, total } = current.motion;
  let tick = clock / TICK % total, i = 0;
  while (tick >= ticks[i] && i < ticks.length - 1) tick -= ticks[i++];
  return i;
}

function setPaused(value) {
  paused = value;
  $("pause").textContent = paused ? "Play" : "Pause";
  if (current) writeAddress();
}

function showFrame(index) {
  const { ticks } = current.motion, to = (index + ticks.length) % ticks.length;
  clock = (ticks.slice(0, to).reduce((a, b) => a + b, 0) + 0.5) * TICK; // half a tick in, clear of rounding
  setPaused(true);
}

function render() {
  const { mesh, motion } = current, i = frameNow(), text = `Frame ${i + 1} of ${motion.ticks.length}`;
  if ($("frame").textContent !== text) $("frame").textContent = text;
  renderer.draw(mesh, motion.frames[i], camera.view, clock);
}

let last = 0;
function loop(now) {
  if (!paused) clock += now - last;
  if (spinning && !camera.isHeld()) camera.view.yaw += (now - last) * 0.0008;
  last = now;
  const [w, h] = [canvas.clientWidth, canvas.clientHeight].map(v => Math.max(1, Math.round(v * devicePixelRatio)));
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  if (current) render();
  requestAnimationFrame(loop);
}

// --- Start ---

function listEntry(pet, index) {
  const b = button(pet.name, () => showPet(index), pet.skins[0]);
  if (pet.skins.length > 1) {
    const count = document.createElement("small");
    count.textContent = pet.skins.length;
    count.title = `${pet.skins.length} skins`;
    b.append(count);
  }
  return b;
}

function search(text) {
  const query = text.trim().toLowerCase(), fits = ({ name }) => name.toLowerCase().includes(query);
  [...$("list").children].forEach((b, i) => b.hidden = !fits(pets[i]) && !pets[i].skins.some(fits));
}

function connectButtons() {
  $("in").onclick = () => camera.zoom(1.25);
  $("out").onclick = () => camera.zoom(1 / 1.25);
  $("reset").onclick = camera.reset;
  $("spin").onclick = () => $("spin").setAttribute("aria-pressed", spinning = !spinning);
  $("pause").onclick = () => setPaused(!paused);
  $("back").onclick = () => current && showFrame(frameNow() - 1);
  $("next").onclick = () => current && showFrame(frameNow() + 1);
  $("search").oninput = e => search(e.target.value);
}

async function start() {
  const index = await loadIndex();
  pets = index.pets;
  renderer = createRenderer(canvas, index.textures);
  $("list").append(...pets.map(listEntry));
  connectButtons();
  onhashchange = openAddress;
  openAddress();
  requestAnimationFrame(loop);
}

start().catch(error => {
  console.error(error);
  $("name").textContent = error.message === "no WebGL" ? "This browser has no WebGL" : "Could not load the pets";
});
