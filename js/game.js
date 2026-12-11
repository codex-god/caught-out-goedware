(() => {
"use strict";

// ---------- constants ----------
const TILE = 18;
const VW = 480, VH = 270;          // world pixels on screen
const SCALE = 2;                    // canvas is 960x540
const STEP = 1 / 120;               // fixed physics step

const PHYS = {
  gravity: 1100,
  jumpV: 330,
  jumpCut: 0.45,
  maxFall: 420,
  runSpeed: 100,
  accelGround: 1500,
  accelAir: 950,
  friction: 1700,
  coyote: 0.1,
  buffer: 0.12,
};

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

// ---------- input ----------
const keys = new Set();
const pressed = new Set();
const KEYMAP = {
  ArrowLeft: "left", KeyA: "left",
  ArrowRight: "right", KeyD: "right",
  ArrowUp: "jump", KeyW: "jump", Space: "jump",
  ArrowDown: "down", KeyS: "down",
  KeyR: "restart", Escape: "pause", KeyP: "pause", KeyM: "mute", KeyF: "fullscreen",
  Enter: "confirm",
};
const MENU_KEYS = {
  ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left",
  ArrowRight: "right", KeyD: "right", Enter: "ok", Space: "ok", NumpadEnter: "ok",
};
const menuPressed = new Set();
window.addEventListener("keydown", (e) => {
  Sound.unlock();
  if (MENU_KEYS[e.code] && !e.repeat) menuPressed.add(MENU_KEYS[e.code]);
  const a = KEYMAP[e.code];
  if (!a) return;
  e.preventDefault();
  if (!keys.has(a)) pressed.add(a);
  if (a === "mute" && !e.repeat) Sound.toggleMute();
  if (a === "fullscreen" && !e.repeat) toggleFullscreen();
  keys.add(a);
});
window.addEventListener("keyup", (e) => {
  const a = KEYMAP[e.code];
  if (a) keys.delete(a);
});
// losing focus (another tab, or clicking outside the itch.io frame) pauses the game
function autoPause() {
  keys.clear();
  if (typeof state !== "undefined" && state.mode === "play" && !state.won) { state.mode = "pause"; ui.focus = 0; }
}
window.addEventListener("blur", autoPause);
document.addEventListener("visibilitychange", () => { if (document.hidden) autoPause(); });

function toggleFullscreen() {
  const d = document;
  if (d.fullscreenElement) { d.exitFullscreen && d.exitFullscreen(); return; }
  const el = d.documentElement;
  if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
}

// ---------- assets ----------
const IMG = {};
function loadImages(list) {
  return Promise.all(Object.entries(list).map(([k, src]) => new Promise((res) => {
    const im = new Image();
    im.onload = () => { IMG[k] = im; res(); };
    im.onerror = () => { console.warn("missing image " + src); res(); };
    im.src = src;
  })));
}
const IMAGES = {
  tiles: "assets/img/tiles.png",
  ind: "assets/img/industrial.png",
  chars: "assets/img/characters.png",
  intruder: "assets/img/intruder.png",
  bg: "assets/img/backgrounds.png",
  iconOn: "assets/img/icons/audioOn.png",
  iconOff: "assets/img/icons/audioOff.png",
  iconRestart: "assets/img/icons/return.png",
  iconPause: "assets/img/icons/pause.png",
  iconStar: "assets/img/icons/star.png",
  btn: "assets/img/ui/panel-blue.png",
  btnHot: "assets/img/ui/panel-yellow.png",
  btnOff: "assets/img/ui/panel-grey-pressed.png",
  panel: "assets/img/ui/panel-grey.png",
  panelRed: "assets/img/ui/outline-red.png",
};
const FONTS = [["KPixel", "assets/fonts/kenney-pixel.ttf"], ["KMini", "assets/fonts/kenney-mini-square.ttf"]];
function loadFonts() {
  return Promise.all(FONTS.map(([name, url]) => {
    const f = new FontFace(name, `url(${url})`);
    document.fonts.add(f);
    return f.load().catch(() => console.warn("missing font " + url));
  }));
}

// 9-slice panel: source corner c px, drawn at half scale so one source pixel is one screen pixel
function panel(key, x, y, w, h, c) {
  const im = IMG[key];
  if (!im) return;
  c = c || 8;
  const d = c / 2, S = im.width;
  x = Math.round(x * 2) / 2; y = Math.round(y * 2) / 2;
  const sx = [0, c, S - c], sw = [c, S - 2 * c, c];
  const dx = [x, x + d, x + w - d], dw = [d, w - 2 * d, d];
  const dy = [y, y + d, y + h - d], dh = [d, h - 2 * d, d];
  for (let r = 0; r < 3; r++)
    for (let q = 0; q < 3; q++)
      if (dw[q] > 0 && dh[r] > 0) ctx.drawImage(im, sx[q], sx[r], sw[q], sw[r], dx[q], dy[r], dw[q], dh[r]);
}
// sheet: [image key, tile size, columns]
const SHEETS = { tiles: ["tiles", 18, 20], ind: ["ind", 18, 16], chars: ["chars", 24, 9], intr: ["intruder", 24, 2], bg: ["bg", 24, 8] };
function spr(sheet, i, x, y, flip, w, h) {
  const [k, sz, cols] = SHEETS[sheet];
  const im = IMG[k];
  if (!im) return;
  const sx = (i % cols) * sz, sy = Math.floor(i / cols) * sz;
  w = w || sz; h = h || sz;
  if (flip) {
    ctx.save();
    ctx.translate(Math.round(x) + w, Math.round(y));
    ctx.scale(-1, 1);
    ctx.drawImage(im, sx, sy, sz, sz, 0, 0, w, h);
    ctx.restore();
  } else {
    ctx.drawImage(im, sx, sy, sz, sz, Math.round(x), Math.round(y), w, h);
  }
}

// ---------- level ----------
let level = null;
let animT = 0;

function parseLevel(def) {
  const rows = def.map;
  const h = rows.length, w = Math.max(...rows.map((r) => r.length));
  const tiles = [];
  let start = { x: 2 * TILE, y: 10 * TILE }, exit = null;
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      let c = rows[y][x] || ".";
      if (c === "P") { start = { x: x * TILE + TILE / 2, y: (y + 1) * TILE }; c = "."; }
      if (c === "E") { exit = { x: x * TILE, y: (y - 1) * TILE, w: TILE, h: TILE * 2 }; c = "."; }
      row.push(c);
    }
    tiles.push(row);
  }
  return { def, w, h, tiles, start, exit, ents: [], pxW: w * TILE, pxH: h * TILE };
}

function tileAt(tx, ty) {
  if (tx < 0 || tx >= level.w) return "#";
  if (ty < 0) return ".";
  if (ty >= level.h) return "#";
  return level.tiles[ty][tx];
}
const isSolid = (c) => c === "#" || c === "=" || c === "k" || c === "b";   // crates and barrels are solid too

// decoration characters (not solid): sheet, index
const DECOR = {
  b: ["ind", 9], k: ["ind", 25], w: ["ind", 42], c: ["ind", 24], l: ["ind", 65], r: ["ind", 64],
  p: ["ind", 75], t: ["ind", 41], s: ["tiles", 86],
};

// industrial ground autotile: row by vertical neighbours, column by horizontal neighbours
function groundIndex(tx, ty) {
  const s = (x, y) => tileAt(x, y) === "#";
  const up = s(tx, ty - 1), down = s(tx, ty + 1), l = s(tx - 1, ty), r = s(tx + 1, ty);
  const col = l && r ? 2 : r ? 1 : l ? 3 : 0;
  const row = !up && !down ? 0 : !up ? 16 : down ? 32 : 48;
  return row + col;
}
function girderIndex(tx, ty) {
  const l = tileAt(tx - 1, ty) === "=", r = tileAt(tx + 1, ty) === "=";
  return l && r ? 5 : r ? 4 : l ? 6 : 5;
}

