/**
 * Turns shots of the app into a film. The app is photographed at twice its size, one shot for each thing that
 * changes; the pointer, the moves of the camera and the captions are drawn over the shots afterwards, on a clock of
 * their own. So a film is sharp and even on any computer, and what does not move costs almost nothing in the file.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";

/** The window of the app, in its own pixels, and the picture. */
export const APP = { width: 1280, height: 800, scale: 2 };
const OUT = { width: 1440, height: 1004, app: 900 };
/**
 * How a film moves. `lively` is for the first one, which has to be wanted: the camera never quite rests, and there are
 * more frames for its quicker moves. `gentle` is for those that teach: slower moves, then a still picture to read.
 */
const PACES = {
  lively: { fps: 60, camera: 1_000, drift: 0.011, crf: 28, pointer: 0.9 },
  gentle: { fps: 30, camera: 1_500, drift: 0, crf: 27, pointer: 1.25 },
};

/** Where the captions are, under the window. */
const STRIPS = {
  dark: { back: "#121214", line: "#2a2a2e", text: "#efeff1" },
  light: { back: "#ffffff", line: "#e3e5e8", text: "#14161a" },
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

  shot(jpeg) {
    this.shots.push({ at: this.now, jpeg });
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
  const canvas = Object.assign(document.createElement("canvas"), { width: out.width, height: out.height });
  const g = canvas.getContext("2d", { alpha: false });
  g.imageSmoothingQuality = "high";
  const { camera: settling, drift } = reel.pace;
  /** Slow, fast, slow, with a longer end than start: a hand that arrives. */
  const ease = (t) => {
    const u = 1 - (1 - t) ** 1.4;
    return u ** 3 * (u * (u * 6 - 15) + 10);
  };
  const mix = (a, b, t) => a + (b - a) * t;
  const last = (all, at) => all.findLast((one) => one.at <= at);
  const pictures = new Map();
  let before = "";

  /** Where the camera should be: the last thing asked, and a little closer as time goes. Never past an edge. */
  const wanted = (at) => {
    const zoom = last(reel.zooms, at) ?? { at: 0, x: app.width / 2, y: app.height / 2, factor: 1 };
    const factor = zoom.factor * Math.exp(drift * Math.min(8, (at - zoom.at) / 1000));
    const [w, h] = [app.width / factor, app.height / factor];
    return [
      Math.max(0, Math.min(app.width - w, zoom.x - w / 2)),
      Math.max(0, Math.min(app.height - h, zoom.y - h / 2)),
      w,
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
      for (let n = 0; n < 3; n++) stage[n] += (aim[n] - stage[n]) * part;
      aim = stage;
    }
    path.push([...aim]);
  }
  const cameraAt = (at) => {
    // A still picture is the same to the last bit: it costs nothing in the file.
    const [left, top, w] = path[Math.min(path.length - 1, Math.round(at / STEP))].map((v) => Math.round(v * 100) / 100);
    return { left, top, w, h: (w * app.height) / app.width };
  };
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
    if (!pictures.has(n)) pictures.set(n, await createImageBitmap(await window.shot(n)));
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
    const fade = shot > 0 ? Math.min(1, (at - reel.shots[shot].at) / FADE) : 1;
    const pressed = reel.clicks.some((click) => at >= click && at < click + 160);
    const state = JSON.stringify([shot, fade, camera, pointer, said, turn, pressed]);
    if (state === before && !again) return null;
    before = state;
    for (const [n, old] of pictures) {
      if (n >= shot - 1 && n <= shot) continue;
      old.close();
      pictures.delete(n);
    }
    const { left, top, w, h } = camera;
    const s = app.scale;
    const draw = async (n) => g.drawImage(await picture(n), left * s, top * s, w * s, h * s, 0, 0, out.width, out.app);
    if (fade < 1) await draw(shot - 1);
    g.globalAlpha = fade;
    await draw(shot);
    g.globalAlpha = 1;
    // The pointer keeps its size when the camera is close.
    const k = out.width / w;
    g.save();
    g.translate((pointer.x - left) * k, (pointer.y - top) * k);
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
    return canvas.toDataURL("image/jpeg", 0.95).slice("data:image/jpeg;base64,".length);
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
    shots: reel.shots.map(({ at }) => ({ at })),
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
