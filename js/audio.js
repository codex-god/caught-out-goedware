// Sound is on by default. Browsers only allow audio after a click or key press,
// so the AudioContext is created on the first one and everything starts then.
const Sound = (() => {
  const FILES = {
    jump: "jump.ogg", land: "land.ogg", step0: "step0.ogg", step1: "step1.ogg", step2: "step2.ogg",
    step3: "step3.ogg", step4: "step4.ogg", caught: "caught.ogg", thud: "thud.ogg", respawn: "respawn.ogg",
    camera: "camera.ogg", laser: "laser.ogg", alert: "alert.ogg", huh: "huh.ogg", blip: "blip.ogg",
    stack: "stack.ogg", pop: "pop.ogg", dissolve: "dissolve.ogg", bell: "bell.ogg", splash: "splash.ogg",
    click: "click.ogg", tick: "tick.ogg", pluck: "pluck.ogg", clear: "clear.ogg", ending: "ending.ogg",
  };
  const raw = {}, buf = {};
  let ctx = null, master = null, sfx = null, music = null;
  let muted = false, started = false;

  function preload() {
    return Promise.all(Object.entries(FILES).map(([k, f]) =>
      fetch("assets/audio/" + f).then((r) => r.arrayBuffer()).then((a) => { raw[k] = a; }).catch(() => {})));
  }

  function unlock() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
    sfx = ctx.createGain();
    sfx.gain.value = 0.9;
    sfx.connect(master);
    music = ctx.createGain();
    music.gain.value = 0.32;
    music.connect(master);
    Promise.all(Object.entries(raw).map(([k, a]) =>
      ctx.decodeAudioData(a).then((b) => { buf[k] = b; }).catch(() => {}))).then(startMusic);
  }

  function play(name, vol = 1, rate = 1, when = 0, dest = null) {
    if (!ctx || !buf[name]) return;
    const s = ctx.createBufferSource();
    s.buffer = buf[name];
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = vol;
    s.connect(g);
    g.connect(dest || sfx);
    s.start(when || 0);
  }

  // ---- sneaking music: a pizzicato bass line played on one Kenney pluck, pitched per note ----
  const STEP = 0.15;                     // one 16th note
  const BASS = [
    [0, null, null, 0, 3, null, 5, null, 6, null, 5, null, 3, null, null, null],
    [0, null, null, 0, 3, null, 5, null, 7, null, 6, null, 5, 3, null, null],
    [-2, null, null, -2, 1, null, 3, null, 5, null, 3, null, 1, null, null, null],
    [0, null, 0, null, 3, null, 5, 6, 7, null, null, 7, 6, null, 5, null],
  ];
  const TUNE = [null, null, 12, null, null, null, 15, null, null, null, 17, 15, null, null, 12, null];
  let step = 0, nextT = 0, timer = null, tension = 0, duckUntil = 0;

  function semis(n) { return Math.pow(2, n / 12); }

  function schedule() {
    while (nextT < ctx.currentTime + 0.12) {
      const bar = Math.floor(step / 16) % BASS.length, i = step % 16;
      const n = BASS[bar][i];
      if (n !== null) play("pluck", 0.9, 0.5 * semis(n), nextT, music);
      if (bar % 2 === 1 && TUNE[i] !== null) play("pluck", 0.35, 0.5 * semis(TUNE[i]), nextT, music);
      // hats: off-beats normally, every 16th when someone is about to spot you
      if (tension > 0 ? true : i % 4 === 2) play("tick", tension > 0 ? 0.35 : 0.18, tension > 0 ? 1.3 : 1, nextT, music);
      // tension layer, louder the closer you are to being caught: a heartbeat kick and a high tremolo
      // on the bar's root and fifth, rising a semitone once the meter turns red
      if (tension > 0) {
        const root = BASS[bar][0] + (tension > 0.66 ? 1 : 0);
        if (i % 8 === 0) play("thud", 0.35 + 0.35 * tension, 0.55, nextT, music);
        if (i % 8 === 2) play("thud", 0.2 + 0.25 * tension, 0.6, nextT, music);
        play("pluck", 0.1 + 0.2 * tension, 0.5 * semis(root + 24 + (i % 2 ? 7 : 0)), nextT, music);
      }
      nextT += STEP;
      step++;
    }
  }

  function startMusic() {
    if (started) return;
    started = true;
    nextT = ctx.currentTime + 0.1;
    timer = setInterval(schedule, 25);
  }

  function setTension(t) { tension = Math.max(0, Math.min(1, t)); }

  function duck(seconds) {
    if (!ctx) return;
    const now = ctx.currentTime;
    music.gain.cancelScheduledValues(now);
    music.gain.setTargetAtTime(0.06, now, 0.03);
    music.gain.setTargetAtTime(0.32, now + seconds, 0.25);
    duckUntil = now + seconds;
  }

  function toggleMute() {
    muted = !muted;
    if (master) master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.02);
    return muted;
  }

  return {
    preload, unlock, play, duck, toggleMute, setTension,
    get muted() { return muted; },
    get running() { return !!ctx && ctx.state === "running"; },
    get loaded() { return Object.keys(buf).length; },
  };
})();
