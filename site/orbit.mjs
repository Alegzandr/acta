/**
 * The planet behind the first screen: a gas giant and its rings, drawn in WebGL. Loaded by site.js once the page
 * is there, and only where WebGL runs on a graphics card. One unit is one CSS pixel, from the middle.
 */
import * as THREE from "three";

const root = document.documentElement;
const night = matchMedia("(prefers-color-scheme: dark)");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : night.matches);

const hero = document.querySelector(".hero");
const canvas = document.querySelector("#orbit");

// For every material: the time, the theme, and where the words are, as what is behind them fades.
const shared = {
  uTime: { value: 0 },
  uDark: { value: 1 },
  uRatio: { value: 1 },
  uSize: { value: new THREE.Vector2(1, 1) },
  uText: { value: new THREE.Vector4() },
  uSoft: { value: 200 },
};
const COMMON = /* glsl */ `
  uniform float uTime, uDark, uRatio;
  uniform vec2 uSize;
  uniform vec4 uText; uniform float uSoft;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * f * (f * (f * 6. - 15.) + 10.);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }`;
const FRAGMENT = /* glsl */ `
  // A pixel of the page, from the top left
  vec2 page() { return vec2(gl_FragCoord.x, uSize.y * uRatio - gl_FragCoord.y) / uRatio; }
  // 1 on the words, 0 away from them
  float onText() {
    vec2 p = page();
    vec2 d = max(uText.xy - p, p - uText.zw);
    return 1. - smoothstep(0., uSoft, max(d.x, d.y));
  }
  // Without this grain, dark gradients show as bands
  float grain() { return (hash(gl_FragCoord.xy * .713) - .5) / 200.; }`;
const material = (vertexShader, fragmentShader, more = {}, uniforms = {}) =>
  new THREE.ShaderMaterial({
    uniforms: { ...shared, ...uniforms },
    vertexShader: COMMON + vertexShader,
    fragmentShader: COMMON + FRAGMENT + fragmentShader,
    transparent: true,
    ...more,
  });

const NOISE3 = /* glsl */ `
  float hash3(vec3 p) { p = fract(p * vec3(.1031, .11369, .13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * f * (f * (f * 6. - 15.) + 10.);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float v = 0., a = .5; for (int n = 0; n < 6; n++) { v += a * noise3(p); p = p * 2.03 + 11.7; a *= .5; } return v; }`;