// ---------- watchers (guards, dogs, cameras), lasers and the last door ----------
const LINE = "YOU'RE NOT SUPPOSED TO BE HERE!";
const KINDS = {
  guard: { frames: [9, 10], eye: 15, range: 120, half: 0.34, speed: 28, fill: 0.35, line: LINE, watcher: true },
  dog:   { frames: [18, 19], eye: 6, range: 75, half: 0.42, speed: 55, fill: 0.3, line: "NOT HERE!", watcher: true },
  cam:   { eye: 0, range: 170, half: 0.3, fill: 0.3, line: LINE, watcher: true },
  laser: { line: LINE },
  door:  { line: LINE },
};

function makeEntity(d) {
  const k = KINDS[d.t] || KINDS.guard;
  if (d.t === "cam") {
    return {
      t: d.t, k, x: d.x * TILE + TILE / 2, y: d.y * TILE + TILE / 2, dir: 1,
      a0: (d.a0 ?? 30) * Math.PI / 180, a1: (d.a1 ?? 150) * Math.PI / 180,
      period: d.period || 4, timer: d.phase || 0, ang: Math.PI / 2,
      range: d.range || k.range, half: (d.half || 0) * Math.PI / 180 || k.half,
      drop: d.drop ?? 2, meter: 0, alert: 0, bubble: null,
    };
  }
  if (d.t === "laser") {
    const tx = d.x;
    let ty = d.y + 1;
    while (ty < level.h && !isSolid(tileAt(tx, ty))) ty++;
    return {
      t: d.t, k, x: tx * TILE + TILE / 2, y0: (d.y + 1) * TILE - 4, y1: ty * TILE,
      on: d.on || 0, off: d.off || 0, timer: d.phase || 0, active: true, meter: 0, alert: 0,
    };
  }
  if (d.t === "door") {
    return { t: d.t, k, x: d.x * TILE, y: (d.y + 1) * TILE, spoken: false, meter: 0, alert: 0 };
  }
  const e = {
    t: d.t, k,
    x: d.x * TILE + TILE / 2, y: (d.y + 1) * TILE,
    dir: d.dir || 1,
    speed: d.patrol ? (d.speed || k.speed) : 0,
    minX: d.patrol ? d.patrol[0] * TILE + TILE / 2 : 0,
    maxX: d.patrol ? d.patrol[1] * TILE + TILE / 2 : 0,
    turnEvery: d.turn || 0,
    timer: d.phase || 0,
    pause: 0,
    tilt: (d.tilt || 0) * Math.PI / 180,
    range: d.range || k.range,
    half: (d.half || 0) * Math.PI / 180 || k.half,
    meter: 0, alert: 0, look: 0, walkT: 0,
  };
  return e;
}

function eyeOf(e) { return e.t === "cam" ? { x: e.x, y: e.y + 4 } : { x: e.x + e.dir * 5, y: e.y - e.k.eye }; }
function coneAngle(e) { return e.t === "cam" ? e.ang : e.dir > 0 ? e.tilt : Math.PI - e.tilt; }

function blocksSight(x, y) {
  return isSolid(tileAt(Math.floor(x / TILE), Math.floor(y / TILE)));
}

function lineOfSight(x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0, d = Math.hypot(dx, dy), n = Math.ceil(d / 2);
  for (let i = 1; i < n; i++) if (blocksSight(x0 + dx * i / n, y0 + dy * i / n)) return false;
  return true;
}

function castRay(x0, y0, a, range) {
  const cx = Math.cos(a), cy = Math.sin(a);
  for (let d = 2; d < range; d += 2) {
    if (blocksSight(x0 + cx * d, y0 + cy * d)) return d;
  }
  return range;
}

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

function sees(e, p) {
  const o = eyeOf(e), a = coneAngle(e);
  const pts = [[p.x + p.w / 2, p.y + p.h / 2], [p.x + p.w / 2, p.y + 3], [p.x + p.w / 2, p.y + p.h - 3]];
  for (const [x, y] of pts) {
    const d = Math.hypot(x - o.x, y - o.y);
    if (d > e.range || d < 1) continue;
    if (angleDiff(Math.atan2(y - o.y, x - o.x), a) > e.half) continue;
    if (lineOfSight(o.x, o.y, x, y)) return true;
  }
  return false;
}

function updateEntity(e, dt) {
  if (e.t === "cam") {
    if (e.alert > 0) { e.alert -= dt; return; }
    e.timer += dt;
    const k = 0.5 - 0.5 * Math.cos((2 * Math.PI * e.timer) / e.period);
    e.ang = e.a0 + (e.a1 - e.a0) * k;
    return;
  }
  if (e.t === "laser") {
    if (e.alert > 0) e.alert -= dt;
    e.timer += dt;
    e.active = !e.on || (e.timer % (e.on + e.off)) < e.on;
    return;
  }
  if (e.t === "door") return;
  e.walkT += dt;
  if (e.alert > 0) { e.alert -= dt; return; }
  if (e.look > 0) { e.look -= dt; if (e.look <= 0) e.dir = -e.dir; return; }
  if (e.speed) {
    if (e.pause > 0) {
      e.pause -= dt;
      if (e.pause <= 0) e.look = 0.35;       // double-take before turning
      return;
    }
    e.x += e.dir * e.speed * dt;
    if ((e.dir > 0 && e.x >= e.maxX) || (e.dir < 0 && e.x <= e.minX)) {
      e.x = e.dir > 0 ? e.maxX : e.minX;
      e.pause = 0.8;
    }
  } else if (e.turnEvery) {
    e.timer += dt;
    if (e.timer >= e.turnEvery) { e.timer = 0; e.look = 0.35; }
  }
}

function overlapsBeam(e, p) {
  return e.active && p.x < e.x + 2 && p.x + p.w > e.x - 2 && p.y < e.y1 && p.y + p.h > e.y0;
}

function watch(dt) {
  for (const e of level.ents) {
    if (state.caught) { e.meter = Math.max(0, e.meter - dt * 2); continue; }
    if (e.t === "laser") {
      if (overlapsBeam(e, player)) { caught(e); return; }
      continue;
    }
    if (e.t === "door") {
      if (!e.spoken && player.x < e.x + TILE && player.x + player.w > e.x && player.y + player.h > e.y - 2 * TILE) doorSpeaks(e);
      continue;
    }
    if (sees(e, player)) {
      if (e.meter === 0) Sound.play("huh", 0.4, e.t === "dog" ? 1.5 : 1);
      e.meter += dt / e.k.fill;
      if (e.meter >= 1) { e.meter = 1; caught(e); return; }
    } else {
      e.meter = Math.max(0, e.meter - dt * 1.5);
    }
  }
}

function caught(e) {
  state.catches++;
  Sound.play("thud", 0.7);
  Sound.play(e.t === "cam" ? "camera" : e.t === "laser" ? "laser" : "caught", 0.5, e.t === "dog" ? 1.4 : 1);
  Sound.duck(1.0);
  state.caught = { t: 0, by: e };
  state.hitstop = 0.08;
  state.flash = 1;
  shake(5);
  burst(player.x + player.w / 2, player.y + player.h / 2, 12, { colors: ["#ff5a46", "#ffd25a", "#ffffff"], spread: 70, up: 70, grav: 120, life: 0.5 });
  e.alert = 1.1;
  for (const o of level.ents) o.meter = 0;
  placeWords(e, player.x + player.w / 2, player.y + player.h);
}

function placeWords(e, cx, feet) {
  if (e.t === "cam") {
    // a camera can't follow you: its line always appears under the camera
    if (e.bubble && !e.bubble.dying) { e.bubble.t = 0; e.bubble.shown = 0; return; }
    e.bubble = addBubble(e.k.line, e.x, e.y + TILE / 2 + e.drop * TILE, 0, true);
    e.bubble.voice = 0.75;
  } else if (e.t === "laser") {
    // the alarm's words drop from where you broke the beam and stack on whatever is below
    const b = addBubble(e.k.line, e.x, feet - BUBBLE_H, 0, true);
    b.voice = 0.85;
    b.falling = true;
    b.vy = 0;
  } else {
    // the words land right under your feet, where you were standing (or jumping) when you were seen
    const b = addBubble(e.k.line, cx, feet, e.x < cx ? -1 : 1, true);
    b.voice = e.t === "dog" ? 1.7 : 1;
  }
}

