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
  KeyR: "restart", Escape: "pause", KeyM: "mute",
  Enter: "confirm",
};
window.addEventListener("keydown", (e) => {
  const a = KEYMAP[e.code];
  if (!a) return;
  e.preventDefault();
  if (!keys.has(a)) pressed.add(a);
  keys.add(a);
});
window.addEventListener("keyup", (e) => {
  const a = KEYMAP[e.code];
  if (a) keys.delete(a);
});
window.addEventListener("blur", () => keys.clear());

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
  bg: "assets/img/backgrounds.png",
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
const SHEETS = { tiles: ["tiles", 18, 20], ind: ["ind", 18, 16], chars: ["chars", 24, 9], bg: ["bg", 24, 8] };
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
  const ents = (def.ents || []).map(makeEntity);
  return { def, w, h, tiles, start, exit, ents, pxW: w * TILE, pxH: h * TILE };
}

function tileAt(tx, ty) {
  if (tx < 0 || tx >= level.w) return "#";
  if (ty < 0) return ".";
  if (ty >= level.h) return "#";
  return level.tiles[ty][tx];
}
const isSolid = (c) => c === "#" || c === "=";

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

// ---------- watchers (guards, dogs) ----------
const KINDS = {
  guard: { frames: [9, 10], eye: 15, range: 120, half: 0.34, speed: 28, fill: 0.35, line: "YOU'RE NOT SUPPOSED TO BE HERE!" },
  dog:   { frames: [18, 19], eye: 6, range: 75, half: 0.42, speed: 55, fill: 0.3, line: "NOT HERE!" },
};

