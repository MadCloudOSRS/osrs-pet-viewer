// Turns the blobs of a skin into a mesh with its animations.
import { blob, once, lowerNeighbours, unpack16 } from "./data.js";

const loaded = new Map(); // animations, as promises

/** Returns the frames of an animation, each with its vertices and, if faces fade in it, their alphas. */
export function loadAnim(anim, mesh) {
  const faceCount = mesh.alphas.length;
  return once(loaded, mesh.key + anim.v + (anim.a ?? ""), async () => {
    const buffer = await blob(anim.v), size = buffer.byteLength / 2 / anim.t.length, count = size / 3;
    mesh.links ??= lowerNeighbours(mesh.faces, count);
    const planes = unpack16(buffer, mesh.links), verts = new Int16Array(planes.length);
    for (let i = size; i < planes.length; i++) planes[i] += planes[i - size];
    for (let i = 0; i < verts.length; i++) {
      const frame = Math.floor(i / size) * size, at = i - frame;
      verts[i] = planes[frame + at % 3 * count + Math.floor(at / 3)];
    }
    const fades = anim.a && new Uint8Array(await blob(anim.a));
    return { ticks: anim.t, total: anim.t.reduce((a, b) => a + b, 0),
      frames: anim.t.map((_, i) => ({ verts: verts.subarray(i * size, (i + 1) * size),
        alphas: fades && fades.subarray(i * faceCount, (i + 1) * faceCount) })) };
  });
}

/**
 * Fits the camera to everything the pet shows in these frames, but for the parts that a model folds away until it needs
 * them: those are tiny and can be far off.
 */
function fitCamera(mesh, frames) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], { faces } = mesh;
  for (const { verts, alphas } of frames) {
    const areas = Float64Array.from(alphas ?? mesh.alphas, (alpha, f) => {
      if (alpha >= 254 || f >= mesh.body) return 0;
      const [a, b, c] = [0, 1, 2].map(i => verts.subarray(faces[f * 3 + i] * 3, faces[f * 3 + i] * 3 + 3));
      const u = [0, 1, 2].map(k => b[k] - a[k]), v = [0, 1, 2].map(k => c[k] - a[k]);
      return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    });
    const tiny = areas.reduce((sum, area) => sum + area, 0) / 10000;
    areas.forEach((area, f) => {
      if (area > tiny) for (let i = f * 3; i < f * 3 + 3; i++) for (let k = 0; k < 3; k++) {
        low[k] = Math.min(low[k], verts[faces[i] * 3 + k]);
        high[k] = Math.max(high[k], verts[faces[i] * 3 + k]);
      }
    });
  }
  const size = low.map((v, k) => (high[k] - v) * mesh.scale[k === 1 ? 1 : 0] / 2);
  mesh.center = low.map((v, k) => (high[k] + v) / 2 * mesh.scale[k === 1 ? 1 : 0]);
  mesh.radius = Math.hypot(...size) || 1;
}

/** Returns the mesh of a skin. `loadTexture` turns the id of a texture into what the renderer needs. */
export async function loadSkin(skin, loadTexture) {
  const [f, c, a, p, uv, textured] =
    await Promise.all(["f", "c", "a", "p", "uv", "textured"].map(name => skin[name] && blob(skin[name])));
  const mesh = {
    key: skin.f, scale: skin.scale, body: skin.body ?? a.byteLength,
    faces: unpack16(f, Array.from({ length: f.byteLength / 2 }, (_, i) => i ? [i - 1] : [])),
    colors: new Uint8Array(c), alphas: new Uint8Array(a), priorities: new Uint8Array(p),
    uv: uv && new Float32Array(uv), textured: textured && new Uint8Array(textured),
    texture: uv && await loadTexture(skin.tex),
  };
  fitCamera(mesh, (await loadAnim(skin.anims[0], mesh)).frames);
  return mesh;
}
