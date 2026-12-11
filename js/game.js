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
};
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
  return { def, w, h, tiles, start, exit, pxW: w * TILE, pxH: h * TILE };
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
  p.y += dy;
  p.onGround = false;
  const hit = overlapsSolid(p.x, p.y, p.w, p.h);
  if (hit) {
    if (dy > 0) { p.y = hit.ty * TILE - p.h; p.onGround = true; }
    else if (dy < 0) p.y = (hit.ty + 1) * TILE;
    p.vy = 0;
  }
}

function touchesSlime(p) {
  const x0 = Math.floor(p.x / TILE), x1 = Math.floor((p.x + p.w) / TILE);
  const ty = Math.floor((p.y + p.h - 4) / TILE);
  for (let tx = x0; tx <= x1; tx++) if (tileAt(tx, ty) === "~") return true;
  return false;
}

function updatePlayer(dt) {
  const dir = (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0);
  const accel = player.onGround ? PHYS.accelGround : PHYS.accelAir;
  if (dir) {
    player.vx += dir * accel * dt;
    player.vx = Math.max(-PHYS.runSpeed, Math.min(PHYS.runSpeed, player.vx));
    player.face = dir;
  } else if (player.onGround) {
    const f = PHYS.friction * dt;
    player.vx = Math.abs(player.vx) <= f ? 0 : player.vx - Math.sign(player.vx) * f;
  } else {
    player.vx *= 0.995;
  }

  player.coyote = player.onGround ? PHYS.coyote : player.coyote - dt;
  player.buffer -= dt;
  if (player.buffer > 0 && player.coyote > 0) {
    player.vy = -PHYS.jumpV;
    player.buffer = 0;
    player.coyote = 0;
    player.onGround = false;
  }
  if (!keys.has("jump") && player.vy < 0) player.vy *= Math.pow(PHYS.jumpCut, dt * 30);

  player.vy = Math.min(PHYS.maxFall, player.vy + PHYS.gravity * dt);
  moveX(player, player.vx * dt);
  moveY(player, player.vy * dt);

  if (touchesSlime(player) || player.y > level.pxH) spawnPlayer();
  const e = level.exit;
  if (e && player.x < e.x + e.w && player.x + player.w > e.x && player.y < e.y + e.h && player.y + player.h > e.y) {
    state.won = true;
  }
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
const state = { levelIndex: 0, won: false };

function loadLevel(i) {
  state.levelIndex = i;
  state.won = false;
  level = parseLevel(LEVELS[i]);
  spawnPlayer();
  updateCamera(0, true);
}

function update(dt) {
  if (pressed.has("jump")) player.buffer = PHYS.buffer;
  if (pressed.has("restart")) loadLevel(state.levelIndex);
  animT += dt;
  if (!state.won) updatePlayer(dt);
  updateCamera(dt, false);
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

function render() {
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  drawBackground();
  ctx.setTransform(SCALE, 0, 0, SCALE, -Math.round(cam.x * SCALE), -Math.round(cam.y * SCALE));
  drawTiles();
  drawExit();
  drawPlayer();

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#fff";
  ctx.font = "20px monospace";
  ctx.fillText(state.won ? "EXIT REACHED" : LEVELS[state.levelIndex].name, 16, 30);
}

// ---------- loop ----------
let last = performance.now(), acc = 0;
function frame(now) {
  acc += Math.min(0.1, (now - last) / 1000);
  last = now;
  while (acc >= STEP) {
    update(STEP);
    pressed.clear();
    acc -= STEP;
  }
  render();
  requestAnimationFrame(frame);
}

loadImages(IMAGES).then(() => {
  loadLevel(0);
  canvas.focus();
  requestAnimationFrame(frame);
});

window.__game = { state, player, get level() { return level; }, loadLevel };
})();
