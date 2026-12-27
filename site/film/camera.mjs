/**
 * Turns shots of the app into a film. The app is photographed at three times its size, one shot for each thing that
 * changes; the pointer, the moves of the camera and the captions are drawn over the shots afterwards, on a clock of
 * their own. So a film is sharp and even on any computer, and what does not move costs almost nothing in the file.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";

/** The window of the app, in its own pixels, and the picture: `ratio` is how many real pixels there are in each of its. */
export const APP = { width: 1280, height: 800, scale: 3 };
const OUT = { width: 1440, height: 1004, app: 900, ratio: 1.5 };
/**
 * How a film moves. `lively` is for the first one, which has to be wanted: the camera never quite rests, and there are
 * more frames for its quicker moves. `gentle` is for those that teach: slower moves, then a still picture to read.
 * `lean` is how far the window turns away, in degrees, when the camera is close.
 */
const PACES = {
  lively: { fps: 60, camera: 1_050, drift: 0, lean: 28, crf: 19, pointer: 0.9 },
  gentle: { fps: 30, camera: 1_500, drift: 0, lean: 18, crf: 19, pointer: 1.25 },
};

/**
 * Where the captions are, under the window, and what is behind the window when it leans: one flat colour, because a
 * gradient that moves comes out of a video in bands. For the same reason there is a shadow in light only.
 */
const STRIPS = {
  dark: { behind: "#0b0b0d", back: "#18181b", line: "#2e2e33", text: "#f1f1f3", shade: 0 },
  light: { behind: "#e6e6ea", back: "#ffffff", line: "#e2e2e6", text: "#1a1a1e", shade: 0.2 },
};

/** Time, in ms of the film, and all that happens on it. */
export class Reel {
  now = 0;
  shots = [];
  moves = [];
  zooms = [];
  captions = [];
  clicks = [];
  pointer = { x: 900, y: 860 };

  constructor(pace = "gentle") {
    this.pace = PACES[pace];
  }

  /** `cut`: it takes the place of the one before at once. Text that is being written would look doubled in a fade. */
  shot(jpeg, cut = false) {
    this.shots.push({ at: this.now, jpeg, cut });
  }
  hold(ms) {
    this.now += ms;
  }
  /** The pointer goes there, slower when it is far. */
  move(to) {
    const far = Math.hypot(to.x - this.pointer.x, to.y - this.pointer.y);
    if (far < 2) return;
    const ms = (300 + Math.min(460, far * 0.55)) * this.pace.pointer;
    this.moves.push({ from: this.now, to: this.now + ms, a: this.pointer, b: to });
    this.pointer = to;
    this.now += ms;
  }
  click() {
    this.clicks.push(this.now);
    this.now += 120;
  }
  /** What the picture shows of the window: its centre, and how much closer. It moves while the film goes on. */
  zoom(x, y, factor) {
    this.zooms.push({ at: this.now, x, y, factor });
  }
  say(text) {
    this.captions.push({ at: this.now, text });
  }
}