function doorSpeaks(e) {
  e.spoken = true;
  shake(4);
  state.hitstop = 0.1;
  state.doorSpoke = true;
  state.doorT = state.levelT;
  const b = addBubble(e.k.line, e.x + TILE / 2, e.y - 2 * TILE - 4, 0, false);
  b.voice = 0.55;
  Sound.play("bell", 0.6);
  Sound.duck(2.5);
}

// ---------- speech bubbles (they become platforms) ----------
const BUBBLE_FONT = "8px KPixel";
const BUBBLE_H = 14;
let measureCtx = null;
function textWidth(t) {
  measureCtx = measureCtx || document.createElement("canvas").getContext("2d");
  measureCtx.font = "16px KPixel";
  return Math.ceil(measureCtx.measureText(t).width / 2);
}

function addBubble(text, cx, top, tail, counts) {
  const w = textWidth(text) + 10, h = BUBBLE_H;
  let x = cx - w / 2;
  x = Math.max(0, Math.min(level.pxW - w, x));
  const b = { text, x, y: Math.round(top), w, h, t: 0, dying: 0, tail, counts, id: ++level.bubbleSeq };
  level.bubbles.push(b);
  if (counts) {
    const cap = level.def.cap || 3;
    const live = level.bubbles.filter((o) => o.counts && !o.dying);
    if (live.length > cap) dissolve(live[0]);
  }
  return b;
}

function dissolve(b) {
  if (b.dying) return;
  b.dying = 0.0001;
  Sound.play("dissolve", 0.4);
}

function solidBubbles() { return level.bubbles.filter((b) => !b.dying && !b.falling); }

function bubbleLanding(b, prevBottom, newBottom) {
  // a tile top crossed by the bottom edge
  const x0 = Math.floor((b.x + 2) / TILE), x1 = Math.floor((b.x + b.w - 2) / TILE);
  for (let ty = Math.ceil(prevBottom / TILE - 0.001); ty * TILE <= newBottom; ty++) {
    for (let tx = x0; tx <= x1; tx++)
      if (isSolid(tileAt(tx, ty)) && !isSolid(tileAt(tx, ty - 1))) return ty * TILE;
  }
  // or the top of another settled bubble
  let best = null;
  for (const o of level.bubbles) {
    if (o === b || o.dying || o.falling) continue;
    if (b.x + b.w - 2 > o.x && b.x + 2 < o.x + o.w && prevBottom <= o.y + 0.5 && newBottom >= o.y)
      best = best === null ? o.y : Math.min(best, o.y);
  }
  return best;
}

function updateBubbles(dt) {
  for (const b of level.bubbles) {
    b.t += dt;
    if (b.dying) b.dying += dt;
    // a little voice blip for every other letter as it appears
    const shown = Math.min(b.text.length, Math.floor(b.t / 0.022) + 1);
    if (!b.dying && shown > (b.shown || 0)) {
      for (let i = b.shown || 0; i < shown; i++)
        if (i % 2 === 0 && b.text[i] !== " ") Sound.play("blip", 0.22, (b.voice || 1) * (0.9 + Math.random() * 0.3));
      b.shown = shown;
    }
    if (b.falling && !b.dying) {
      b.vy = Math.min(500, b.vy + 900 * dt);
      const prev = b.y + b.h, next = prev + b.vy * dt;
      const land = bubbleLanding(b, prev, next);
      if (land !== null) {
        b.y = land - b.h;
        b.falling = false;
        b.landT = 0;
        shake(2);
        Sound.play("stack", 0.5);
      } else {
        b.y += b.vy * dt;
        if (b.y > level.pxH) dissolve(b);
      }
    }
  }
  level.bubbles = level.bubbles.filter((b) => !b.dying || b.dying < 0.35);
}

function bubbleAt(wx, wy) {
  const list = solidBubbles();
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    if (wx >= b.x - 2 && wx <= b.x + b.w + 2 && wy >= b.y - 2 && wy <= b.y + b.h + 2) return b;
  }
  return null;
}

function popBubble(b) {
  state.catches++;
  Sound.play("pop", 0.6);
  dissolve(b);
  shake(2);
}

// ---------- juice: shake, particles, squash, fades ----------
const shakeState = { amt: 0 };
function shake(a) { shakeState.amt = Math.max(shakeState.amt, a); }

let particles = [];
function burst(x, y, n, opts) {
  const o = Object.assign({ spread: 40, up: 30, life: 0.4, colors: ["#d9cbb8", "#b9a891", "#efe6d8"], size: 2, grav: 200 }, opts);
  for (let i = 0; i < n; i++) {
    particles.push({
      x, y, vx: (Math.random() - 0.5) * o.spread * 2, vy: -Math.random() * o.up,
      life: o.life * (0.6 + Math.random() * 0.6), t: 0, c: o.colors[i % o.colors.length], s: o.size, g: o.grav,
    });
  }
}
function updateParticles(dt) {
  for (const p of particles) { p.t += dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
  particles = particles.filter((p) => p.t < p.life);
}
function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
    ctx.fillStyle = p.c;
    ctx.fillRect(Math.round(p.x), Math.round(p.y), p.s, p.s);
  }
  ctx.globalAlpha = 1;
}

const squash = { x: 1, y: 1 };
function setSquash(x, y) { squash.x = x; squash.y = y; }
let fade = { t: 1, dur: 0.4 };

// ---------- player ----------
const player = { x: 0, y: 0, w: 12, h: 18, vx: 0, vy: 0, onGround: false, coyote: 0, buffer: 0, face: 1 };

function spawnPlayer() {
  player.x = level.start.x - player.w / 2;
  player.y = level.start.y - player.h;
  player.vx = player.vy = 0;
  player.onGround = false;
  player.spawnT = 0;
  if (level.ready) burst(player.x + player.w / 2, player.y + player.h / 2, 10, { colors: ["#9cf0a8", "#ffffff", "#7de07d"], spread: 50, up: 60, grav: 60, life: 0.5 });
}

function overlapsSolid(x, y, w, h) {
  const x0 = Math.floor(x / TILE), x1 = Math.floor((x + w - 0.001) / TILE);
  const y0 = Math.floor(y / TILE), y1 = Math.floor((y + h - 0.001) / TILE);
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++)
      if (isSolid(tileAt(tx, ty))) return { tx, ty };
  return null;
}

function moveX(p, dx) {
  p.x += dx;
  const hit = overlapsSolid(p.x, p.y, p.w, p.h);
  if (hit) {
    if (dx > 0) p.x = hit.tx * TILE - p.w;
    else if (dx < 0) p.x = (hit.tx + 1) * TILE;
    p.vx = 0;
  }
}

function moveY(p, dy) {
  const prevBottom = p.y + p.h;
  p.y += dy;
  p.onGround = false;
  const hit = overlapsSolid(p.x, p.y, p.w, p.h);
  if (hit) {
    if (dy > 0) { p.y = hit.ty * TILE - p.h; p.onGround = true; }
    else if (dy < 0) p.y = (hit.ty + 1) * TILE;
    p.vy = 0;
    return;
  }
  // speech bubbles are one-way platforms: land on top, pass through from below
  if (dy >= 0 && !(p.drop > 0)) {
    for (const b of solidBubbles()) {
      if (p.x + p.w > b.x + 1 && p.x < b.x + b.w - 1 && prevBottom <= b.y + 0.5 && p.y + p.h >= b.y) {
        p.y = b.y - p.h;
        p.vy = 0;
        p.onGround = true;
        return;
      }
    }
  }
}

function touchesSlime(p) {
  const x0 = Math.floor(p.x / TILE), x1 = Math.floor((p.x + p.w) / TILE);
  const ty = Math.floor((p.y + p.h - 4) / TILE);
  for (let tx = x0; tx <= x1; tx++) if (tileAt(tx, ty) === "~") return true;
  return false;
}