/** The clouds are painted once, in a texture: each picture then only reads it. */
const STRIPS = 16;
async function clouds(renderer, width, left) {
  const target = new THREE.WebGLRenderTarget(width, width / 2, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    wrapS: THREE.RepeatWrapping,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    depthBuffer: false,
  });
  const paint = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        ${NOISE3}
        void main() {
          float a = vUv.x * 6.2831853, b = (vUv.y - .5) * 3.14159265;
          vec3 p = vec3(cos(a) * cos(b), sin(b), sin(a) * cos(b));
          // Currents: the air is stretched along the parallels, then folded
          vec3 q = p * vec3(1.6, 7., 1.6);
          float w1 = fbm(q + 3.1), w2 = fbm(q * 1.7 + vec3(9.2, 1.3, 4.4) + w1 * 1.4);
          float lat = b + (w1 - .5) * .016 + (w2 - .5) * .012;
          // Eddies are born where two bands slide on each other
          float shear = abs(sin(lat * 17.));
          vec3 e = vec3(p.x, p.y * 3.2, p.z) * 7. + vec3(w2 * 2.4, w1 * 1.2, w2 * 2.4);
          float curl = fbm(e + fbm(e * 1.8) * 1.6);
          lat += (curl - .5) * .022 * (1. - shear);
          float broad = noise3(vec3(lat * 11., 2.7, 1.)), mid = noise3(vec3(lat * 31., 8.1, 4.)), fine = noise3(vec3(lat * 88., 3.3, 7.)), hair = noise3(vec3(lat * 230., 5.5, 2.));
          float v = broad * .44 + mid * .30 + fine * .17 + hair * .09;
          float thread = fbm(vec3(p.x * 5., lat * 95., p.z * 5.));
          v += (thread - .5) * .045 + (curl - .5) * .055;
          // A pale oval storm
          vec2 s = vec2(mod(a - 4.15 + 3.14159, 6.28318) - 3.14159, b + .33) / vec2(.085, .034);
          float ring = length(s + (w2 - .5) * .35);
          v = mix(v, .74 + sin(ring * 9. + atan(s.y, s.x) * 2.) * .035, (1. - smoothstep(.7, 1.05, ring)) * .7);
          v -= .07 * (1. - smoothstep(0., .22, abs(ring - 1.12)));
          v = smoothstep(.14, .90, v);
          vec3 deep = vec3(.47, .425, .385), body = vec3(.70, .645, .57), cream = vec3(.855, .805, .715), ice = vec3(.93, .905, .85);
          vec3 c = v < .4 ? mix(deep, body, v / .4) : v < .75 ? mix(body, cream, (v - .4) / .35) : mix(cream, ice, (v - .75) / .25);
          // The poles are colder
          c = mix(c, vec3(.50, .53, .56) * (.7 + v * .6), smoothstep(.75, 1.35, abs(b)) * .75);
          gl_FragColor = vec4(c, 1.);
        }`,
    }),
  );
  const scene = new THREE.Scene().add(paint);
  const eye = new THREE.Camera();
  target.scissorTest = true;
  // A strip at a time: painted at once, it would hold a slow machine for a second.
  for (let n = 0; n < STRIPS; n++) {
    await new Promise(requestAnimationFrame);
    if (left()) break;
    target.scissor.set(0, (n * width) / 2 / STRIPS, width, width / 2 / STRIPS);
    target.texture.generateMipmaps = n === STRIPS - 1;
    renderer.setRenderTarget(target);
    renderer.render(scene, eye);
    renderer.setRenderTarget(null);
  }
  paint.geometry.dispose();
  paint.material.dispose();
  if (!left()) return target.texture;
  target.dispose();
  return null;
}

const INNER = 1.24;
const OUTER = 2.28;
/** How dense the rings are, from the inside out, in radii of the planet as at Saturn. For them and for their shadow. */
function ringProfile() {
  const SIZE = 4096;
  const data = new Uint8Array(SIZE * 4);
  let state = 7;
  const random = () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  const wave = (count) => {
    const all = Float32Array.from({ length: count + 2 }, random);
    return (x) => {
      const i = Math.floor(x * count);
      const f = x * count - i;
      const g = f * f * (3 - 2 * f);
      return all[i] * (1 - g) + all[i + 1] * g;
    };
  };
  const [w1, w2, w3, w4, tint] = [14, 70, 320, 1500, 40].map(wave);
  const step = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let n = 0; n < SIZE; n++) {
    const x = n / SIZE;
    const r = INNER + (OUTER - INNER) * x;
    // The C ring, B and A with the Cassini division between them, and the Encke gap
    let base = r < 1.52 ? 0.1 + 0.22 * step(1.24, 1.52, r) : r < 1.95 ? 0.97 : r < 2.03 ? 0.1 : 0.74;
    base = r > 1.5 && r < 1.56 ? 0.3 + 0.67 * step(1.5, 1.56, r) : base;
    base *= 1 - 0.94 * step(0.006, 0.003, Math.abs(r - 2.214));
    const rough = 0.36 * (w1(x) - 0.5) + 0.42 * (w2(x) - 0.5) + 0.4 * (w3(x) - 0.5) + 0.22 * (w4(x) - 0.5);
    const density = Math.min(1, Math.max(0, base * (1 + rough * 1.25))) * step(1.24, 1.27, r) * step(2.28, 2.272, r);
    const light = 0.62 + 0.38 * (0.5 * w2(x) + 0.5 * w3(x)) * (r > 1.95 && r < 2.03 ? 0.6 : 1);
    data.set([density * 255, light * 255, tint(x) * 255, 255], n * 4);
  }
  const texture = new THREE.DataTexture(data, SIZE, 1);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** `left` says that the card was lost meanwhile: nothing is made then. */
async function orbit(renderer, left) {
  const painted = await clouds(renderer, 4096, left);
  if (!painted) return null;
  const scene = new THREE.Scene();
  const system = new THREE.Group();
  scene.add(system);
  const own = {
    uSun: { value: new THREE.Vector3() },
    uCentre: { value: new THREE.Vector3() },
    uRadius: { value: 1 },
    uPole: { value: new THREE.Vector3() },
    uMoon: { value: new THREE.Vector4() },
    uClouds: { value: painted },
    uRing: { value: ringProfile() },
  };
  const LIGHT = /* glsl */ `
    uniform vec3 uSun, uCentre, uPole; uniform float uRadius; uniform vec4 uMoon; uniform sampler2D uClouds, uRing;
    vec4 ringAt(float r) {
      float w = fwidth(r) + 1e-5;
      vec4 ring = texture2D(uRing, vec2((r - ${INNER}) / ${(OUTER - INNER).toFixed(2)}, .5));
      ring.r *= smoothstep(${INNER} - w, ${INNER} + w, r) * (1. - smoothstep(${OUTER} - w, ${OUTER} + w, r));
      return ring;
    }
    // Saturn turns so fast that it is a tenth flatter: space is stretched back, to reason on a sphere
    vec3 round9(vec3 v) { return v + uPole * dot(v, uPole) * ${(1 / 0.902 - 1).toFixed(5)}; }
    // From light to the screen, without burning the whites
    vec3 film(vec3 x) { x = (x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14); return pow(clamp(x, 0., 1.), vec3(1. / 2.2)); }
    vec3 ground() { return mix(vec3(.945, .945, .953), vec3(.043, .043, .051), uDark); }`;
  const VERTEX = /* glsl */ `
    varying vec3 vN, vW; varying vec2 vUv;
    void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = mat3(modelMatrix) * (normal / FLAT); gl_Position = projectionMatrix * viewMatrix * w; }`;
  const shape = (flat) => VERTEX.replace("FLAT", `vec3(1., ${flat}, 1.)`);

  const planet = new THREE.Mesh(
    new THREE.SphereGeometry(1, 256, 160),
    material(
      // A normal is divided by the flattening twice, 0.902 squared: the matrix multiplies it once
      shape("0.8136"),
      /* glsl */ `
      ${LIGHT}
      varying vec3 vN, vW; varying vec2 vUv;
      void main() {
        vec3 n = normalize(vN), v = normalize(cameraPosition - vW);
        float mu0 = dot(n, uSun), mu = clamp(dot(n, v), 0., 1.);
        vec3 albedo = pow(texture2D(uClouds, vUv).rgb, vec3(2.2));
        // An atmosphere has no sharp shadow: the day ends softly
        float day = smoothstep(-.045, .16, mu0) * max(mu0 * .97 + .03, 0.);
        // The shadow of the rings, ring by ring
        vec3 d = vW - uCentre;
        float k = -dot(d, uPole) / dot(uSun, uPole);
        float cover = 0.;
        float across = length(d + uSun * k) / uRadius;
        cover = ringAt(across).r * step(0., k);
        // The moon's
        vec3 m = vW - uMoon.xyz; float along = -dot(m, uSun);
        float moon = along > 0. ? smoothstep(.80, 1.20, length(m + uSun * along) / uMoon.w) : 1.;
        float sun = day * (1. - cover * .82) * mix(.12, 1., moon);
        // The edge darkens, then the air lights up there
        float limb = mix(.60, 1., pow(mu, .55));
        float air = pow(1. - mu, 3.5);
        vec3 dark = albedo * sun * limb * 1.12 + vec3(.80, .86, .95) * air * day * .13;
        // The day the rings send back on the night
        dark += albedo * .010 * (1. - smoothstep(-.4, .5, mu0));
        dark = max(film(dark), ground() * mix(.75, 1., smoothstep(0., .4, 1. - mu)));
        vec3 studio = mix(albedo, vec3(dot(albedo, vec3(.33))), .55);
        vec3 light = film(studio * (.26 + .92 * smoothstep(-.4, 1., mu0) * (1. - cover * .5) * mix(.55, 1., moon)) * mix(.78, 1., pow(mu, .35)) * 1.0 + vec3(.05) + air * .25);
        vec3 c = mix(light, dark, uDark);
        c = mix(c, ground(), onText() * mix(.85, .92, uDark));
        // The distance to the edge in pixels: smooth at any size
        float edge = smoothstep(0., 1.8, mu * mu * uRadius * uRatio * .5);
        gl_FragColor = vec4(c + grain(), edge);
      }`,
      {},
      own,
    ),
  );
  system.add(planet);

  const disc = new THREE.RingGeometry(INNER, OUTER, 360, 1);
  disc.rotateX(-Math.PI / 2);
  // One half before the planet, the other after: its edge blends on the ring, without a dark line
  const half = (side) =>
    new THREE.Mesh(
      disc,
      material(
        /* glsl */ `varying vec3 vP, vW; void main() { vP = position; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        /* glsl */ `
      ${LIGHT}
      varying vec3 vP, vW; uniform float uSide;
      // Matter: streaks that follow their orbit, each at its own speed
      float matter(float r, float a, float t) {
        float turn = a + t * .9 / pow(r, 1.5);
        vec2 q = vec2(r * 210., turn * 34.);
        vec2 f = vec2(r * 620., turn * 120.);
        float soft = 1. - smoothstep(.2, .6, fwidth(r) * 210.);
        float close = 1. - smoothstep(.2, .6, fwidth(r) * 620.);
        return (noise(q) - .5) * .5 * soft + (noise(f) - .5) * .5 * close;
      }
      void main() {
        vec3 v = normalize(cameraPosition - vW), d = vW - uCentre;
        float r = length(vP.xz);
        float a = atan(vP.z, vP.x);
        vec4 ring = ringAt(r);
        // The motion starts again unseen: two times, blended
        float t = uTime * .02, p1 = fract(t), p2 = fract(t + .5);
        float grit = mix(matter(r, a, p1), matter(r + 3.7, a + 1.3, p2), abs(p1 - .5) * 2.);
        float density = clamp(ring.r * (1. + grit * .55), 0., 1.);
        vec3 e = round9(d), sun = normalize(round9(uSun)); float along = dot(e, sun);
        float off = length(e - sun * along) / uRadius;
        float lit = along < 0. ? smoothstep(.965, 1.035, off) : 1.;
        // Brighter with the sun behind
        float phase = .85 + .35 * pow(max(dot(-v, uSun), 0.), 3.);
        vec3 stone = mix(vec3(.62, .585, .53), vec3(.80, .785, .75), ring.b) * ring.g * (1. + grit * .5);
        vec3 dark = film(stone * phase * lit * .62 + stone * .006);
        vec3 light = mix(vec3(.44, .435, .435), vec3(.965, .955, .935), smoothstep(.60, .96, ring.g) * .75 + ring.b * .25 + grit * .2) * mix(.70, 1., lit);
        vec3 c = mix(light, dark, uDark);
        float alpha = density * mix(.94, mix(.55, .97, lit), uDark);
        alpha *= 1. - onText() * .96;
        alpha *= step(0., dot(d, normalize(cameraPosition - uCentre)) * uSide);
        gl_FragColor = vec4(c + grain(), alpha);
      }`,
        { side: THREE.DoubleSide, depthWrite: false, depthTest: false },
        { ...own, uSide: { value: side } },
      ),
    );
  const rings = half(-1);
  const front = half(1);
  planet.renderOrder = 1;
  front.renderOrder = 3;
  system.add(rings, front);

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 48),
    material(
      `varying vec3 vP; ${shape("1.").replace("vUv = uv;", "vUv = uv; vP = position;")}`,
      /* glsl */ `
      ${LIGHT} ${NOISE3}
      varying vec3 vN, vW, vP;
      void main() {
        vec3 n = normalize(vN);
        float h = fbm(vP * 3.4), h2 = fbm((vP + uSun * .02) * 3.4);
        float l = smoothstep(-.03, .9, dot(n, uSun) + (h - h2) * 2.2);
        vec3 stone = vec3(.42, .415, .41) * (.55 + h * .9);
        vec3 dark = max(film(stone * l * 1.7), ground());
        vec3 light = film(stone * (.55 + l * 1.7));
        float mu = max(dot(n, normalize(cameraPosition - vW)), 0.);
        gl_FragColor = vec4(mix(light, dark, uDark), smoothstep(0., 1.8, mu * mu * uMoon.w * uRatio * .5));
      }`,
      {},
      own,
    ),
  );
  moon.renderOrder = 2;
  scene.add(moon);

  let at = {};
  return {
    scene,
    layout({ w, h, small, right, bottom }) {
      const r = small ? Math.min(w * 0.62, (h - bottom) / 1.6) : Math.min(Math.max(h * 0.66, w * 0.34), w * 0.46);
      const left = small ? w - r * 1.35 : Math.max(right + w * 0.05, w * 0.49);
      const depth = r * 0.9;
      const k = 1 + depth / camera.position.z;
      own.uRadius.value = r;
      // On a phone it would pass behind the words
      moon.visible = !small;
      at = { r, z: -depth, x: (left + r / k - w / 2) * k, y: (h / 2 - (small ? h - r * 0.62 : h * 0.47)) * k };
    },
    update(t) {
      system.position.set(at.x, at.y, at.z);
      system.scale.setScalar(at.r);
      system.rotation.set(0.2, 0, 0.4);
      system.updateMatrixWorld();
      planet.scale.y = 0.902;
      planet.rotation.y = t * 0.012 + 2.2;
      own.uCentre.value.copy(system.position);
      own.uPole.value.set(0, 1, 0).applyQuaternion(system.quaternion);
      own.uSun.value.set(-0.78, 0.5, 0.3).normalize();
      const a = 4.25 - t * 0.012;
      moon.position
        .set(Math.cos(a) * 1.13, 0.3, -Math.sin(a) * 1.13)
        .multiplyScalar(at.r)
        .applyQuaternion(system.quaternion)
        .add(system.position);
      moon.scale.setScalar(at.r * 0.03);
      own.uMoon.value.set(moon.position.x, moon.position.y, moon.position.z, moon.visible ? at.r * 0.03 : 1e-4);
    },
  };
}

