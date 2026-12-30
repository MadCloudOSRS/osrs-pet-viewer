// Draws a mesh with WebGL. Faces arrive already projected and sorted, so the shaders only colour them.
import { blob, once } from "./data.js";

export const TICK = 20; // ms per animation tick in the game
const STRIDE = 11; // numbers per corner: position 4, colour 4, texture 3
const VERTEX = `
  attribute vec4 pos; attribute vec4 color; attribute vec3 uv;
  varying vec4 vColor; varying vec3 vUv;
  void main() { gl_Position = pos; vColor = color; vUv = uv; }`;
const FRAGMENT = `
  precision mediump float;
  varying vec4 vColor; varying vec3 vUv;
  uniform sampler2D tex; uniform vec2 scroll;
  void main() {
    vec4 c = vColor;
    if (vUv.z > 0.5) c *= texture2D(tex, vUv.xy + scroll);
    gl_FragColor = vec4(c.rgb * c.a, c.a);
  }`;

function shader(gl, type, source) {
  const s = gl.createShader(type);
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

/** Sets up the canvas for `draw` and returns where the shader takes the scroll of the texture. */
function prepare(gl) {
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, shader(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  [["pos", 4, 0], ["color", 4, 4], ["uv", 3, 8]].forEach(([name, size, offset]) => {
    const at = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
  });
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return gl.getUniformLocation(program, "scroll");
}

/** The game's own draw order: back to front, but grouped by face priority; 10 and 11 slot in by depth. */
function drawOrder(visible, depth, priorities) {
  visible.sort((a, b) => depth[b] - depth[a]);
  const groups = Array.from({ length: 12 }, () => []);
  for (const f of visible) groups[priorities[f]].push(f);
  const mean = (a, b) => {
    const both = [...groups[a], ...groups[b]];
    return both.length ? both.reduce((sum, f) => sum + depth[f], 0) / both.length : 0;
  };
  const limits = { 0: mean(1, 2), 3: mean(3, 4), 5: mean(6, 8) };
  const floating = [...groups[10], ...groups[11]], order = [];
  let next = 0;
  for (let p = 0; p < 10; p++) {
    if (p in limits) while (next < floating.length && depth[floating[next]] > limits[p]) order.push(floating[next++]);
    order.push(...groups[p]);
  }
  return order.concat(floating.slice(next));
}

/** Returns each vertex as x, y and depth, before the division by that depth. */
function project(mesh, verts, view, aspect) {
  const [sy, cy, sp, cp] = [Math.sin(view.yaw), Math.cos(view.yaw), Math.sin(view.pitch), Math.cos(view.pitch)];
  const distance = mesh.radius * 4, lens = 3.6 * view.zoom;
  const fitX = lens / Math.max(aspect, 1), fitY = lens * Math.min(aspect, 1);
  const clip = new Float32Array(verts.length);
  for (let i = 0; i < verts.length; i += 3) {
    const x = verts[i] * mesh.scale[0] - mesh.center[0], y = verts[i + 1] * mesh.scale[1] - mesh.center[1];
    const z = verts[i + 2] * mesh.scale[0] - mesh.center[2];
    const rx = x * cy + z * sy, rz = z * cy - x * sy, depth = y * sp + rz * cp + distance;
    clip[i] = rx * fitX + view.x * depth;
    clip[i + 1] = -(y * cp - rz * sp) * fitY + view.y * depth;
    clip[i + 2] = depth;
  }
  return clip;
}

/** Returns the faces that are turned to the camera, in the order to draw them. */
function visibleFaces(mesh, alphas, clip) {
  const { faces } = mesh, visible = [], depth = new Float32Array(alphas.length);
  for (let f = 0; f < mesh.body; f++) {
    if (alphas[f] >= 254) continue;
    const [a, b, c] = [faces[f * 3] * 3, faces[f * 3 + 1] * 3, faces[f * 3 + 2] * 3];
    const [ax, ay, bx, by, cx, cy2] = [a, b, c].flatMap(i => [clip[i] / clip[i + 2], clip[i + 1] / clip[i + 2]]);
    if ((bx - ax) * (cy2 - ay) - (by - ay) * (cx - ax) <= 0) continue; // faces away from the camera
    depth[f] = Math.floor((clip[a + 2] + clip[b + 2] + clip[c + 2]) / 3); // whole units: ties keep the model's order
    visible.push(f);
  }
  return drawOrder(visible, depth, mesh.priorities);
}

export function createRenderer(canvas, textures) {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error("no WebGL");
  const scrollAt = prepare(gl), loaded = new Map();

  const loadTexture = id => once(loaded, id, async () => {
    const { w, h, px, dir, speed } = textures[id], pixels = new Uint8Array(await blob(px));
    const handle = gl.createTexture(), step = speed / 128;
    gl.bindTexture(gl.TEXTURE_2D, handle);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.generateMipmap(gl.TEXTURE_2D);
    return { handle, scroll: [[0, 0], [0, -step], [-step, 0], [0, step], [step, 0]][dir] ?? [0, 0] };
  });

  function draw(mesh, frame, view, time) {
    const { width, height } = canvas, { faces, colors, uv, textured } = mesh, alphas = frame.alphas || mesh.alphas;
    const clip = project(mesh, frame.verts, view, width / height), order = visibleFaces(mesh, alphas, clip);
    const out = new Float32Array(order.length * 3 * STRIDE);
    let at = 0;
    for (const f of order) for (let corner = f * 3; corner < f * 3 + 3; corner++) {
      const v = faces[corner] * 3;
      out.set([clip[v], clip[v + 1], 0, clip[v + 2],
        colors[corner * 3] / 255, colors[corner * 3 + 1] / 255, colors[corner * 3 + 2] / 255, 1 - alphas[f] / 255,
        uv ? uv[corner * 2] : 0, uv ? uv[corner * 2 + 1] : 0, textured ? textured[f] : 0], at);
      at += STRIDE;
    }
    if (mesh.texture) {
      gl.bindTexture(gl.TEXTURE_2D, mesh.texture.handle);
      gl.uniform2fv(scrollAt, mesh.texture.scroll.map(s => s * time / TICK % 1));
    }
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bufferData(gl.ARRAY_BUFFER, out, gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, out.length / STRIDE);
  }

  return { draw, loadTexture };
}