// one physics step for any body; inp = { dir, jump (held), down }
function stepBody(p, inp, dt) {
  const dir = inp.dir;
  const accel = p.onGround ? PHYS.accelGround : PHYS.accelAir;
  if (dir) {
    p.vx += dir * accel * dt;
    p.vx = Math.max(-PHYS.runSpeed, Math.min(PHYS.runSpeed, p.vx));
    p.face = dir;
  } else if (p.onGround) {
    const f = PHYS.friction * dt;
    p.vx = Math.abs(p.vx) <= f ? 0 : p.vx - Math.sign(p.vx) * f;
  } else {
    p.vx *= 0.995;
  }
  p.drop = (p.drop || 0) - dt;
  if (inp.down && p.onGround) p.drop = 0.18;
  p.coyote = p.onGround ? PHYS.coyote : p.coyote - dt;
  p.buffer -= dt;
  p.jumped = false;
  if (p.buffer > 0 && p.coyote > 0) {
    p.vy = -PHYS.jumpV;
    p.buffer = 0;
    p.coyote = 0;
    p.onGround = false;
    p.jumped = true;
  }
  if (!inp.jump && p.vy < 0) p.vy *= Math.pow(PHYS.jumpCut, dt * 30);
  const wasGround = p.onGround;
  p.vy = Math.min(PHYS.maxFall, p.vy + PHYS.gravity * dt);
  const vyBefore = p.vy;
  moveX(p, p.vx * dt);
  moveY(p, p.vy * dt);
  p.landed = !wasGround && p.onGround ? vyBefore : 0;
}

function atExit(p) {
  const e = level.exit;
  if (level.def.hiddenExit && !state.doorSpoke) return false;
  return e && p.x < e.x + e.w && p.x + p.w > e.x && p.y < e.y + e.h && p.y + p.h > e.y;
}

function updatePlayer(dt) {
  const inp = {
    dir: (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0),
    jump: keys.has("jump"),
    down: keys.has("down"),
  };
  stepBody(player, inp, dt);
  if (player.jumped) {
    Sound.play("jump", 0.35, 0.95 + Math.random() * 0.1);
    setSquash(0.75, 1.3);
    burst(player.x + player.w / 2, player.y + player.h, 5, { spread: 30, up: 10 });
  }
  if (player.landed > 120) {
    Sound.play("land", Math.min(0.5, player.landed / 800), 1.1);
    const k = Math.min(1, player.landed / 400);
    setSquash(1 + 0.35 * k, 1 - 0.3 * k);
    burst(player.x + player.w / 2, player.y + player.h, 4 + Math.round(6 * k), { spread: 45, up: 20 });
  }
  if (player.onGround && Math.abs(player.vx) > 40) {
    player.stepT = (player.stepT || 0) - dt;
    if (player.stepT <= 0) {
      player.stepT = 0.27;
      Sound.play("step" + Math.floor(Math.random() * 5), 0.22, 1.2);
      burst(player.x + player.w / 2 - player.face * 4, player.y + player.h, 2, { spread: 12, up: 8, life: 0.3 });
    }
  } else player.stepT = 0.05;
  if (touchesSlime(player) || player.y > level.pxH) {
    Sound.play("splash", 0.6);
    burst(player.x + player.w / 2, player.y + player.h - 4, 14, { colors: ["#3ed26a", "#2a9f55", "#9cf0a8"], spread: 60, up: 120, size: 3, grav: 500 });
    spawnPlayer();
    Sound.play("respawn", 0.25);
    state.retries++;
    return;
  }
  if (atExit(player)) levelCleared();
}

// ---------- camera ----------
const cam = { x: 0, y: 0 };
function updateCamera(dt, snap) {
  const tx = player.x + player.w / 2 - VW / 2 + player.face * 30;
  const ty = player.y + player.h / 2 - VH / 2;
  const maxX = Math.max(0, level.pxW - VW), maxY = Math.max(0, level.pxH - VH);
  const cx = Math.max(0, Math.min(maxX, tx)), cy = Math.max(0, Math.min(maxY, ty));
  if (snap) { cam.x = cx; cam.y = cy; return; }
  const k = 1 - Math.pow(0.002, dt);
  cam.x += (cx - cam.x) * k;
  cam.y += (cy - cam.y) * k;
}

// ---------- game state ----------
const state = { mode: "title", levelIndex: 0, won: false, clearT: 0, catches: 0, caught: null, hitstop: 0, levelT: 0, results: [] };

// best catches per level, kept in this browser
const SAVE_KEY = "caught-out-progress-v1";
const progress = (() => {
  try { const p = JSON.parse(localStorage.getItem(SAVE_KEY)); if (p && Array.isArray(p.best)) return p; } catch (e) { /* private mode */ }
  return { best: [] };
})();
function saveProgress() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch (e) { /* ignore */ } }
if (!Array.isArray(progress.skipped)) progress.skipped = [];
const unlocked = (i) => i === 0 || progress.best[i - 1] != null || !!progress.skipped[i - 1];
// after three retries (or two minutes) in one room, the pause menu offers to skip it
const canSkip = () => state.retries >= 3 || state.roomT > 120;
function skipRoom() {
  const i = state.levelIndex;
  if (progress.best[i] == null) progress.skipped[i] = true;
  saveProgress();
  state.results[i] = progress.best[i] != null ? { catches: progress.best[i], par: LEVELS[i].par } : { skipped: true, par: LEVELS[i].par };
  state.mode = "play";
  nextLevel();
}

function levelCleared() {
  if (state.won) return;
  state.won = true;
  state.clearT = 0;
  state.nextQueued = false;
  const i = state.levelIndex;
  if (progress.best[i] == null || state.catches < progress.best[i]) progress.best[i] = state.catches;
  saveProgress();
  Sound.play(state.levelIndex === LEVELS.length - 1 ? "ending" : "clear", 0.6);
  Sound.duck(3);
  state.results[state.levelIndex] = { catches: state.catches, par: LEVELS[state.levelIndex].par };
}

const CLEAR_READY = 0.5;   // seconds before the level-clear card takes Enter / Space / click
function stars(catches, par) { return catches <= par ? 3 : catches <= par + 2 ? 2 : 1; }

// fresh = arriving at a room; otherwise it is a retry of the same room (R, the restart icon, a fall)
function loadLevel(i, fresh) {
  if (fresh || i !== state.retryLevel) { state.retryLevel = i; state.retries = 0; state.roomT = 0; }
  else state.retries++;
  state.levelIndex = i;
  state.won = false;
  state.levelT = 0;
  state.catches = 0;
  state.caught = null;
  state.doorSpoke = false;
  level = parseLevel(LEVELS[i]);
  level.ents = (LEVELS[i].ents || []).map(makeEntity);
  level.bubbles = [];
  level.bubbleSeq = 0;
  particles = [];
  fade = { t: 0, dur: 0.45 };
  spawnPlayer();
  level.ready = true;
  updateCamera(0, true);
}

function nextLevel() {
  if (state.levelIndex >= LEVELS.length - 1) { state.mode = "end"; ui.focus = 0; state.endT = 0; Sound.duck(4); return; }
  loadLevel(state.levelIndex + 1, true);
}

function startLevel(i, fresh = true) {
  state.mode = "play";
  loadLevel(i, fresh);
}

function update(dt) {
  mouse.wx = mouse.x + cam.x;
  mouse.wy = mouse.y + cam.y;
  if (pressed.has("pause")) {
    if (state.mode === "play" && !state.won) { state.mode = "pause"; ui.focus = 0; }
    else if (state.mode === "pause") state.mode = "play";
    else if (state.mode === "select" || state.mode === "credits") { state.mode = "title"; ui.focus = 0; }
  }
  if (state.mode !== "play") {
    Sound.setTension(0);
    uiInput();
    animT += dt;
    fade.t += dt;
    state.endT = (state.endT || 0) + dt;
    if (state.mode === "title") for (const e of level.ents) updateEntity(e, dt);
    updateParticles(dt);
    return;
  }
  if (pressed.has("jump")) player.buffer = PHYS.buffer;
  if (pressed.has("restart")) loadLevel(state.levelIndex);
  mouse.wx = mouse.x + cam.x;
  mouse.wy = mouse.y + cam.y;
  if (mouse.clicked) {
    const b = bubbleAt(mouse.wx, mouse.wy);
    if (b) popBubble(b);
  }
  shakeState.amt = Math.max(0, shakeState.amt - dt * 20);
  fade.t += dt;
  state.flash = Math.max(0, (state.flash || 0) - dt * 4);
  if (state.hitstop > 0) { state.hitstop -= dt; return; }
  animT += dt;
  updateParticles(dt);
  squash.x += (1 - squash.x) * Math.min(1, dt * 14);
  squash.y += (1 - squash.y) * Math.min(1, dt * 14);
  player.spawnT = (player.spawnT || 0) + dt;
  for (const e of level.ents) updateEntity(e, dt);
  updateBubbles(dt);
  Sound.setTension(level.ents.reduce((m, e) => Math.max(m, e.meter > 0 ? 0.25 + 0.75 * e.meter : 0), 0));
  state.levelT += dt;
  state.roomT += dt;
  if (state.won) {
    state.clearT += dt;
    // a press while the card pops in is kept and acted on as soon as the card is readable
    if (state.clearT > 0.15 && (pressed.has("confirm") || pressed.has("jump") || mouse.clicked)) state.nextQueued = true;
    if ((state.clearT > CLEAR_READY && state.nextQueued) || state.clearT > 4) nextLevel();
  } else if (state.caught) {
    state.caught.t += dt;
    if (state.caught.t > 0.8) { state.caught = null; spawnPlayer(); Sound.play("respawn", 0.3); }
  } else {
    updatePlayer(dt);
    watch(dt);
  }
  updateCamera(dt, false);
}