function makeEntity(d) {
  const k = KINDS[d.t] || KINDS.guard;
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

function eyeOf(e) { return { x: e.x + e.dir * 5, y: e.y - e.k.eye }; }
function coneAngle(e) { return e.dir > 0 ? e.tilt : Math.PI - e.tilt; }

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

function watch(dt) {
  for (const e of level.ents) {
    if (state.caught) { e.meter = Math.max(0, e.meter - dt * 2); continue; }
    if (sees(e, player)) {
      e.meter += dt / e.k.fill;
      if (e.meter >= 1) { e.meter = 1; caught(e); return; }
    } else {
      e.meter = Math.max(0, e.meter - dt * 1.5);
    }
  }
}

function caught(e) {
  state.catches++;
  state.caught = { t: 0, by: e };
  state.hitstop = 0.08;
  shake(5);
  e.alert = 1.1;
  for (const o of level.ents) o.meter = 0;
  // the words land right under your feet, where you were standing (or jumping) when you were seen
  const cx = player.x + player.w / 2, feet = player.y + player.h;
  addBubble(e.k.line, cx, feet, e.x < cx ? -1 : 1, true);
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
}

function solidBubbles() { return level.bubbles.filter((b) => !b.dying); }

function updateBubbles(dt) {
  for (const b of level.bubbles) {
    b.t += dt;
    if (b.dying) b.dying += dt;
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
  dissolve(b);
  shake(2);
}

// ---------- juice: shake ----------
const shakeState = { amt: 0 };
function shake(a) { shakeState.amt = Math.max(shakeState.amt, a); }

// ---------- player ----------
const player = { x: 0, y: 0, w: 12, h: 18, vx: 0, vy: 0, onGround: false, coyote: 0, buffer: 0, face: 1 };

function spawnPlayer() {
  player.x = level.start.x - player.w / 2;
  player.y = level.start.y - player.h;
  player.vx = player.vy = 0;
  player.onGround = false;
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
  return e && p.x < e.x + e.w && p.x + p.w > e.x && p.y < e.y + e.h && p.y + p.h > e.y;
}

function updatePlayer(dt) {
  const inp = {
    dir: (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0),
    jump: keys.has("jump"),
    down: keys.has("down"),
  };
  stepBody(player, inp, dt);
  if (touchesSlime(player) || player.y > level.pxH) { spawnPlayer(); return; }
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
const state = { levelIndex: 0, won: false, clearT: 0, catches: 0, caught: null, hitstop: 0, levelT: 0, results: [] };

function levelCleared() {
  if (state.won) return;
  state.won = true;
  state.clearT = 0;
  state.results[state.levelIndex] = { catches: state.catches, par: LEVELS[state.levelIndex].par };
}

function stars(catches, par) { return catches <= par ? 3 : catches <= par + 2 ? 2 : 1; }

function loadLevel(i) {
  state.levelIndex = i;
  state.won = false;
  state.levelT = 0;
  state.catches = 0;
  state.caught = null;
  level = parseLevel(LEVELS[i]);
  level.bubbles = [];
  level.bubbleSeq = 0;
  spawnPlayer();
  updateCamera(0, true);
}

function update(dt) {
  if (pressed.has("jump")) player.buffer = PHYS.buffer;
  if (pressed.has("restart")) loadLevel(state.levelIndex);
  mouse.wx = mouse.x + cam.x;
  mouse.wy = mouse.y + cam.y;
  if (mouse.clicked) {
    const b = bubbleAt(mouse.wx, mouse.wy);
    if (b) popBubble(b);
  }
  shakeState.amt = Math.max(0, shakeState.amt - dt * 20);
  if (state.hitstop > 0) { state.hitstop -= dt; return; }
  animT += dt;
  for (const e of level.ents) updateEntity(e, dt);
  updateBubbles(dt);
  state.levelT += dt;
  if (state.won) {
    state.clearT += dt;
    if ((state.clearT > 0.7 && (pressed.has("confirm") || pressed.has("jump") || mouse.clicked)) || state.clearT > 3.5)
      loadLevel((state.levelIndex + 1) % LEVELS.length);
  } else if (state.caught) {
    state.caught.t += dt;
    if (state.caught.t > 0.8) { state.caught = null; spawnPlayer(); }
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
canvas.addEventListener("mousemove", mousePos);
canvas.addEventListener("mousedown", (ev) => { mousePos(ev); mouse.clicked = true; canvas.focus(); });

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
  spr("tiles", 110, e.x, e.y - TILE);
  spr("tiles", 130, e.x, e.y);
  spr("tiles", 150, e.x, e.y + TILE);
}

function drawPlayer() {
  const moving = Math.abs(player.vx) > 10 && player.onGround;
  const frame = !player.onGround ? 1 : moving ? (Math.floor(animT * 8) % 2) : 0;
  const x = player.x + player.w / 2 - 12, y = player.y + player.h - 24 + 1;
  spr("chars", frame, x, y, player.face < 0);
}

function drawCone(e) {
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
  const walking = e.speed && e.pause <= 0 && e.look <= 0 && e.alert <= 0;
  const f = e.k.frames[walking ? Math.floor(e.walkT * 6) % 2 : 0];
  const bob = walking ? 0 : 0;
  spr("chars", f, e.x - 12, e.y - 24 + 1 + bob, e.dir < 0);
  if (e.meter > 0 && e.alert <= 0) {
    ctx.fillStyle = "rgba(20,16,34,0.8)";
    ctx.fillRect(e.x - 9, e.y - 31, 18, 4);
    ctx.fillStyle = e.meter > 0.66 ? "#ff5a46" : "#ffd25a";
    ctx.fillRect(e.x - 8, e.y - 30, 16 * e.meter, 2);
  }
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

function drawCaughtPlayer() {
  const c = state.caught;
  if (!c) return false;
  if (Math.floor(c.t * 16) % 2 === 0) {
    const x = player.x + player.w / 2 - 12, y = player.y + player.h - 24 + 1;
    spr("chars", 1, x, y, player.face < 0);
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
  const hover = state.caught ? null : bubbleAt(mouse.wx, mouse.wy);
  for (const b of level.bubbles) drawBubble(b, b === hover);
  if (!drawCaughtPlayer()) drawPlayer();

  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  drawHud();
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
  if (def.hint && !state.won) {
    ctx.font = "8px KPixel";
    const w = ctx.measureText(def.hint).width + 12;
    ctx.fillStyle = "rgba(20,16,34,0.6)";
    ctx.fillRect(VW / 2 - w / 2, VH - 17, w, 13);
    hudText(def.hint, VW / 2, VH - 15, "#e8e4f0", "center", "8px KPixel");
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
      hudText("YOU GOT OUT", VW / 2, VH / 2 - 28, "#2b2540", "center", "16px KPixel");
      hudText(`CAUGHT ${r.catches}  PAR ${r.par}`, VW / 2, VH / 2 - 6, "#2b2540", "center");
      hudText("*".repeat(n) + "-".repeat(3 - n), VW / 2, VH / 2 + 8, "#d08a20", "center", "16px KPixel");
    }
  }
}

// ---------- loop ----------
let last = performance.now(), acc = 0;
function frame(now) {
  acc += Math.min(0.1, (now - last) / 1000);
  last = now;
  while (acc >= STEP) {
    update(STEP);
    pressed.clear();
    mouse.clicked = false;
    acc -= STEP;
  }
  render();
  requestAnimationFrame(frame);
}

Promise.all([loadImages(IMAGES), loadFonts()]).then(() => {
  loadLevel(0);
  canvas.focus();
  requestAnimationFrame(frame);
});

// testing hooks: run the real physics on a copy of the player, and ask a watcher what it sees
window.__game = {
  state, player, get level() { return level; }, loadLevel, addBubble, sees, stepBody, atExit, touchesSlime,
  body(x, y) { return { x, y, w: player.w, h: player.h, vx: 0, vy: 0, onGround: false, coyote: 0, buffer: 0, face: 1 }; },
};
})();