// Drawn finer than the screen, then made smaller: this is what smooths every edge. Lower on a machine that struggles.
let finest = 3;
let ratio = 1;
let renderer = null;
let world = null;
const camera = new THREE.PerspectiveCamera(30, 1, 10, 12_000);
// The same as in home.css
const narrow = matchMedia("(max-width: 599px), (max-width: 899px) and (orientation: portrait)");

function layout() {
  const { width: w, top: above } = canvas.getBoundingClientRect();
  const box = (name) => {
    const words = document.createRange();
    words.selectNodeContents(hero.querySelector(name));
    const { left, right, top, bottom } = words.getBoundingClientRect();
    return { left, right, top: top - above, bottom: bottom - above };
  };
  const [title, lead, facts] = ["h1", ".lead", ".facts"].map(box);
  // The planet has the first screen to itself: the film starts under it.
  const h = Math.round(hero.querySelector(".stage").getBoundingClientRect().top - above);
  const small = narrow.matches;
  const right = Math.max(title.right, lead.right);
  canvas.style.height = `${h}px`;
  ratio = Math.min((devicePixelRatio || 1) * 2, finest, Math.sqrt(8.5e6 / (w * h)));
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
  shared.uRatio.value = ratio;
  shared.uSize.value.set(w, h);
  shared.uText.value.set(title.left, title.top, small ? w : Math.max(right, facts.right), facts.bottom);
  shared.uSoft.value = small ? 36 : Math.min(200, w * 0.14);
  camera.aspect = w / h;
  camera.position.z = h / 2 / Math.tan((camera.fov * Math.PI) / 360);
  camera.updateProjectionMatrix();
  world.layout({ w, h, small, right, bottom: facts.bottom });
}