// ---------- mouse ----------
const mouse = { x: 0, y: 0, wx: 0, wy: 0, clicked: false, down: false };
function mousePos(ev) {
  const r = canvas.getBoundingClientRect();
  mouse.x = ((ev.clientX - r.left) / r.width) * VW;
  mouse.y = ((ev.clientY - r.top) / r.height) * VH;
  mouse.wx = mouse.x + cam.x;
  mouse.wy = mouse.y + cam.y;
}
canvas.addEventListener("mousemove", (ev) => { mousePos(ev); mouse.moved = true; });
canvas.addEventListener("contextmenu", (ev) => ev.preventDefault());
window.addEventListener("mouseup", () => { mouse.down = false; });
canvas.addEventListener("mousedown", (ev) => {
  Sound.unlock();
  mousePos(ev);
  mouse.down = true;
  window.focus();
  canvas.focus();
  let btn = hudButtonAt(mouse.x, mouse.y);
  if (btn && btn !== HUD_BUTTONS[0] && !(state.mode === "play" && !state.won)) btn = null;   // the speaker works everywhere
  if (btn) { btn.act(); Sound.play("click", 0.5); return; }
  mouse.clicked = true;
});

// HUD buttons (screen space, 480x270)
const HUD_BUTTONS = [
  { x: VW - 20, y: 3, w: 15, h: 15, icon: () => (Sound.muted ? "iconOff" : "iconOn"), act: () => Sound.toggleMute() },
  { x: VW - 38, y: 3, w: 15, h: 15, icon: () => "iconRestart", act: () => loadLevel(state.levelIndex) },
  { x: VW - 56, y: 3, w: 15, h: 15, icon: () => "iconPause", act: () => { state.mode = "pause"; ui.focus = 0; } },
];
function hudButtonAt(x, y) {
  return HUD_BUTTONS.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || null;
}

// ---------- render ----------
function drawBackground() {
  // night sky: Kenney background tiles, darkened, slow parallax
  const T = 48; // background tiles drawn at 2x (24px -> 48 world px)
  const px = cam.x * 0.25, horizon = 120 - cam.y * 0.1;
  const first = Math.floor(px / T), off = px - first * T;
  for (let i = 0; i * T - off < VW; i++) {
    const x = i * T - off, col = (((first + i) % 4) + 4) % 4;
    for (let y = horizon - T * 3; y < horizon; y += T) spr("bg", col, x, y, false, T, T);
    spr("bg", 8 + col, x, horizon, false, T, T);
    for (let y = horizon + T; y < VH + T; y += T) spr("bg", 16 + col, x, y, false, T, T);
  }
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = "#3b3463";
  ctx.fillRect(0, 0, VW, VH);
  ctx.restore();
  ctx.fillStyle = "rgba(20,16,34,0.35)";
  ctx.fillRect(0, 0, VW, VH);
  // far girders of the building, slower than the level
  const gx = cam.x * 0.5, span = 126;
  ctx.globalAlpha = 0.22;
  for (let x = -(gx % span) - span; x < VW + span; x += span) {
    for (let y = 18; y < VH; y += TILE) spr("ind", y === 18 ? 36 : 52, x, y - (cam.y * 0.5) % TILE);
    spr("ind", 4, x - 18, 30); spr("ind", 5, x, 30); spr("ind", 6, x + 18, 30);
  }
  ctx.globalAlpha = 1;
}

function drawTiles() {
  const x0 = Math.floor(cam.x / TILE) - 1, x1 = Math.ceil((cam.x + VW) / TILE);
  for (let ty = 0; ty < level.h; ty++)
    for (let tx = Math.max(0, x0); tx <= Math.min(level.w - 1, x1); tx++) {
      const c = level.tiles[ty][tx], X = tx * TILE, Y = ty * TILE;
      if (c === "#") spr("ind", groundIndex(tx, ty), X, Y);
      else if (c === "=") spr("ind", girderIndex(tx, ty), X, Y);
      else if (c === "~") spr("ind", tileAt(tx, ty - 1) === "~" ? 45 : 13, X, Y);
      else if (DECOR[c]) spr(DECOR[c][0], DECOR[c][1], X, Y);
    }
}

function drawExit() {
  const e = level.exit;
  if (!e) return;
  if (level.def.hiddenExit) {
    if (!state.doorSpoke) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (state.levelT - state.doorT) / 0.8);
    spr("tiles", 110, e.x, e.y - TILE);
    spr("tiles", 130, e.x, e.y);
    spr("tiles", 150, e.x, e.y + TILE);
    ctx.restore();
    return;
  }
  spr("tiles", 110, e.x, e.y - TILE);
  spr("tiles", 130, e.x, e.y);
  spr("tiles", 150, e.x, e.y + TILE);
}

function drawPlayer() {
  const moving = Math.abs(player.vx) > 10 && player.onGround;
  const frame = !player.onGround ? 1 : moving ? (Math.floor(animT * 8) % 2) : 0;
  const pop = player.spawnT < 0.2 ? easeBack(player.spawnT / 0.2) : 1;
  const fx = player.x + player.w / 2, fy = player.y + player.h + 1;
  ctx.save();
  ctx.translate(fx, fy);
  ctx.scale(squash.x * pop, squash.y * pop);
  spr("intr", frame, -12, -24, player.face < 0);
  ctx.restore();
  // how close someone is to spotting you
  let m = 0;
  for (const e of level.ents) if (e.meter > m) m = e.meter;
  if (m > 0) {
    const px = Math.round(player.x + player.w / 2), py = Math.round(player.y - 12);
    const s = 1 + m * 0.6 + (m > 0.66 ? Math.sin(animT * 60) * 0.15 : 0);
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(s, s);
    ctx.font = "16px KPixel";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#14101f";
    ctx.fillText(m > 0.66 ? "!" : "?", 1, 1);
    ctx.fillStyle = m > 0.66 ? "#ff5a46" : "#ffd25a";
    ctx.fillText(m > 0.66 ? "!" : "?", 0, 0);
    ctx.restore();
    ctx.textAlign = "left";
  }
}

function drawLaser(e) {
  spr("ind", 83, e.x - 9, e.y0 - 14);
  if (!e.active) return;
  const flick = 0.75 + Math.random() * 0.25;
  ctx.fillStyle = `rgba(255,60,60,${0.25 * flick})`;
  ctx.fillRect(e.x - 3, e.y0, 6, e.y1 - e.y0);
  ctx.fillStyle = `rgba(255,120,110,${flick})`;
  ctx.fillRect(e.x - 1, e.y0, 2, e.y1 - e.y0);
  ctx.fillStyle = "rgba(255,230,220,0.9)";
  ctx.fillRect(e.x - 0.5, e.y0, 1, e.y1 - e.y0);
}

function drawDoor(e) {
  spr("tiles", 110, e.x, e.y - 3 * TILE);
  spr("tiles", 130, e.x, e.y - 2 * TILE);
  spr("tiles", 150, e.x, e.y - TILE);
}

