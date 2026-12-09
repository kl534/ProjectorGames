// Bumper Blast's WebGL 2 renderer: draws the scene bumper-blast-models.js describes on the game's canvas. First the solid
// things with depth, lit in each world's light (a warm key light, a sky-and-ground ambient, a rim of the world's colour
// round every edge, gloss), their looks worked out per pixel (planet bands, candy stripes, trampoline rings, lollipop
// swirls, the jackpot's whirl, a rainbow, or a texture), fading into the world's haze with distance; then see-through
// decals (faces, shadows); then light added on top (haloes, sparkles, lit zones, the balls' rainbow trails). The
// textures are canvases painted by bumper-blast-art.js, asked for by name.
//
// The picture is drawn only when the game asks (every frame of a swing, once while players aim).

import { MESHES, PALETTES, cameraFor, trailStrip } from './bumper-blast-models.js';

const VERTEX = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
uniform mat4 uModel;
uniform mat4 uViewProj;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(transpose(inverse(uModel))) * aNormal;
  vUv = aUv;
  gl_Position = uViewProj * world;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
uniform vec3 uColour;
uniform vec3 uSecond;
uniform int uLook; // 0 plain, 1 bands, 2 stripes, 3 rings, 4 swirl, 5 portal, 6 tex, 7 rainbow
uniform int uPass; // 0 solid (lit), 1 decal (texture over), 2 glow (added light)
uniform float uShine;
uniform float uGlow;
uniform float uAlpha;
uniform float uSpin;
uniform vec3 uEye;
uniform vec3 uLight;
uniform vec3 uLightColour;
uniform vec3 uAmbientTop;
uniform vec3 uAmbientLow;
uniform vec3 uRim;
uniform vec3 uFog;
uniform vec2 uFogRange;
uniform sampler2D uTex;
out vec4 outColour;

vec3 hue(float h) {
  return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}

void main() {
  if (uPass == 1) {
    vec4 t = texture(uTex, vUv);
    float a = t.a * uAlpha;
    if (a < 0.01) discard;
    outColour = vec4(t.rgb * uColour, a);
    return;
  }
  if (uPass == 2) {
    vec4 t = texture(uTex, vUv);
    outColour = vec4(uColour * t.rgb * t.a * uAlpha, 1.0);
    return;
  }
  vec3 base = uColour;
  float glow = uGlow;
  if (uLook == 1) {
    float b = 0.5 + 0.5 * sin(vUv.y * 34.0 + sin(vUv.x * 12.566) * 0.6);
    base = mix(uColour, uSecond, smoothstep(0.35, 0.65, b));
  } else if (uLook == 2) {
    float s = fract((vUv.x * 2.0 + vUv.y * 0.9) * 4.0 + uSpin);
    base = mix(uColour, uSecond, smoothstep(0.45, 0.5, s) - smoothstep(0.95, 1.0, s));
  } else if (uLook == 3) {
    float d = length(vUv - 0.5) * 2.0;
    float r = fract(d * 3.5);
    base = mix(uColour, uSecond, smoothstep(0.4, 0.5, r) - smoothstep(0.6, 0.7, r));
    base *= 0.85 + 0.15 * (1.0 - d);
  } else if (uLook == 4) {
    vec2 c = vUv - 0.5;
    float a = atan(c.y, c.x);
    float s = fract(a / 6.2832 * 3.0 + length(c) * 5.0 + uSpin);
    base = mix(uColour, uSecond, smoothstep(0.4, 0.5, s) - smoothstep(0.9, 1.0, s));
  } else if (uLook == 5) {
    vec2 c = vUv - 0.5;
    float d = length(c) * 2.0;
    float a = atan(c.y, c.x);
    float s = 0.5 + 0.5 * sin(a * 3.0 + d * 10.0 - uSpin * 2.0);
    base = mix(uColour, uSecond, s) * (0.25 + 0.75 * smoothstep(0.0, 0.8, d)) + vec3(1.0, 0.95, 0.8) * (1.0 - smoothstep(0.0, 0.25, d)) * 0.6;
  } else if (uLook == 6) {
    base = texture(uTex, vUv).rgb * uColour;
  } else if (uLook == 7) {
    vec2 c = vUv - 0.5;
    base = mix(hue(atan(c.y, c.x) / 6.2832 + uSpin * 0.17), vec3(1.0), 0.15);
  }
  vec3 n = normalize(vNormal);
  vec3 toEye = normalize(uEye - vWorld);
  if (dot(n, toEye) < 0.0) n = -n;
  float diffuse = max(dot(n, uLight), 0.0);
  vec3 ambient = mix(uAmbientLow, uAmbientTop, 0.5 + 0.5 * n.y);
  vec3 lit = base * (ambient * 0.55 + uLightColour * (0.25 + 0.75 * diffuse) * 0.75);
  float spec = pow(max(dot(n, normalize(uLight + toEye)), 0.0), 40.0) * uShine;
  float rim = pow(1.0 - max(dot(n, toEye), 0.0), 3.0);
  vec3 colour = lit + uLightColour * spec * 0.9 + uRim * rim * 0.45 * (0.3 + uShine);
  colour = mix(colour, base * 1.15 + vec3(0.08), glow);
  float dist = length(uEye - vWorld);
  colour = mix(colour, uFog, smoothstep(uFogRange.x, uFogRange.y, dist) * (1.0 - glow * 0.7));
  outColour = vec4(colour, uAlpha);
}`;

const TRAIL_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aAlong;
uniform mat4 uViewProj;
out float vAlong;
void main() {
  vAlong = aAlong;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const TRAIL_FRAGMENT = `#version 300 es
