(() => {
  // Character sets
  const CHARSETS = {
    lower: "abcdefghijklmnopqrstuvwxyz",
    upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    numbers: "0123456789",
    symbols: "!@#$%^&*()-_=+[]{}|;:,.<>?"
  };
  const AMBIGUOUS = new Set(["i", "l", "1", "L", "o", "0", "O"]);

  // DOM Elements
  const htmlEl = document.documentElement;
  const themeBtns = document.querySelectorAll("[data-set-theme]");
  const scribbleCard = document.getElementById("scribbleCard");
  const canvas = document.getElementById("scribbleCanvas");
  const ctx = canvas.getContext("2d");
  const scribblePrompt = document.getElementById("scribblePrompt");
  const entropyFill = document.getElementById("entropyFill");
  const entropyPct = document.getElementById("entropyPct");
  const hudStatus = document.getElementById("hudStatus");

  const teleCoords = document.getElementById("teleCoords");
  const teleVel = document.getElementById("teleVel");
  const telePool = document.getElementById("telePool");
  const teleSamples = document.getElementById("teleSamples");

  const outputCard = document.getElementById("outputCard");
  const passwordBox = document.getElementById("passwordBox");
  const passwordDisplay = document.getElementById("passwordDisplay");
  const regenBtn = document.getElementById("regenBtn");
  const copyBtn = document.getElementById("copyBtn");
  const copyBtnText = document.getElementById("copyBtnText");
  const strengthDot = document.getElementById("strengthDot");
  const strengthText = document.getElementById("strengthText");
  const bitsText = document.getElementById("bitsText");

  const lengthSlider = document.getElementById("lengthSlider");
  const lengthVal = document.getElementById("lengthVal");
  const presetBtns = document.querySelectorAll(".preset-btn");

  const optLower = document.getElementById("optLower");
  const optUpper = document.getElementById("optUpper");
  const optNumbers = document.getElementById("optNumbers");
  const optSymbols = document.getElementById("optSymbols");
  const optNoAmbiguous = document.getElementById("optNoAmbiguous");

  // Theme state ('reactor' | 'acid' | 'classic')
  let currentTheme = localStorage.getItem("drawpass_theme") || "reactor";
  function applyTheme(theme) {
    currentTheme = theme;
    htmlEl.setAttribute("data-theme", theme);
    themeBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setTheme === theme);
    });
    try {
      localStorage.setItem("drawpass_theme", theme);
    } catch {}
  }
  applyTheme(currentTheme);

  themeBtns.forEach((btn) => {
    btn.addEventListener("click", () => applyTheme(btn.dataset.setTheme));
  });

  // High-speed 512-bit Entropy Pool (16 x 32-bit words)
  const entropyPool = new Uint32Array(16);
  crypto.getRandomValues(entropyPool);
  let poolCursor = 0;
  let sampleCount = 0;

  // Scribble & Particle FX state
  const trailPoints = []; // { x, y, t, speed, hue }
  const sparks = []; // { x, y, vx, vy, life, maxLife, color, size }
  const pulses = []; // { x, y, r, maxR, alpha, color }
  const FADE_MS = 1500;
  let accumulatedDistance = 0;
  const TARGET_DISTANCE = 950;
  let hasScribbledThisSession = false;
  let lastPoint = null;
  let currentPassword = "";
  let hueClock = 185;

  // Mix a 32-bit integer into the entropy pool using avalanche mixing
  function mixEntropyWord(word) {
    const idx = poolCursor & 15;
    let v = (entropyPool[idx] ^ (word >>> 0)) >>> 0;
    v = Math.imul(v ^ (v >>> 16), 0x85ebca6b) >>> 0;
    v = Math.imul(v ^ (v >>> 13), 0xc2b2ae35) >>> 0;
    v = (v ^ (v >>> 16)) >>> 0;
    entropyPool[idx] = (v ^ entropyPool[(idx + 7) & 15]) >>> 0;
    poolCursor = (poolCursor + 1) & 15;
  }

  function updatePoolHexPreview() {
    const w0 = entropyPool[poolCursor & 15].toString(16).toUpperCase().padStart(8, "0");
    const w1 = entropyPool[(poolCursor + 5) & 15].toString(16).toUpperCase().padStart(8, "0");
    telePool.textContent = `0x${w0.slice(0, 4)}..${w1.slice(-3)}`;
  }

  // Fold mouse telemetry into pool
  function recordMovementEntropy(x, y, dx, dy) {
    const now = performance.now();
    const fracMicros = Math.floor((now % 1) * 1e6);
    const timeBits = ((now | 0) ^ (fracMicros << 7)) >>> 0;
    const coordBits = ((Math.round(x * 16) & 0xffff) << 16) | (Math.round(y * 16) & 0xffff);
    const deltaBits = ((Math.round(dx * 32) & 0xffff) << 16) | (Math.round(dy * 32) & 0xffff);

    mixEntropyWord(coordBits ^ timeBits);
    mixEntropyWord(deltaBits ^ (fracMicros * 2654435761));
    sampleCount++;
  }

  // Generate unbiased random integer in [0, max) combining CSPRNG + user motion entropy pool
  function getSecureRandomInt(max) {
    if (max <= 1) return 0;
    const osRand = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / max) * max;
    let combined;
    do {
      crypto.getRandomValues(osRand);
      mixEntropyWord(osRand[0]);
      const poolWord = entropyPool[poolCursor & 15];
      combined = (osRand[0] ^ poolWord) >>> 0;
    } while (combined >= limit);
    return combined % max;
  }

  function getActiveCharGroups() {
    const avoidAmb = optNoAmbiguous.checked;
    const filterChars = (str) =>
      avoidAmb ? [...str].filter((c) => !AMBIGUOUS.has(c)).join("") : str;

    const groups = [];
    if (optLower.checked) groups.push(filterChars(CHARSETS.lower));
    if (optUpper.checked) groups.push(filterChars(CHARSETS.upper));
    if (optNumbers.checked) groups.push(filterChars(CHARSETS.numbers));
    if (optSymbols.checked) groups.push(filterChars(CHARSETS.symbols));

    return groups.filter((g) => g.length > 0);
  }

  function generatePassword() {
    const length = parseInt(lengthSlider.value, 10);
    const groups = getActiveCharGroups();

    if (groups.length === 0) {
      optLower.checked = true;
      return generatePassword();
    }

    const fullPool = groups.join("");
    const result = [];

    for (let i = 0; i < groups.length && i < length; i++) {
      const g = groups[i];
      result.push(g[getSecureRandomInt(g.length)]);
    }

    for (let i = result.length; i < length; i++) {
      result.push(fullPool[getSecureRandomInt(fullPool.length)]);
    }

    for (let i = result.length - 1; i > 0; i--) {
      const j = getSecureRandomInt(i + 1);
      const tmp = result[i];
      result[i] = result[j];
      result[j] = tmp;
    }

    currentPassword = result.join("");
    renderPassword(currentPassword, fullPool.length);
  }

  function renderPassword(pwd, poolSize) {
    const frag = document.createDocumentFragment();
    for (const ch of pwd) {
      const span = document.createElement("span");
      span.textContent = ch;
      if (ch >= "0" && ch <= "9") {
        span.className = "ch-num";
      } else if (!/[a-zA-Z]/.test(ch)) {
        span.className = "ch-sym";
      }
      frag.appendChild(span);
    }
    passwordDisplay.replaceChildren(frag);

    const bits = Math.round(pwd.length * Math.log2(Math.max(poolSize, 2)));
    bitsText.textContent = `~${bits} bits`;

    if (bits < 60) {
      strengthText.textContent = "Moderate";
      strengthDot.style.background = "var(--warning)";
    } else if (bits < 95) {
      strengthText.textContent = "Strong";
      strengthDot.style.background = "var(--success)";
    } else {
      strengthText.textContent = "Overkill";
      strengthDot.style.background = "var(--accent)";
    }
  }

  // Copy password to clipboard without triggering file:// permission prompts
  let copyTimeout = null;
  function copyPassword() {
    if (!currentPassword) return;

    let copied = false;
    try {
      const ta = document.createElement("textarea");
      ta.value = currentPassword;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand("copy");
      ta.remove();
    } catch {
      copied = false;
    }

    if (!copied && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(currentPassword).catch(() => {});
    }

    copyBtn.classList.add("copied");
    copyBtnText.textContent = "COPIED!";
    outputCard.classList.add("copied-flash");
    hudStatus.textContent = "LOCKED & COPIED";
    hudStatus.classList.remove("active-mix");
    hudStatus.classList.add("locked");

    clearTimeout(copyTimeout);
    copyTimeout = setTimeout(() => {
      copyBtn.classList.remove("copied");
      copyBtnText.textContent = "COPY";
      outputCard.classList.remove("copied-flash");
    }, 1600);
  }

  // Canvas Setup & High-DPI Scaling
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  // Spawn sparks in crazy themes
  function spawnSparks(x, y, dx, dy, speed, hue) {
    if (currentTheme === "classic") return;
    const count = Math.min(5, 1 + Math.floor(speed / 12));
    for (let i = 0; i < count; i++) {
      const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 2.4;
      const spd = 1 + Math.random() * Math.min(7, speed * 0.25);
      const color =
        currentTheme === "acid"
          ? Math.random() > 0.35
            ? "#b6ff00"
            : "#ff00e5"
          : `hsl(${(hue + Math.random() * 50) % 360}, 100%, 65%)`;
      sparks.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        life: 1,
        decay: 0.025 + Math.random() * 0.03,
        color,
        size: 1.4 + Math.random() * 2.2
      });
    }

    // Occasional shockwave ring on fast whip movements
    if (speed > 28 && pulses.length < 6 && Math.random() < 0.3) {
      pulses.push({
        x,
        y,
        r: 4,
        maxR: 35 + Math.min(55, speed * 1.1),
        alpha: 0.65,
        color: currentTheme === "acid" ? "182, 255, 0" : "0, 240, 255"
      });
    }
  }

  // Handle pointer movement inside the scribble zone
  function handlePointerMove(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const now = performance.now();

    if (lastPoint) {
      const dx = x - lastPoint.x;
      const dy = y - lastPoint.y;
      const dist = Math.hypot(dx, dy);
      const dt = Math.max(1, now - lastPoint.t);
      const velocity = dist / dt;

      if (dist > 1.5) {
        recordMovementEntropy(x, y, dx, dy);
        hueClock = (hueClock + dist * 0.35) % 360;
        trailPoints.push({ x, y, t: now, speed: dist, hue: hueClock });
        spawnSparks(x, y, dx, dy, dist, hueClock);

        // Update live telemetry strip
        teleCoords.textContent = `${String(Math.round(x)).padStart(3, "0")} : ${String(Math.round(y)).padStart(3, "0")}`;
        teleVel.textContent = `${velocity.toFixed(1)} px/ms`;
        teleSamples.textContent = String(sampleCount);
        updatePoolHexPreview();

        accumulatedDistance = Math.min(TARGET_DISTANCE, accumulatedDistance + dist);
        const pct = Math.min(100, Math.round((accumulatedDistance / TARGET_DISTANCE) * 100));
        entropyFill.style.width = `${pct}%`;
        entropyPct.textContent = `${pct}%`;

        hasScribbledThisSession = true;
        scribblePrompt.classList.add("faded");
        scribbleCard.classList.add("active");
        hudStatus.textContent = "HARVESTING CHAOS…";
        hudStatus.classList.add("active-mix");
        hudStatus.classList.remove("locked");

        generatePassword();
        lastPoint = { x, y, t: now };
      }
    } else {
      lastPoint = { x, y, t: now };
      trailPoints.push({ x, y, t: now, speed: 0, hue: hueClock });
    }
  }

  scribbleCard.addEventListener("pointerenter", (e) => {
    lastPoint = null;
    if (accumulatedDistance >= TARGET_DISTANCE) {
      accumulatedDistance = 0;
    }
    handlePointerMove(e.clientX, e.clientY);
  });

  scribbleCard.addEventListener("pointermove", (e) => {
    handlePointerMove(e.clientX, e.clientY);
  });

  scribbleCard.addEventListener("pointerleave", (e) => {
    lastPoint = null;
    scribbleCard.classList.remove("active");
    hudStatus.classList.remove("active-mix");
    teleVel.textContent = "0.0 px/ms";

    if (hasScribbledThisSession) {
      const rect = scribbleCard.getBoundingClientRect();
      const exitedDownward = e.clientY >= rect.bottom - 14;
      hudStatus.textContent = exitedDownward ? "PASSWORD LOCKED" : "PAUSED";
      if (exitedDownward) {
        hudStatus.classList.add("locked");
        if (accumulatedDistance >= TARGET_DISTANCE) {
          accumulatedDistance = TARGET_DISTANCE;
        }
      }
    }
  });

  // Render fading trail + particle sparks + shockwaves
  function renderLoop(now) {
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);

    // Prune points older than FADE_MS
    while (trailPoints.length > 0 && now - trailPoints[0].t > FADE_MS) {
      trailPoints.shift();
    }

    // 1. Render expanding shockwave rings (crazy themes)
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.r += (p.maxR - p.r) * 0.14;
      p.alpha *= 0.91;
      if (p.alpha < 0.03) {
        pulses.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${p.color}, ${p.alpha})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // 2. Render main fading scribble trail
    if (trailPoints.length > 1) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (let i = 1; i < trailPoints.length; i++) {
        const p0 = trailPoints[i - 1];
        const p1 = trailPoints[i];
        if (p1.t - p0.t > 140) continue;

        const age = now - p1.t;
        const life = Math.max(0, 1 - age / FADE_MS);
        const alpha = Math.pow(life, 1.45);

        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);

        if (currentTheme === "classic") {
          ctx.strokeStyle = `rgba(56, 189, 248, ${alpha * 0.9})`;
          ctx.lineWidth = 2.5 + life * 4;
          ctx.shadowColor = "rgba(56, 189, 248, 0.7)";
          ctx.shadowBlur = life * 14;
          ctx.stroke();
        } else if (currentTheme === "acid") {
          const isHot = p1.speed > 18;
          ctx.strokeStyle = isHot
            ? `rgba(255, 0, 229, ${alpha * 0.95})`
            : `rgba(182, 255, 0, ${alpha * 0.95})`;
          ctx.lineWidth = 3 + life * Math.min(9, 3.5 + p1.speed * 0.14);
          ctx.shadowColor = isHot ? "rgba(255, 0, 229, 0.85)" : "rgba(182, 255, 0, 0.85)";
          ctx.shadowBlur = life * 18;
          ctx.stroke();
        } else {
          // Reactor theme: chromatic velocity-reactive plasma ribbon
          const hue = p1.hue;
          ctx.strokeStyle = `hsla(${hue}, 100%, 62%, ${alpha * 0.95})`;
          ctx.lineWidth = 3 + life * Math.min(10, 4 + p1.speed * 0.15);
          ctx.shadowColor = `hsla(${hue}, 100%, 55%, 0.85)`;
          ctx.shadowBlur = life * 20;
          ctx.stroke();

          // Hot white inner core on fresh segments
          if (life > 0.55) {
            ctx.strokeStyle = `rgba(255, 255, 255, ${(life - 0.55) * 1.6})`;
            ctx.lineWidth = 1.6;
            ctx.shadowBlur = 0;
            ctx.stroke();
          }
        }
      }
      ctx.shadowBlur = 0;

      // Reticle at live cursor head in crazy themes
      if (currentTheme !== "classic" && lastPoint) {
        const head = trailPoints[trailPoints.length - 1];
        if (now - head.t < 120) {
          ctx.beginPath();
          ctx.arc(head.x, head.y, 10, 0, Math.PI * 2);
          ctx.strokeStyle = currentTheme === "acid" ? "rgba(182,255,0,0.65)" : "rgba(0,240,255,0.65)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
    } else if (trailPoints.length === 0 && hasScribbledThisSession) {
      scribblePrompt.classList.remove("faded");
    }

    // 3. Render flying particle sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx;
      s.y += s.vy;
      s.vx *= 0.96;
      s.vy *= 0.96;
      s.life -= s.decay;
      if (s.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = s.life;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * s.life, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    requestAnimationFrame(renderLoop);
  }
  requestAnimationFrame(renderLoop);

  // Settings Interaction
  function syncPresets(len) {
    presetBtns.forEach((btn) => {
      btn.classList.toggle("active", parseInt(btn.dataset.len, 10) === len);
    });
  }

  lengthSlider.addEventListener("input", () => {
    const len = parseInt(lengthSlider.value, 10);
    lengthVal.textContent = len;
    syncPresets(len);
    generatePassword();
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const len = parseInt(btn.dataset.len, 10);
      lengthSlider.value = len;
      lengthVal.textContent = len;
      syncPresets(len);
      generatePassword();
    });
  });

  [optLower, optUpper, optNumbers, optSymbols, optNoAmbiguous].forEach((input) => {
    input.addEventListener("change", (e) => {
      if (
        !optLower.checked &&
        !optUpper.checked &&
        !optNumbers.checked &&
        !optSymbols.checked
      ) {
        e.target.checked = true;
        return;
      }
      generatePassword();
    });
  });

  // Remix button (stops event propagation so it doesn't trigger copy on passwordBox)
  regenBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    generatePassword();
    updatePoolHexPreview();
  });

  // Copy events (click anywhere on password box or press Space anywhere on page)
  passwordBox.addEventListener("click", () => copyPassword());
  window.addEventListener("keydown", (e) => {
    if (e.key === " " && document.activeElement !== lengthSlider) {
      e.preventDefault();
      copyPassword();
    }
  });

  // Initial generation
  updatePoolHexPreview();
  generatePassword();
})();