function drawCone(e) {
  if (!e.k.watcher) return;
  const o = eyeOf(e), a = coneAngle(e), n = 22;
  const hot = e.meter > 0 || e.alert > 0;
  const g = ctx.createRadialGradient(o.x, o.y, 2, o.x, o.y, e.range);
  const c = hot ? "255,90,70" : "255,226,130";
  g.addColorStop(0, `rgba(${c},0.42)`);
  g.addColorStop(1, `rgba(${c},0.04)`);
  ctx.beginPath();
  ctx.moveTo(o.x, o.y);
  for (let i = 0; i <= n; i++) {
    const t = a - e.half + (2 * e.half * i) / n;
    const d = castRay(o.x, o.y, t, e.range);
    ctx.lineTo(o.x + Math.cos(t) * d, o.y + Math.sin(t) * d);
  }
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
}

function drawEntity(e) {
  if (e.t === "laser") return drawLaser(e);
  if (e.t === "door") return drawDoor(e);
  if (e.t === "cam") {
    spr("ind", 58, e.x - 9, e.y - 27);
    spr("ind", 99, e.x - 9, e.y - 9);
    if (e.alert > 0) badge(e.x + 12, e.y - 8, "!", "#ff5a46", (1.1 - e.alert) / 0.15);
    const blink = e.alert > 0 || e.meter > 0 ? "#ff5a46" : (Math.floor(animT * 2) % 2 ? "#ff5a46" : "#5a2a2a");
    ctx.fillStyle = blink;
    ctx.fillRect(e.x + 3, e.y - 7, 2, 2);
    if (e.meter > 0 && e.alert <= 0) {
      ctx.fillStyle = "rgba(20,16,34,0.8)";
      ctx.fillRect(e.x - 9, e.y - 16, 18, 4);
      ctx.fillStyle = e.meter > 0.66 ? "#ff5a46" : "#ffd25a";
      ctx.fillRect(e.x - 8, e.y - 15, 16 * e.meter, 2);
    }
    return;
  }
  const walking = e.speed && e.pause <= 0 && e.look <= 0 && e.alert <= 0;
  const f = e.k.frames[walking ? Math.floor(e.walkT * 6) % 2 : 0];
  const bob = walking ? -Math.abs(Math.sin(e.walkT * 9)) * 1.5 : 0;
  // double-take: glance back over the shoulder, then turn
  const face = e.look > 0 && e.look < 0.2 ? -e.dir : e.dir;
  spr("chars", f, e.x - 12, e.y - 24 + 1 + bob, face < 0);
  if (e.look > 0) badge(e.x, e.y - 30, "?", "#ffd25a", 1 - e.look / 0.35);
  if (e.alert > 0) badge(e.x, e.y - 30, "!", "#ff5a46", (1.1 - e.alert) / 0.15);
  if (e.meter > 0 && e.alert <= 0) {
    ctx.fillStyle = "rgba(20,16,34,0.8)";
    ctx.fillRect(e.x - 9, e.y - 31, 18, 4);
    ctx.fillStyle = e.meter > 0.66 ? "#ff5a46" : "#ffd25a";
    ctx.fillRect(e.x - 8, e.y - 30, 16 * e.meter, 2);
  }
}

function badge(x, y, ch, color, t) {
  const k = easeBack(Math.max(0, Math.min(1, t)));
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.scale(k, k);
  panel("panel", -6, -8, 12, 15, 8);
  ctx.font = "16px KPixel";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color === "#ffd25a" ? "#c28a10" : "#e2402e";
  ctx.fillText(ch, 0.5, -1);
  ctx.restore();
  ctx.textAlign = "left";
}

function easeBack(t) { const c = 2.2; t = Math.min(1, t); return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }

function drawBubble(b, hover) {
  const grow = easeBack(b.t / 0.16);
  const fade = b.dying ? Math.max(0, 1 - b.dying / 0.35) : 1;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.translate(cx, cy);
  const sx = b.dying ? 1 + b.dying : grow, sy = b.dying ? 1 - b.dying * 2 : grow;
  ctx.scale(Math.max(0.05, sx), Math.max(0.05, sy));
  ctx.translate(-cx, -cy);
  panel(hover ? "panelRed" : "panel", b.x, b.y, b.w, b.h, 8);
  // letters pop in one at a time
  ctx.font = BUBBLE_FONT;
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#2b2540";
  const n = b.text.length, shown = Math.min(n, Math.floor(b.t / 0.022) + 1);
  let x = b.x + 5;
  for (let i = 0; i < shown; i++) {
    const ch = b.text[i], cw = textWidth(b.text.slice(0, i + 1)) - textWidth(b.text.slice(0, i));
    const age = b.t - i * 0.022, pop = age < 0.1 ? 1 + (0.1 - age) * 6 : 1;
    ctx.save();
    ctx.translate(x + cw / 2, cy - 1);
    ctx.scale(pop, pop);
    ctx.fillText(ch, -cw / 2, 0);
    ctx.restore();
    x += cw;
  }
  ctx.restore();
}

// while someone's meter fills, a faint outline shows where their words would land if it filled now
function drawGhost() {
  let e = null;
  for (const o of level.ents) if (o.meter > 0 && (!e || o.meter > e.meter)) e = o;
  if (!e || !e.k.watcher) return;
  const w = textWidth(e.k.line) + 10;
  let cx, top;
  if (e.t === "cam") { cx = e.x; top = e.y + TILE / 2 + e.drop * TILE; }
  else { cx = player.x + player.w / 2; top = player.y + player.h; }
  const x = Math.round(Math.max(0, Math.min(level.pxW - w, cx - w / 2))), y = Math.round(top);
  const pulse = 0.5 + 0.5 * Math.sin(animT * 18);
  ctx.save();
  ctx.globalAlpha = 0.12 + 0.22 * e.meter;
  panel("panel", x, y, w, BUBBLE_H, 8);
  ctx.globalAlpha = 0.35 + 0.45 * e.meter * (0.7 + 0.3 * pulse);
  ctx.strokeStyle = e.meter > 0.66 ? "#ff5a46" : "#ffd25a";
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 2]);
  ctx.lineDashOffset = -animT * 12;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, BUBBLE_H - 1);
  ctx.restore();
}

function drawCaughtPlayer() {
  const c = state.caught;
  if (!c) return false;
  if (Math.floor(c.t * 16) % 2 === 0) {
    const x = player.x + player.w / 2 - 12, y = player.y + player.h - 24 + 1;
    spr("intr", 1, x, y, player.face < 0);
  }
  return true;
}

function render() {
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  drawBackground();
  const sh = shakeState.amt, ox = (Math.random() - 0.5) * sh, oy = (Math.random() - 0.5) * sh;
  ctx.setTransform(SCALE, 0, 0, SCALE, -Math.round((cam.x + ox) * SCALE), -Math.round((cam.y + oy) * SCALE));
  drawTiles();
  drawExit();
  for (const e of level.ents) drawCone(e);
  for (const e of level.ents) drawEntity(e);
  const hover = state.caught || state.mode !== "play" ? null : bubbleAt(mouse.wx, mouse.wy);
  for (const b of level.bubbles) drawBubble(b, b === hover);
  if (state.mode === "play" && !state.caught && !state.won) drawGhost();
  if (state.mode !== "title" && !drawCaughtPlayer()) drawPlayer();
  drawParticles();
  if (hover) {
    ctx.font = "8px KPixel";
    const tip = "CLICK TO POP  (+1 CAUGHT)", w = ctx.measureText(tip).width + 8;
    const tx = Math.max(cam.x + 2, Math.min(cam.x + VW - w - 2, mouse.wx - w / 2)), ty = hover.y - 14;
    ctx.fillStyle = "rgba(20,16,34,0.85)";
    ctx.fillRect(tx, ty, w, 11);
    ctx.fillStyle = "#ffd2c8";
    ctx.textBaseline = "top";
    ctx.fillText(tip, tx + 4, ty + 2);
  }

  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  if (state.flash > 0) {
    ctx.fillStyle = `rgba(255,90,70,${0.25 * state.flash})`;
    ctx.fillRect(0, 0, VW, VH);
  }
  ui.buttons = [];
  if (state.mode === "play" || state.mode === "pause") drawHud();
  if (state.mode !== "play") drawScreen();
  if (fade.t < fade.dur) {
    ctx.fillStyle = `rgba(14,11,22,${1 - fade.t / fade.dur})`;
    ctx.fillRect(0, 0, VW, VH);
  }
}