let started = 0;
let last = 0;
let seen = true;
let asked = 0;
let slow = 0;
function draw() {
  shared.uTime.value = 40 + started;
  shared.uDark.value = isDark() ? 1 : 0;
  camera.updateMatrixWorld();
  world.update(started);
  renderer.render(world.scene, camera);
  canvas.dataset.drawn = "";
}
/** Nothing moves while it is out of sight. */
function ask() {
  if (!asked && world && seen && !document.hidden && !calm.matches) asked = requestAnimationFrame(move);
}
function move(time) {
  asked = 0;
  if (!world) return;
  // Thirty pictures a second: nothing here moves by a quarter of a pixel between two.
  if (time - last < 30) return ask();
  const step = Math.min(time - last, 100);
  last = time;
  started += step / 1000;
  slow = slow * 0.95 + (step > 45 ? 0.05 : 0);
  if (slow > 0.6 && ratio > 0.75) {
    finest = ratio * 0.75;
    slow = 0;
    layout();
  }
  draw();
  ask();
}
/** The picture as it is now, at once: a canvas that changes size is empty until it is drawn. */
function again() {
  if (!world) return;
  draw();
  last = performance.now();
  ask();
}

/** Without the planet, the first screen keeps no room for it (home.css). */
function plain() {
  root.dataset.plain = "";
}
/** Everything the graphics card holds. Again when the system took the card back, as phones do for a page left aside. */
let turn = 0;
async function build() {
  const mine = ++turn;
  const left = () => mine !== turn || renderer.getContext().isContextLost();
  try {
    const made = await orbit(renderer, left);
    if (left()) return;
    world = made;
    delete root.dataset.plain;
    layout();
    again();
  } catch {
    // A card lost while it is drawn on: what comes next is for the listeners below.
    if (left()) return;
    world = null;
    plain();
  }
}

function start() {
  renderer = new THREE.WebGLRenderer({ canvas, alpha: true, powerPreference: "low-power" });
  // The shaders write what the screen shows.
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  let late = 0;
  canvas.addEventListener("webglcontextlost", () => {
    turn++;
    world = null;
    delete canvas.dataset.drawn;
    clearTimeout(late);
    late = setTimeout(plain, 3000);
  });
  // three.js listens first, and is ready again by now.
  canvas.addEventListener("webglcontextrestored", () => {
    clearTimeout(late);
    build();
  });
  // Its first call comes at once. The hero for its words, the page for its width.
  const sizes = new ResizeObserver(() => {
    if (!world) return;
    layout();
    again();
  });
  for (const one of [hero, root]) sizes.observe(one);
  new IntersectionObserver(([{ isIntersecting }]) => {
    seen = isIntersecting;
    ask();
  }).observe(canvas);
  document.addEventListener("visibilitychange", ask);
  new MutationObserver(again).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  night.addEventListener("change", again);
  calm.addEventListener("change", again);
  build();
}
// Its place follows the words: their font first.
document.fonts.ready.then(start).catch(plain);