precision highp float;
in float vAlong;
uniform float uHue;
out vec4 outColour;
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
void main() {
  float fade = (1.0 - vAlong) * (1.0 - vAlong);
  outColour = vec4(hue(uHue + vAlong * 0.9) * fade * 0.9 + vec3(0.25) * fade * (1.0 - vAlong), 1.0);
}`;

const LOOKS = { plain: 0, bands: 1, stripes: 2, rings: 3, swirl: 4, portal: 5, tex: 6, rainbow: 7 };

function compile(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'link');
  const uniforms = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const { name } = gl.getActiveUniform(program, i);
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

export class BumperRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {(name: string, worldId: string) => HTMLCanvasElement} paint paints a texture by name, for a world
   */
  constructor(canvas, paint) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL 2 is not available');
    this.canvas = canvas;
    this.gl = gl;
    this.paint = paint;
    this.main = compile(gl, VERTEX, FRAGMENT);
    this.trail = compile(gl, TRAIL_VERTEX, TRAIL_FRAGMENT);
    this.meshes = {};
    for (const [name, make] of Object.entries(MESHES)) this.meshes[name] = this.upload(make());
    // The trails' ribbon, filled in each frame.
    this.trailVao = gl.createVertexArray();
    gl.bindVertexArray(this.trailVao);
    this.trailPositions = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.trailPositions);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.trailAlong = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.trailAlong);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.textures = new Map(); // `${world}:${name}` → texture
  }

  upload(mesh) {
    const { gl } = this;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    [[mesh.positions, 3], [mesh.normals, 3], [mesh.uvs, 2]].forEach(([data, size], i) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0);
    });
    const indices = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: mesh.indices.length };
  }

  /** A texture by name for a world, painted the first time it is asked for. */
  texture(name, worldId) {
    const key = `${worldId}:${name}`;
    if (this.textures.has(key)) return this.textures.get(key);
    const { gl } = this;
    const canvas = this.paint(name, worldId);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // The canvas's top row at the top of a quad (v = 1).
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    this.textures.set(key, texture);
    return texture;
  }

  /**
   * Draws a scene.
   * @param {import('./bumper-blast-models.js').Scene} scene
   * @param {string} worldId
   */
  draw(scene, worldId) {
    const { gl, canvas } = this;
    const aspect = canvas.width / canvas.height || 1;
    const camera = cameraFor(aspect);
    const pal = PALETTES[worldId];
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(...pal.fog, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.CULL_FACE);
    // Everything else.
    const u = this.main.uniforms;
    gl.useProgram(this.main.program);
    gl.uniformMatrix4fv(u.uViewProj, false, camera.viewProj);
    gl.uniform3f(u.uEye, camera.eye.x, camera.eye.y, camera.eye.z);
    const light = [-0.35, 0.85, -0.4];
    const ll = Math.hypot(...light);
    gl.uniform3f(u.uLight, light[0] / ll, light[1] / ll, light[2] / ll);
    gl.uniform3fv(u.uLightColour, pal.light);
    gl.uniform3fv(u.uAmbientTop, pal.ambientTop);
    gl.uniform3fv(u.uAmbientLow, pal.ambientLow);
    gl.uniform3fv(u.uRim, pal.rim);
    gl.uniform3fv(u.uFog, pal.fog);
    gl.uniform2f(u.uFogRange, 50, 200);
    gl.uniform1i(u.uTex, 0);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.uniform1i(u.uPass, 0);
    for (const item of scene.solid) this.drawItem(item, worldId);

    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(u.uPass, 1);
    for (const item of scene.decals) this.drawItem(item, worldId);

    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform1i(u.uPass, 2);
    for (const item of scene.glows) this.drawItem(item, worldId);

    // The trails, added on top.
    if (scene.trails.length) {
      gl.useProgram(this.trail.program);
      gl.uniformMatrix4fv(this.trail.uniforms.uViewProj, false, camera.viewProj);
      gl.bindVertexArray(this.trailVao);
      for (const trail of scene.trails) {
        const strip = trailStrip(trail.points, camera.eye, trail.width);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.trailPositions);
        gl.bufferData(gl.ARRAY_BUFFER, strip.positions, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.trailAlong);
        gl.bufferData(gl.ARRAY_BUFFER, strip.along, gl.DYNAMIC_DRAW);
        gl.uniform1f(this.trail.uniforms.uHue, trail.hue / 360);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, strip.along.length);
      }
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  drawItem(item, worldId) {
    const { gl } = this;
    const u = this.main.uniforms;
    const mesh = this.meshes[item.mesh];
    gl.uniformMatrix4fv(u.uModel, false, item.model);
    gl.uniform3fv(u.uColour, item.colour);
    gl.uniform3fv(u.uSecond, item.second ?? item.colour);
    gl.uniform1i(u.uLook, LOOKS[item.look ?? 'plain']);
    gl.uniform1f(u.uShine, item.shine ?? 0);
    gl.uniform1f(u.uGlow, item.glow ?? 0);
    gl.uniform1f(u.uAlpha, item.alpha ?? 1);
    gl.uniform1f(u.uSpin, item.spin ?? 0);
    if (item.tex) gl.bindTexture(gl.TEXTURE_2D, this.texture(item.tex, worldId));
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
  }
}