function hudText(t, x, y, color, align, font) {
  ctx.font = font || "8px KMini";
  ctx.textAlign = align || "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "rgba(20,16,34,0.9)";
  ctx.fillText(t, x + 1, y + 1);
  ctx.fillStyle = color || "#fff";
  ctx.fillText(t, x, y);
  ctx.textAlign = "left";
}

function drawHud() {
  const def = LEVELS[state.levelIndex];
  ctx.fillStyle = "rgba(20,16,34,0.55)";
  ctx.fillRect(0, 0, VW, 20);
  hudText(`${state.levelIndex + 1}. ${def.name}`, 6, 6, "#ffd25a");
  const over = state.catches > def.par;
  hudText(`CAUGHT ${state.catches}`, 250, 6, over ? "#ff8a6a" : "#ffffff", "right");
  hudText(`PAR ${def.par}`, 260, 6, "#9fe0a0");
  for (const b of HUD_BUTTONS) {
    const hot = hudButtonAt(mouse.x, mouse.y) === b;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = hot ? 1 : 0.75;
    if (IMG[b.icon()]) ctx.drawImage(IMG[b.icon()], b.x, b.y, b.w, b.h);
    ctx.restore();
  }
  if (canSkip() && !state.won) hudText("STUCK? ESC, THEN SKIP ROOM", VW - 6, 24, "#ffd25a", "right", "8px KPixel");
  const hint = state.doorSpoke && def.afterDoor ? def.afterDoor : def.hint;
  if (hint && !state.won) {
    ctx.font = "8px KPixel";
    const w = ctx.measureText(hint).width + 12;
    ctx.fillStyle = "rgba(20,16,34,0.6)";
    ctx.fillRect(VW / 2 - w / 2, VH - 17, w, 13);
    hudText(hint, VW / 2, VH - 15, "#e8e4f0", "center", "8px KPixel");
  }
  if (state.won) {
    const r = state.results[state.levelIndex], n = stars(r.catches, r.par);
    const k = easeBack(state.clearT / 0.3);
    ctx.save();
    ctx.translate(VW / 2, VH / 2);
    ctx.scale(k, k);
    panel("panel", -90, -36, 180, 72, 8);
    ctx.restore();
    if (state.clearT > 0.15) {
      plainText("YOU GOT OUT", VW / 2, VH / 2 - 30, "#2b2540", "center", "16px KPixel");
      plainText(`CAUGHT ${r.catches}   PAR ${r.par}`, VW / 2, VH / 2 - 10, "#5a5070", "center");
      drawStars(VW / 2, VH / 2 + 8, n, state.clearT - 0.2);
      if (state.clearT > CLEAR_READY) {
        const go = state.nextQueued ? "NEXT ROOM..." : "ENTER FOR NEXT";
        plainText(n < 3 ? "R TO RETRY FOR PAR  -  " + go : go, VW / 2, VH / 2 + 22, "#8a80a0", "center", "8px KPixel");
      }
    }
  }
}

// ---------- screens: title, level select, pause, end, credits ----------
const ui = { buttons: [], focus: 0 };

function plainText(t, x, y, color, align, font) {
  ctx.font = font || "8px KMini";
  ctx.textAlign = align || "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = color;
  ctx.fillText(t, x, y);
  ctx.textAlign = "left";
}

