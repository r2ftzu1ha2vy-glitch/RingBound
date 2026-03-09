(() => {
  // ===== Canvas setup =====
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");

  const ui = {
    score: document.getElementById("score"),
    best: document.getElementById("best"),
    lives: document.getElementById("lives"),
    btnStart: document.getElementById("btnStart"),
    btnRestart: document.getElementById("btnRestart"),
    btnMute: document.getElementById("btnMute"),
    tip: document.getElementById("tip"),
  };

  // ===== Audio (generated, no external files) =====
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audio = {
    ctx: null,
    master: null,
    muted: false,
    ready: false
  };

  function ensureAudio() {
    if (audio.ready) return;
    audio.ctx = new AudioCtx();
    audio.master = audio.ctx.createGain();
    audio.master.gain.value = 0.7;
    audio.master.connect(audio.ctx.destination);
    audio.ready = true;
  }

  function setMuted(m) {
    audio.muted = m;
    if (audio.ready) audio.master.gain.value = m ? 0 : 0.7;
    ui.btnMute.textContent = `Mute: ${m ? "On" : "Off"}`;
  }

  function beep({ type="sine", freq=440, dur=0.08, gain=0.08, slide=0, pan=0 }) {
    if (!audio.ready || audio.muted) return;
    const t0 = audio.ctx.currentTime;

    const o = audio.ctx.createOscillator();
    const g = audio.ctx.createGain();
    const p = audio.ctx.createStereoPanner ? audio.ctx.createStereoPanner() : null;

    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide !== 0) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    if (p) {
      p.pan.setValueAtTime(pan, t0);
      o.connect(g);
      g.connect(p);
      p.connect(audio.master);
    } else {
      o.connect(g);
      g.connect(audio.master);
    }

    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  const sfx = {
    start() { beep({ type:"triangle", freq: 520, dur:0.08, gain:0.10, slide: 160 }); beep({ type:"sine", freq: 760, dur:0.10, gain:0.06 }); },
    dash()  { beep({ type:"square", freq: 260, dur:0.06, gain:0.06, slide: 500, pan: (Math.random()*2-1)*0.3 }); },
    hit()   { beep({ type:"sawtooth", freq: 180, dur:0.18, gain:0.12, slide: -90 }); },
    point() { beep({ type:"sine", freq: 880, dur:0.05, gain:0.04 }); },
    over()  { beep({ type:"sawtooth", freq: 240, dur:0.18, gain:0.10, slide: -160 }); beep({ type:"triangle", freq: 120, dur:0.22, gain:0.07, slide: -60 }); }
  };

  // ===== Game state =====
  const W = canvas.width, H = canvas.height;
  const CX = W * 0.5, CY = H * 0.52;

  const storageKey = "orbit_dodge_best";
  let best = Number(localStorage.getItem(storageKey) || 0);
  ui.best.textContent = best;

  const keys = new Set();

  let running = false;
  let gameOver = false;
  let lastTime = 0;

  const state = {
    score: 0,
    lives: 3,
    time: 0,

    // difficulty
    shardRate: 0.95,        // shards/sec (scales up)
    shardSpeed: 220,        // px/sec (scales up)
    shardSize: 10,
    maxShards: 140,

    // player orbit
    radius: 150,
    ang: 0,
    angVel: 0,              // rad/s
    maxAngVel: 2.8,
    accel: 10.5,
    friction: 8.0,

    dashCd: 0,
    dashCdMax: 0.65,
    dashInvuln: 0,          // seconds

    // entities
    shards: [],
    particles: [],
    spawnAcc: 0
  };

  function reset() {
    state.score = 0;
    state.lives = 3;
    state.time = 0;

    state.shardRate = 0.95;
    state.shardSpeed = 220;
    state.shardSize = 10;

    state.radius = 150;
    state.ang = -Math.PI / 2;
    state.angVel = 0;

    state.dashCd = 0;
    state.dashInvuln = 0;

    state.shards.length = 0;
    state.particles.length = 0;
    state.spawnAcc = 0;

    ui.score.textContent = "0";
    ui.lives.textContent = String(state.lives);
    ui.btnRestart.disabled = true;
    ui.btnStart.disabled = true;
    ui.tip.textContent = "Avoid shards. Dash (Space) grants brief invulnerability.";
    gameOver = false;
  }

  function start() {
    ensureAudio();
    // Some browsers require resume after gesture
    if (audio.ctx.state === "suspended") audio.ctx.resume();

    reset();
    sfx.start();
    running = true;
    lastTime = performance.now();
    requestAnimationFrame(loop);
  }

  function endGame() {
    gameOver = true;
    running = false;

    ui.btnRestart.disabled = false;
    ui.btnStart.disabled = true;
    ui.tip.textContent = "Game over. Hit Restart to try again.";
    sfx.over();

    if (state.score > best) {
      best = state.score;
      localStorage.setItem(storageKey, String(best));
      ui.best.textContent = String(best);
    }
  }

  // ===== Helpers =====
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  function playerPos() {
    return {
      x: CX + Math.cos(state.ang) * state.radius,
      y: CY + Math.sin(state.ang) * state.radius
    };
  }

  function spawnShard() {
    if (state.shards.length > state.maxShards) return;

    // spawn from outside edges, aim roughly toward center with some lead
    const side = Math.floor(Math.random() * 4);
    let x, y;
    const margin = 40;

    if (side === 0) { x = rand(-margin, W + margin); y = -margin; }
    if (side === 1) { x = W + margin; y = rand(-margin, H + margin); }
    if (side === 2) { x = rand(-margin, W + margin); y = H + margin; }
    if (side === 3) { x = -margin; y = rand(-margin, H + margin); }

    const p = playerPos();
    const dx = (p.x - x) + rand(-120, 120);
    const dy = (p.y - y) + rand(-120, 120);
    const len = Math.hypot(dx, dy) || 1;

    const spd = state.shardSpeed * rand(0.88, 1.15);
    const vx = (dx / len) * spd;
    const vy = (dy / len) * spd;

    state.shards.push({
      x, y, vx, vy,
      r: state.shardSize * rand(0.85, 1.35),
      rot: rand(0, Math.PI*2),
      rv: rand(-5, 5)
    });
  }

  function burst(x, y, color, n=14, pow=1) {
    for (let i=0;i<n;i++){
      const a = rand(0, Math.PI*2);
      const s = rand(50, 260) * pow;
      state.particles.push({
        x, y,
        vx: Math.cos(a)*s,
        vy: Math.sin(a)*s,
        life: rand(0.25, 0.6),
        t: 0,
        color,
        size: rand(1, 3.5) * pow
      });
    }
  }

  // ===== Update & draw =====
  function update(dt) {
    state.time += dt;

    // difficulty scaling
    const d = state.time;
    state.shardRate = 0.95 + d * 0.035;            // more spawns
    state.shardSpeed = 220 + d * 6.5;             // faster
    state.shardSize  = 10 + Math.min(10, d*0.15); // slightly bigger

    // input -> angular accel
    let input = 0;
    if (keys.has("ArrowLeft") || keys.has("a") || keys.has("A")) input -= 1;
    if (keys.has("ArrowRight") || keys.has("d") || keys.has("D")) input += 1;

    state.angVel += input * state.accel * dt;
    // friction
    if (input === 0) {
      const f = state.friction * dt;
      if (Math.abs(state.angVel) <= f) state.angVel = 0;
      else state.angVel -= Math.sign(state.angVel) * f;
    }

    state.angVel = clamp(state.angVel, -state.maxAngVel, state.maxAngVel);
    state.ang += state.angVel * dt;

    // dash
    state.dashCd = Math.max(0, state.dashCd - dt);
    state.dashInvuln = Math.max(0, state.dashInvuln - dt);

    // spawn
    state.spawnAcc += dt * state.shardRate;
    while (state.spawnAcc >= 1) {
      spawnShard();
      state.spawnAcc -= 1;
    }

    // move shards + cull
    for (let i = state.shards.length - 1; i >= 0; i--) {
      const s = state.shards[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.rot += s.rv * dt;

      const off = 120;
      if (s.x < -off || s.x > W + off || s.y < -off || s.y > H + off) {
        state.shards.splice(i, 1);
        state.score += 1;
        ui.score.textContent = String(state.score);
        if (state.score % 10 === 0) sfx.point();
      }
    }

    // particles
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.06, dt); // strong drag
      p.vy *= Math.pow(0.06, dt);
      if (p.t >= p.life) state.particles.splice(i, 1);
    }

    // collision
    const pl = playerPos();
    const pr = 12; // player radius
    if (state.dashInvuln <= 0) {
      for (let i = state.shards.length - 1; i >= 0; i--) {
        const s = state.shards[i];
        const dist = Math.hypot(s.x - pl.x, s.y - pl.y);
        if (dist < pr + s.r) {
          state.shards.splice(i, 1);
          state.lives -= 1;
          ui.lives.textContent = String(state.lives);
          sfx.hit();
          burst(pl.x, pl.y, "#ff4d6d", 26, 1.1);
          state.dashInvuln = 0.8; // brief i-frames after hit

          if (state.lives <= 0) endGame();
          break;
        }
      }
    }
  }

  function draw() {
    // background
    ctx.clearRect(0, 0, W, H);

    // subtle stars
    ctx.save();
    ctx.globalAlpha = 0.25;
    for (let i = 0; i < 80; i++) {
      const x = (i * 97) % W;
      const y = (i * 233) % H;
      const tw = (Math.sin((i*13.1) + state.time*2) + 1) * 0.5;
      ctx.fillStyle = `rgba(233,240,255,${0.12 + tw*0.18})`;
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.restore();

    // center planet
    ctx.save();
    const pulse = 1 + Math.sin(state.time * 2.2) * 0.02;
    const grad = ctx.createRadialGradient(CX-18, CY-20, 10, CX, CY, 70);
    grad.addColorStop(0, "#7cf0ff");
    grad.addColorStop(1, "rgba(124,240,255,0.08)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(CX, CY, 58 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(124,240,255,0.25)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(CX, CY, state.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // shards
    for (const s of state.shards) {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);

      const g = ctx.createLinearGradient(-s.r, -s.r, s.r, s.r);
      g.addColorStop(0, "rgba(255,255,255,0.92)");
      g.addColorStop(1, "rgba(124,240,255,0.25)");

      ctx.fillStyle = g;
      ctx.strokeStyle = "rgba(0,0,0,0.25)";
      ctx.lineWidth = 1;

      // diamond shard
      ctx.beginPath();
      ctx.moveTo(0, -s.r);
      ctx.lineTo(s.r, 0);
      ctx.lineTo(0, s.r);
      ctx.lineTo(-s.r, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // player
    const pl = playerPos();
    ctx.save();

    // dash aura / invuln glow
    const inv = state.dashInvuln > 0 ? 1 : 0;
    if (inv) {
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = "rgba(114,255,149,0.9)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(pl.x, pl.y, 18 + Math.sin(state.time*24)*2, 0, Math.PI*2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const pg = ctx.createRadialGradient(pl.x-5, pl.y-6, 2, pl.x, pl.y, 18);
    pg.addColorStop(0, "#ffffff");
    pg.addColorStop(1, inv ? "rgba(114,255,149,0.55)" : "rgba(124,240,255,0.55)");
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(pl.x, pl.y, 12, 0, Math.PI*2);
    ctx.fill();

    // small direction indicator
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pl.x, pl.y);
    ctx.lineTo(pl.x + Math.cos(state.ang) * 18, pl.y + Math.sin(state.ang) * 18);
    ctx.stroke();

    ctx.restore();

    // particles
    for (const p of state.particles) {
      const a = 1 - (p.t / p.life);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    // overlays
    if (!running && !gameOver) {
      overlay("Press Start (or Enter).");
    } else if (gameOver) {
      overlay("Game Over — Restart (or Enter).");
    }

    // dash cooldown bar
    ctx.save();
    const barW = 200, barH = 10;
    const x = 18, y = H - 18 - barH;
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(x, y, barW, barH);

    const t = 1 - (state.dashCd / state.dashCdMax);
    ctx.fillStyle = t >= 1 ? "rgba(114,255,149,0.85)" : "rgba(124,240,255,0.65)";
    ctx.fillRect(x, y, barW * clamp(t, 0, 1), barH);

    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.strokeRect(x, y, barW, barH);

    ctx.fillStyle = "rgba(233,240,255,0.7)";
    ctx.font = "12px ui-sans-serif, system-ui";
    ctx.fillText("Dash", x, y - 6);
    ctx.restore();
  }

  function overlay(text) {
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(233,240,255,0.92)";
    ctx.font = "700 28px ui-sans-serif, system-ui";
    ctx.textAlign = "center";
    ctx.fillText(text, W/2, H/2);
    ctx.font = "14px ui-sans-serif, system-ui";
    ctx.fillStyle = "rgba(233,240,255,0.75)";
    ctx.fillText("Move: A/D or ←/→   Dash: Space", W/2, H/2 + 28);
    ctx.restore();
  }

  function loop(t) {
    if (!running) return;
    const dt = Math.min(0.033, (t - lastTime) / 1000);
    lastTime = t;

    update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  // ===== Input =====
  window.addEventListener("keydown", (e) => {
    if (["ArrowLeft","ArrowRight"," ","Spacebar","a","A","d","D","Enter"].includes(e.key)) e.preventDefault();
    keys.add(e.key);

    if (e.key === "Enter") {
      if (!running && !gameOver) start();
      else if (!running && gameOver) start();
    }

    if ((e.key === " " || e.key === "Spacebar") && running && !gameOver) {
      if (state.dashCd <= 0) {
        state.dashCd = state.dashCdMax;
        state.dashInvuln = 0.22;

        // dash impulse: add angular velocity in current move direction (or random nudge)
        let dir = 0;
        if (keys.has("ArrowLeft") || keys.has("a") || keys.has("A")) dir -= 1;
        if (keys.has("ArrowRight") || keys.has("d") || keys.has("D")) dir += 1;
        if (dir === 0) dir = Math.random() < 0.5 ? -1 : 1;

        state.angVel = clamp(state.angVel + dir * 2.2, -state.maxAngVel * 1.2, state.maxAngVel * 1.2);
        sfx.dash();
        const p = playerPos();
        burst(p.x, p.y, "#72ff95", 16, 0.9);
      }
    }
  });

  window.addEventListener("keyup", (e) => keys.delete(e.key));

  // ===== UI buttons =====
  ui.btnStart.addEventListener("click", () => start());
  ui.btnRestart.addEventListener("click", () => start());
  ui.btnMute.addEventListener("click", () => {
    ensureAudio();
    if (audio.ctx.state === "suspended") audio.ctx.resume();
    setMuted(!audio.muted);
  });

  // initial screen
  draw();
  ui.btnStart.disabled = false;
  ui.btnRestart.disabled = true;
  setMuted(false);
})();