/** Runs in the page that draws. Each call gives a frame as a JPEG, or null for the same as before. */
function painter({ app, out, reel, fonts, strip }) {
  const canvas = Object.assign(document.createElement("canvas"), {
    width: out.width * out.ratio,
    height: out.height * out.ratio,
  });
  const g = canvas.getContext("2d", { alpha: false });
  g.scale(out.ratio, out.ratio);
  g.imageSmoothingQuality = "high";
  const { camera: settling, drift, lean } = reel.pace;
  /** Slow, fast, slow, with a longer end than start: a hand that arrives. */
  const ease = (t) => {
    const u = 1 - (1 - t) ** 1.4;
    return u ** 3 * (u * (u * 6 - 15) + 10);
  };
  const mix = (a, b, t) => a + (b - a) * t;
  const last = (all, at) => all.findLast((one) => one.at <= at);
  const pictures = new Map();
  let before = "";

  /**
   * Where the camera should be: the last thing asked, and a little closer as time goes. Close, the window leans: what is
   * looked at comes nearer and the rest goes back, further the closer it is.
   */
  const wanted = (at) => {
    const zoom = last(reel.zooms, at) ?? { at: 0, x: app.width / 2, y: app.height / 2, factor: 1 };
    const since = Math.min(8, (at - zoom.at) / 1000);
    const factor = zoom.factor * Math.exp(drift * since);
    const [w, h] = [app.width / factor, app.height / factor];
    const within = (from, size, whole) =>
      size >= whole ? (whole - size) / 2 : Math.max(0, Math.min(whole - size, from));
    const close = Math.min(1, Math.abs(zoom.factor - 1) / 0.45);
    const side = zoom.x < app.width * 0.45 ? -1 : 1;
    const off = Math.min(1, 0.55 + Math.abs(zoom.x / app.width - 0.5) * 1.3);
    const live = drift ? 1 - 0.035 * since : 1;
    return [
      within(zoom.x - w / 2, w, app.width),
      within(zoom.y - h / 2, h, app.height),
      w,
      side * lean * off * close * live,
      lean * 0.55 * close * live,
    ];
  };
  /**
   * The camera follows it through four filters in a row. Its speed has no jump, even when a move starts before the
   * last one has ended, and it never goes past where it is wanted. One place for each 2 ms.
   */
  const STEP = 2;
  const part = 1 - Math.exp((-10.6 / settling) * STEP);
  const stages = Array.from({ length: 4 }, () => wanted(0));
  const path = [];
  for (let at = 0; at <= reel.end + 100; at += STEP) {
    let aim = wanted(at);
    for (const stage of stages) {
      for (let n = 0; n < stage.length; n++) stage[n] += (aim[n] - stage[n]) * part;
      aim = stage;
    }
    path.push([...aim]);
  }
  const cameraAt = (at) => {
    // A still picture is the same to the last bit: it costs nothing in the file.
    const [left, top, w, turn, tip] = path[Math.min(path.length - 1, Math.round(at / STEP))].map(
      (v) => Math.round(v * 100) / 100,
    );
    return { left, top, w, h: (w * app.height) / app.width, turn, tip };
  };
  /** The eye is this far from the picture, in pixels of the film. */
  const EYE = 1_800;
  /** From the window to the picture: turned around the middle of what is looked at, then seen from the eye. */
  const lens = ({ left, top, w, h, turn, tip }) => {
    const [a, b] = [(turn * Math.PI) / 180, (tip * Math.PI) / 180];
    const k = out.width / w;
    return {
      k,
      middle: [left + w / 2, top + h / 2],
      x: [Math.cos(a), 0],
      y: [Math.sin(a) * Math.sin(b), Math.cos(b)],
      z: [Math.sin(a) * Math.cos(b), Math.sin(b)],
    };
  };
  const seen = ({ k, middle, x, y, z }, point) => {
    const [px, py] = [(point.x - middle[0]) * k, (point.y - middle[1]) * k];
    const near = EYE / (EYE - (px * z[0] + py * z[1]));
    return {
      x: out.width / 2 + (px * x[0] + py * x[1]) * near,
      y: out.app / 2 + (px * y[0] * -1 + py * y[1]) * near,
      near,
    };
  };

  // The window is drawn by the graphics library, larger than the film, then brought down: letters stay sharp when it leans.
  const glass = new OffscreenCanvas(out.width * 2, out.app * 2);
  const gl = glass.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false });
  const program = gl.createProgram();
  const shader = (type, source) => {
    const one = gl.createShader(type);
    gl.shaderSource(one, source);
    gl.compileShader(one);
    if (!gl.getShaderParameter(one, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(one));
    gl.attachShader(program, one);
  };
  const AROUND = 160;
  shader(
    gl.VERTEX_SHADER,
    `#version 300 es
    uniform vec2 app, middle, picture, ax, ay, az;
    uniform float k, eye;
    out vec2 at;
    void main() {
      vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
      at = mix(vec2(-${AROUND}.0), app + ${AROUND}.0, corner);
      vec2 p = (at - middle) * k;
      vec3 q = vec3(dot(p, ax), -p.x * ay.x + p.y * ay.y, dot(p, az));
      gl_Position = vec4(q.x * 2.0 / picture.x, -q.y * 2.0 / picture.y, 0.0, 1.0 - q.z / eye);
    }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `#version 300 es
    precision highp float;
    uniform sampler2D now, old;
    uniform vec2 app;
    uniform float fade, round, shade;
    in vec2 at;
    out vec4 color;
    float outside(vec2 p) {
      vec2 d = abs(p - app / 2.0) - app / 2.0 + round;
      return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - round;
    }
    void main() {
      float edge = outside(at);
      float inside = clamp(0.5 - edge / max(fwidth(edge), 1e-4), 0.0, 1.0);
      vec2 uv = at / app;
      vec3 shot = texture(now, uv, -0.6).rgb;
      if (fade < 1.0) shot = mix(texture(old, uv, -0.6).rgb, shot, fade);
      float dark = shade * pow(clamp(1.0 - outside(at - vec2(0.0, 24.0)) / 130.0, 0.0, 1.0), 2.0);
      color = vec4(shot * inside, inside + (1.0 - inside) * dark);
    }`,
  );
  gl.linkProgram(program);
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL, not React
  gl.useProgram(program);
  const set = (name, ...values) => gl[`uniform${values.length}f`](gl.getUniformLocation(program, name), ...values);
  set("app", app.width, app.height);
  set("picture", out.width, out.app);
  set("eye", EYE);
  set("shade", strip.shade);
  gl.uniform1i(gl.getUniformLocation(program, "now"), 0);
  gl.uniform1i(gl.getUniformLocation(program, "old"), 1);
  const finer = gl.getExtension("EXT_texture_filter_anisotropic");
  const pointerAt = (at) => {
    let now = reel.moves[0]?.a ?? { x: app.width * 2, y: 0 };
    for (const { from, to, a, b } of reel.moves) {
      if (at < from) break;
      const t = ease(Math.min(1, (at - from) / (to - from)));
      // A slight curve, as a wrist makes.
      const bow = Math.sin(Math.PI * t) * 0.07;
      now = { x: mix(a.x, b.x, t) - (b.y - a.y) * bow, y: mix(a.y, b.y, t) + (b.x - a.x) * bow };
    }
    return now;
  };
  const picture = async (n) => {
    if (!pictures.has(n)) {
      const bitmap = await createImageBitmap(await window.shot(n));
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      bitmap.close();
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (finer) gl.texParameterf(gl.TEXTURE_2D, finer.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      pictures.set(n, texture);
    }
    return pictures.get(n);
  };
  const FADE = 130;
  const TURN = 320;

  window.frame = async (at, again = false) => {
    const shot = Math.max(
      0,
      reel.shots.findLastIndex((one) => one.at <= at),
    );
    const camera = cameraAt(at);
    const pointer = pointerAt(at);
    const said = reel.captions.findLastIndex((one) => one.at <= at);
    const turn = said < 0 ? 1 : Math.min(1, (at - reel.captions[said].at) / TURN);
    // From one shot to the next, a short fade.
    const fade = shot > 0 && !reel.shots[shot].cut ? Math.min(1, (at - reel.shots[shot].at) / FADE) : 1;
    const pressed = reel.clicks.some((click) => at >= click && at < click + 160);
    const state = JSON.stringify([shot, fade, camera, pointer, said, turn, pressed]);
    if (state === before && !again) return null;
    before = state;
    for (const [n, old] of pictures) {
      if (n >= shot - 1 && n <= shot) continue;
      gl.deleteTexture(old);
      pictures.delete(n);
    }
    const view = lens(camera);
    const [now, old] = [await picture(shot), fade < 1 ? await picture(shot - 1) : null];
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, old ?? now);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, now);
    set("fade", fade);
    set("k", view.k);
    set("middle", ...view.middle);
    set("ax", ...view.x);
    set("ay", ...view.y);
    set("az", ...view.z);
    // Flat, the window fills the picture to its corners.
    set("round", Math.min(1, Math.abs(camera.turn) / 3) * 12);
    gl.viewport(0, 0, glass.width, glass.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    g.fillStyle = strip.behind;
    g.fillRect(0, 0, out.width, out.app);
    g.drawImage(glass, 0, 0, out.width, out.app);
    const tip = seen(view, pointer);
    // The pointer keeps its size when the camera is close.
    g.save();
    g.translate(tip.x, tip.y);
    g.scale(pressed ? 1.5 : 1.7, pressed ? 1.5 : 1.7);
    g.beginPath();
    for (const [x, y] of [
      [0, 0],
      [0, 16.5],
      [3.9, 12.9],
      [6.4, 18.6],
      [9.2, 17.4],
      [6.7, 11.8],
      [12, 11.8],
    ])
      g.lineTo(x, y);
    g.closePath();
    g.lineWidth = 2.4;
    g.lineJoin = "round";
    g.strokeStyle = "#ffffff";
    g.stroke();
    g.fillStyle = "#14161a";
    g.fill();
    g.restore();
    // The caption, under the window, in the colours of the app's theme.
    g.fillStyle = strip.back;
    g.fillRect(0, out.app, out.width, out.height - out.app);
    g.fillStyle = strip.line;
    g.fillRect(0, out.app, out.width, 2);
    g.fillStyle = strip.text;
    g.font = `600 38px ${fonts}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const line = (n, alpha, dy) => {
      const text = reel.captions[n]?.text;
      if (!text || alpha <= 0) return;
      if (g.measureText(text).width > out.width - 48) throw new Error(`too long: ${text}`);
      g.globalAlpha = alpha;
      g.fillText(text, out.width / 2, out.app + (out.height - out.app) / 2 + 2 + dy);
      g.globalAlpha = 1;
    };
    // The last one leaves upwards, the next one comes from under.
    line(said - 1, 1 - turn * 2.5, -16 * ease(Math.min(1, turn * 2)));
    line(said, Math.min(1, turn * 1.6), 22 * (1 - turn) ** 3);
    return canvas.toDataURL("image/jpeg", 0.98).slice("data:image/jpeg;base64,".length);
  };
}