let goldStar = null, greyStar = null;
function tintedIcon(key, color) {
  const im = IMG[key];
  if (!im) return null;
  const c = document.createElement("canvas");
  c.width = im.width; c.height = im.height;
  const g = c.getContext("2d");
  g.drawImage(im, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

function drawStars(cx, cy, n, t) {
  goldStar = goldStar || tintedIcon("iconStar", "#f2b632");
  greyStar = greyStar || tintedIcon("iconStar", "#c9c2d6");
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  for (let i = 0; i < 3; i++) {
    const k = t === undefined ? 1 : easeBack((t - i * 0.12) / 0.25);
    if (k <= 0) continue;
    const s = 12 * k, x = cx + (i - 1) * 15;
    ctx.drawImage(i < n ? goldStar : greyStar, x - s / 2, cy - s / 2, s, s);
  }
  ctx.restore();
}

function button(label, x, y, w, h, act, opts) {
  opts = opts || {};
  const idx = ui.buttons.length;
  ui.buttons.push({ x, y, w, h, act, disabled: opts.disabled });
  const hot = ui.focus === idx && !opts.disabled;
  const press = hot && mouse.down ? 1 : 0;
  ctx.globalAlpha = opts.disabled ? 0.45 : 1;
  panel(opts.disabled ? "btnOff" : hot ? "btnHot" : "btn", x, y + press, w, h, 8);
  ctx.globalAlpha = 1;
  const col = opts.disabled ? "#8f8aa0" : hot ? "#4a3510" : "#ffffff";
  plainText(label, x + w / 2, y + h / 2 - 4 + press, col, "center", opts.font);
  return idx;
}

function uiInput() {
  const n = ui.buttons.length;
  if (!n) return;
  // mouse hover moves focus
  if (mouse.moved) {
    const i = ui.buttons.findIndex((b) => mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h);
    if (i >= 0 && i !== ui.focus) { ui.focus = i; Sound.play("tick", 0.3, 1.4); }
    mouse.moved = false;
  }
  const move = (d) => {
    for (let k = 1; k <= n; k++) {
      const j = (ui.focus + d * k + n * 10) % n;
      if (!ui.buttons[j].disabled) { ui.focus = j; Sound.play("tick", 0.3, 1.4); return; }
    }
  };
  if (menuPressed.has("down") || menuPressed.has("right")) move(1);
  if (menuPressed.has("up") || menuPressed.has("left")) move(-1);
  ui.focus = Math.min(ui.focus, n - 1);
  let go = null;
  if (menuPressed.has("ok")) go = ui.buttons[ui.focus];
  if (mouse.clicked) {
    go = ui.buttons.find((b) => mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h) || null;
  }
  if (go && !go.disabled) { Sound.play("click", 0.5); go.act(); }
}

function dim(a) {
  ctx.fillStyle = `rgba(14,11,22,${a})`;
  ctx.fillRect(0, 0, VW, VH);
}

function drawMuteIcon() {
  const b = HUD_BUTTONS[0];
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.globalAlpha = hudButtonAt(mouse.x, mouse.y) === b ? 1 : 0.75;
  const im = IMG[b.icon()];
  if (im) ctx.drawImage(im, b.x, b.y, b.w, b.h);
  ctx.restore();
}

function drawScreen() {
  if (state.mode === "title") drawTitle();
  else if (state.mode === "select") drawSelect();
  else if (state.mode === "pause") drawPause();
  else if (state.mode === "end") drawEnd();
  else if (state.mode === "credits") drawCredits();
  if (state.mode !== "pause") drawMuteIcon();
}

function drawTitle() {
  dim(0.45);
  const bob = Math.sin(animT * 2) * 2;
  plainText("CAUGHT OUT", VW / 2 + 2, 34 + bob + 2, "#14101f", "center", "32px KPixel");
  plainText("CAUGHT OUT", VW / 2, 34 + bob, "#ffd25a", "center", "32px KPixel");
  // the theme line as a speech bubble with our intruder standing on it
  const line = LINE, w = textWidth(line) + 10, x = VW / 2 - w / 2, y = 108;
  panel("panel", x, y, w, BUBBLE_H, 8);
  ctx.font = BUBBLE_FONT; ctx.textBaseline = "middle"; ctx.fillStyle = "#2b2540";
  ctx.fillText(line, x + 5, y + BUBBLE_H / 2 - 1);
  spr("intr", Math.floor(animT * 2) % 2, VW / 2 - 12, y - 23);
  plainText("EVERY TIME SOMEONE SAYS IT, THE WORDS BECOME A PLATFORM.", VW / 2, 130, "#e8e4f0", "center", "8px KPixel");
  plainText("GET CAUGHT ON PURPOSE.", VW / 2, 141, "#ff8a6a", "center", "8px KPixel");
  // continue at the first room neither cleared nor skipped
  const firstOpen = LEVELS.findIndex((L, i) => progress.best[i] == null && !progress.skipped[i]);
  const cont = LEVELS.some((L, i) => progress.best[i] != null || progress.skipped[i]);
  button(cont ? "CONTINUE" : "PLAY", VW / 2 - 50, 160, 100, 20, () => startLevel(firstOpen < 0 ? 0 : firstOpen));
  button("LEVELS", VW / 2 - 50, 184, 100, 20, () => { state.mode = "select"; ui.focus = 0; });
  button("CREDITS", VW / 2 - 50, 208, 100, 20, () => { state.mode = "credits"; ui.focus = 0; });
  const blink = Math.floor(animT * 2) % 2 === 0;
  plainText(Sound.running ? "SOUND ON  -  M TO MUTE" : (blink ? "CLICK OR PRESS ANY KEY: SOUND STARTS ON" : ""), VW / 2, 236, "#9fe0a0", "center", "8px KPixel");
  plainText("MOVE A/D OR ARROWS   JUMP W/SPACE   R RETRY   ESC PAUSE   F FULLSCREEN   CLICK A BUBBLE TO POP IT", VW / 2, 252, "#b8b0c8", "center", "8px KPixel");
}

function drawSelect() {
  dim(0.75);
  plainText("CHOOSE A ROOM", VW / 2, 18, "#ffd25a", "center", "16px KPixel");
  const cw = 104, ch = 70, gx = 10, x0 = (VW - (cw * 4 + gx * 3)) / 2, y0 = 50;
  LEVELS.forEach((L, i) => {
    const x = x0 + (i % 4) * (cw + gx), y = y0 + Math.floor(i / 4) * (ch + 10);
    const open = unlocked(i);
    button("", x, y, cw, ch, () => startLevel(i), { disabled: !open });
    const hot = ui.focus === i && open;
    const col = !open ? "#8f8aa0" : hot ? "#4a3510" : "#ffffff";
    plainText(String(i + 1), x + cw / 2, y + 8, col, "center", "16px KPixel");
    plainText(L.name, x + cw / 2, y + 30, col, "center");
    const best = progress.best[i];
    if (best != null) {
      drawStars(x + cw / 2, y + 50, stars(best, L.par));
      plainText(`BEST ${best}  PAR ${L.par}`, x + cw / 2, y + 58, col, "center", "8px KPixel");
    } else plainText(!open ? "LOCKED" : progress.skipped[i] ? `SKIPPED  PAR ${L.par}` : `PAR ${L.par}`, x + cw / 2, y + 48, col, "center", "8px KPixel");
  });
  button("BACK", VW / 2 - 40, 226, 80, 20, () => { state.mode = "title"; ui.focus = 0; });
}

function drawPause() {
  dim(0.6);
  const skip = canSkip() && !state.won;
  let y = skip ? 72 : 84;
  plainText("PAUSED", VW / 2, y - 32, "#ffd25a", "center", "16px KPixel");
  const row = (label, act) => { button(label, VW / 2 - 55, y, 110, 20, act); y += 24; };
  row("RESUME", () => { state.mode = "play"; });
  row("RESTART ROOM", () => startLevel(state.levelIndex, false));
  if (skip) row(state.levelIndex === LEVELS.length - 1 ? "SKIP TO THE END" : "SKIP ROOM", skipRoom);
  row("ALL ROOMS", () => { state.mode = "select"; ui.focus = state.levelIndex; });
  row(Sound.muted ? "SOUND: OFF" : "SOUND: ON", () => Sound.toggleMute());
  row("TITLE", () => { state.mode = "title"; ui.focus = 0; loadLevel(0, true); });
}

function drawEnd() {
  dim(0.88);
  const t = state.endT || 0;
  plainText("YOU GOT OUT.", VW / 2, 14, "#ffd25a", "center", "16px KPixel");
  let total = 0, par = 0, said = 0;
  LEVELS.forEach((L, i) => {
    const r = state.results[i], best = r && !r.skipped ? r.catches : progress.best[i];
    const y = 44 + i * 16;
    if (t < 0.3 + i * 0.12) return;
    plainText(`${i + 1}. ${L.name}`, 120, y, "#e8e4f0");
    plainText(best == null ? (progress.skipped[i] ? "SKIPPED" : "-") : `${best} / ${L.par}`, 300, y, best != null && best <= L.par ? "#9fe0a0" : "#ffb09a", "right");
    if (best != null) drawStars(340, y + 4, stars(best, L.par));
    total += best || 0; par += L.par; said += best || 0;
  });
  if (t > 1.5) {
    plainText(`CAUGHT ${total} TIMES.  PAR ${par}.`, VW / 2, 178, "#ffffff", "center");
    plainText(`${said + 1} TIMES, SOMEONE (OR SOMETHING) SAID YOU WEREN'T SUPPOSED TO BE HERE.`, VW / 2, 192, "#e8e4f0", "center", "8px KPixel");
    plainText("YOU STOOD ON EVERY ONE OF THOSE WORDS ON THE WAY OUT.", VW / 2, 203, "#ff8a6a", "center", "8px KPixel");
  }
  button("ALL ROOMS", VW / 2 - 130, 224, 80, 20, () => { state.mode = "select"; ui.focus = 0; });
  button("PLAY AGAIN", VW / 2 - 40, 224, 80, 20, () => startLevel(0));
  button("CREDITS", VW / 2 + 50, 224, 80, 20, () => { state.mode = "credits"; ui.focus = 0; });
}

function drawCredits() {
  dim(0.85);
  plainText("CREDITS", VW / 2, 16, "#ffd25a", "center", "16px KPixel");
  const lines = [
    ["CAUGHT OUT", "#ffffff", "8px KMini"],
    ["MADE FOR GOEDWARE GAME JAM COMMUNITY EDITION 2", "#e8e4f0"],
    ["THEME: YOU'RE NOT SUPPOSED TO BE HERE", "#e8e4f0"],
    ["", ""],
    ["ASSETS BY KENNEY (KENNEY.NL), CC0", "#9fe0a0", "8px KMini"],
    ["PIXEL PLATFORMER, PIXEL PLATFORMER INDUSTRIAL EXPANSION,", "#e8e4f0"],
    ["PIXEL UI PACK, GAME ICONS, KENNEY FONTS (KENNEY PIXEL, MINI SQUARE),", "#e8e4f0"],
    ["DIGITAL AUDIO, IMPACT SOUNDS, INTERFACE SOUNDS, MUSIC JINGLES", "#e8e4f0"],
    ["", ""],
    ["THE MUSIC IS KENNEY'S PLUCK, TICK AND THUD SOUNDS, PITCHED AND SEQUENCED IN CODE.", "#b8b0c8"],
    ["THE INTRUDER IS KENNEY'S ALIEN, RECOLOURED, WITH A BURGLAR'S MASK ADDED.", "#b8b0c8"],
    ["NO OTHER ART OR AUDIO WAS USED.", "#b8b0c8"],
  ];
  lines.forEach(([t, c, f], i) => plainText(t, VW / 2, 46 + i * 14, c || "#fff", "center", f || "8px KPixel"));
  button("BACK", VW / 2 - 40, 226, 80, 20, () => { state.mode = "title"; ui.focus = 0; });
}

// ---------- loop ----------
let last = performance.now(), acc = 0;
function frame(now) {
  acc += Math.min(0.1, (now - last) / 1000);
  last = now;
  while (acc >= STEP) {
    update(STEP);
    pressed.clear();
    menuPressed.clear();
    mouse.clicked = false;
    acc -= STEP;
  }
  render();
  requestAnimationFrame(frame);
}

Promise.all([loadImages(IMAGES), loadFonts(), Sound.preload()]).then(() => {
  loadLevel(0, true);
  canvas.focus();
  requestAnimationFrame(frame);
});

// testing hooks: run the real physics on a copy of the player, and ask a watcher what it sees
window.__game = {
  startLevel, get mode() { return state.mode; }, progress,
  state, player, Sound, get level() { return level; }, loadLevel, addBubble, sees, stepBody, atExit, touchesSlime, placeWords, doorSpeaks,
  settle() { for (let i = 0; i < 400; i++) updateBubbles(1 / 120); },
  body(x, y) { return { x, y, w: player.w, h: player.h, vx: 0, vy: 0, onGround: false, coyote: 0, buffer: 0, face: 1 }; },
};
})();