/** JPEG to video without a tint: white stays white. */
const SCALE =
  "scale=in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int";

/** Draws the reel into `file` (H.264, which every browser plays), and its first picture beside it. */
export async function develop(browser, reel, file, { font, poster, theme }) {
  const page = await browser.newPage();
  await page.route("http://film.test/**", (route) => {
    const name = new URL(route.request().url()).pathname;
    if (name === "/font") return route.fulfill({ path: font, contentType: "font/woff2" });
    if (name.startsWith("/shot/"))
      return route.fulfill({ body: reel.shots[Number(name.slice(6))].jpeg, contentType: "image/jpeg" });
    return route.fulfill({
      body: "<!doctype html><style>@font-face{font-family:Film;font-weight:600;src:url(/font)}</style>",
      contentType: "text/html",
    });
  });
  await page.goto("http://film.test/");
  const { zooms, captions, moves, clicks } = reel;
  const FPS = reel.pace.fps;
  const plain = {
    pace: reel.pace,
    end: reel.now,
    zooms,
    captions,
    moves,
    clicks,
    shots: reel.shots.map(({ at, cut }) => ({ at, cut })),
  };
  await page.evaluate(() => document.fonts.load("600 38px Film", "Aé"));
  await page.evaluate(() => {
    window.shot = async (n) => (await fetch(`/shot/${n}`)).blob();
  });
  await page.evaluate(painter, { app: APP, out: OUT, reel: plain, fonts: "Film", strip: STRIPS[theme] });

  const args = ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-"];
  // Few key frames would make a jump in the film slow: one every five seconds.
  args.push(
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    String(reel.pace.crf),
    // More bits for what is dark and flat: this is where blocks and bands show first when the camera moves.
    "-aq-mode",
    "3",
    "-tune",
    "animation",
    "-g",
    String(FPS * 5),
  );
  args.push("-pix_fmt", "yuv420p", "-color_range", "tv", "-vf", SCALE);
  args.push(
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-movflags",
    "+faststart",
    file,
  );
  const ffmpeg = spawn("ffmpeg", args, { stdio: ["pipe", "inherit", "inherit"] });
  const ended = new Promise((done) => ffmpeg.once("exit", done));
  let last = null;
  const frames = Math.ceil((reel.now / 1000) * FPS);
  for (let n = 0; n < frames; n++) {
    const drawn = await page.evaluate((at) => window.frame(at), (n * 1000) / FPS);
    if (drawn) last = Buffer.from(drawn, "base64");
    if (!ffmpeg.stdin.write(last)) await new Promise((done) => ffmpeg.stdin.once("drain", done));
  }
  ffmpeg.stdin.end();
  if ((await ended) !== 0) throw new Error("ffmpeg failed");
  const still = await page.evaluate((at) => window.frame(at, true), poster ?? 0);
  fs.writeFileSync(`${file}.jpg`, Buffer.from(still, "base64"));
  await page.close();
  return { seconds: Math.round(reel.now / 1000), bytes: fs.statSync(file).size };
}
