const KEY = "samaya-sky";
const HOLD_MS = 1500;
const PHASES = ["full", "half", "thin", "hidden"];

const CLIPS = [
  { id: "rain", label: "Rain", file: "rain.m4a" },
  { id: "cloud", label: "Cloud", file: "cloud.m4a" },
  { id: "sun", label: "Sun", file: "sun.m4a" },
  { id: "moon", label: "Moon", file: "moon.m4a" },
  { id: "full", label: "Full moon", file: "moon-full.m4a" },
  { id: "half", label: "Half moon", file: "moon-half.m4a" },
  { id: "thin", label: "Thin crescent", file: "moon-thin.m4a" },
  { id: "hidden", label: "Cloud-covered moon", file: "moon-hidden.m4a" },
];

const SKY_IDS = new Set(["sun", "cloud", "rain", "moon"]);
const MOON_IDS = new Set(PHASES);

const state = {
  clock: null,
  scene: "open",
  phase: "full",
  settled: false,
  parentOpen: false,
  seasons: null,
  clips: null,
};

const windowEl = document.querySelector(".window");
const clipCache = new Map();
let playToken = 0;
let currentAudio = null;
let plopTimers = [];
let plopNodes = [];
let settleTimer = 0;
let holding = false;
let holdTimer = 0;
let holdFrame = 0;
let holdStart = 0;
let parentFocused = false;
let pointerChose = false;

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

function laParts(date) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const bag = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  return bag;
}

function isoWeekNumber(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return String(Math.ceil(((date - yearStart) / 86400000 + 1) / 7));
}

function shiftIso(iso, days) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function prettyDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function readClock() {
  const params = new URLSearchParams(location.search);
  const parts = laParts(new Date());
  let iso = `${parts.year}-${parts.month}-${parts.day}`;
  let hour = Number(parts.hour);
  if (hour === 24) hour = 0;
  const on = params.get("on");
  if (on && /^\d{4}-\d{2}-\d{2}$/.test(on)) {
    const [year, month, day] = on.split("-").map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isNaN(check.getTime()) && check.getUTCMonth() === month - 1) iso = on;
  }
  const hourParam = params.get("hour");
  if (hourParam !== null && /^\d{1,2}$/.test(hourParam)) {
    const next = Number(hourParam);
    if (next >= 0 && next <= 23) hour = next;
  }
  return { iso, hour, evening: hour >= 18, week: isoWeekNumber(iso) };
}

function sanitizeDay(day) {
  if (!day || typeof day !== "object") return null;
  const next = {};
  if (SKY_IDS.has(day.sky)) next.sky = day.sky;
  if (MOON_IDS.has(day.moon)) next.moon = day.moon;
  return next.sky || next.moon ? next : null;
}

function loadStore() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { days: {} };
    const data = JSON.parse(raw);
    const source = data && data.days && typeof data.days === "object" ? data.days : {};
    const days = {};
    for (const [iso, day] of Object.entries(source)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
      const clean = sanitizeDay(day);
      if (clean) days[iso] = clean;
    }
    return { days };
  } catch {
    return { days: {} };
  }
}

function saveStore(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

function paint() {
  windowEl.dataset.sky = state.scene;
  windowEl.dataset.phase = state.phase;
  windowEl.classList.toggle("settled", state.settled);
  document.documentElement.dataset.time = state.scene === "moon" ? "night" : "day";
  const theme = document.querySelector('meta[name="theme-color"]');
  if (theme) theme.setAttribute("content", state.scene === "moon" ? "#0e2233" : "#8fd4ee");
  for (const button of windowEl.querySelectorAll(".token")) {
    button.setAttribute("aria-pressed", button.dataset.choice === state.scene ? "true" : "false");
  }
}

function stopAudio() {
  if (!currentAudio) return;
  currentAudio.pause();
  currentAudio.removeAttribute("src");
  currentAudio.load();
  currentAudio = null;
}

function stopPlops() {
  for (const timer of plopTimers) clearTimeout(timer);
  plopTimers = [];
  for (const node of plopNodes) {
    try { node.stop(); } catch { /* already stopped */ }
  }
  plopNodes = [];
}

function plopOnce() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  if (!plopOnce.ctx) plopOnce.ctx = new Ctx();
  const ctx = plopOnce.ctx;
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(480 + Math.random() * 80, now);
  osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.06, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.28);
  plopNodes.push(osc);
}

function rainPlops() {
  stopPlops();
  [0, 160, 380, 640].forEach((delay) => {
    plopTimers.push(setTimeout(plopOnce, delay));
  });
}

async function clipExists(file) {
  if (clipCache.has(file)) return clipCache.get(file);
  let ok = false;
  try {
    let res = await fetch(`audio/${file}`, { method: "HEAD", cache: "no-store" });
    if (res.status === 405 || res.status === 501) res = await fetch(`audio/${file}`, { cache: "no-store" });
    ok = res.ok;
  } catch {
    ok = false;
  }
  clipCache.set(file, ok);
  return ok;
}

async function playClip(file) {
  const token = ++playToken;
  stopAudio();
  const exists = await clipExists(file);
  if (token !== playToken) return;
  if (!exists) return;
  const audio = new Audio(`audio/${file}`);
  audio.preload = "auto";
  audio.setAttribute("playsinline", "");
  currentAudio = audio;
  try {
    await audio.play();
  } catch {
    /* a missing gesture or a missing clip stays quiet */
  }
}

function remember(patch) {
  const saved = loadStore();
  const day = { ...(saved.days[state.clock.iso] || {}), ...patch };
  saved.days[state.clock.iso] = day;
  saveStore(saved);
}

function cueSettle() {
  clearTimeout(settleTimer);
  state.settled = false;
  paint();
  settleTimer = setTimeout(() => {
    state.settled = true;
    paint();
  }, 700);
}

function chooseSky(choice) {
  if (state.parentOpen) return;
  stopPlops();
  if (choice === "moon") {
    state.scene = "moon";
    state.phase = "full";
    remember({ sky: "moon", moon: "full" });
    playClip("moon.m4a");
  } else {
    state.scene = choice;
    remember({ sky: choice });
    if (choice === "rain") rainPlops();
    playClip(`${choice}.m4a`);
  }
  cueSettle();
}

function cycleMoon() {
  if (state.parentOpen || state.scene !== "moon") return;
  const index = PHASES.indexOf(state.phase);
  const next = PHASES[(index + 1) % PHASES.length];
  state.phase = next;
  state.scene = "moon";
  remember({ sky: "moon", moon: next });
  stopPlops();
  playClip(`moon-${next}.m4a`);
  cueSettle();
}

function bindSky() {
  for (const button of windowEl.querySelectorAll(".token")) {
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      pointerChose = true;
      chooseSky(button.dataset.choice);
    });
    button.addEventListener("click", () => {
      if (pointerChose) {
        pointerChose = false;
        return;
      }
      chooseSky(button.dataset.choice);
    });
  }
  const moon = windowEl.querySelector(".sky-moon");
  moon.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    pointerChose = true;
    cycleMoon();
  });
  moon.addEventListener("click", () => {
    if (pointerChose) {
      pointerChose = false;
      return;
    }
    cycleMoon();
  });
}

function buildWeatherBits() {
  const stars = windowEl.querySelector(".stars");
  const spots = [
    [8, 8], [18, 16], [30, 7], [78, 10], [88, 18], [70, 6],
    [12, 28], [92, 30], [6, 18], [84, 8], [64, 22], [24, 12],
    [40, 6], [94, 14], [16, 34], [74, 28],
  ];
  spots.forEach(([x, y], index) => {
    const star = document.createElement("span");
    star.className = "star";
    star.style.left = `${x}%`;
    star.style.top = `${y}%`;
    star.style.animationDelay = `${index * 0.27}s`;
    stars.append(star);
  });
  const rain = windowEl.querySelector(".rain");
  for (let i = 0; i < 18; i += 1) {
    const drop = document.createElement("span");
    drop.className = "drop";
    drop.style.left = `${(i * 5.4 + 3) % 96}%`;
    drop.style.setProperty("--rest", `${8 + (i * 13) % 70}%`);
    drop.style.setProperty("--delay", `${(i * 0.17) % 1.5}s`);
    drop.style.setProperty("--dur", `${1.05 + (i % 4) * 0.18}s`);
    rain.append(drop);
  }
}

function miniIcon(kind) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 32 32");
  svg.setAttribute("aria-hidden", "true");
  const paintShape = (node) => {
    svg.append(node);
    return svg;
  };
  const circle = (cx, cy, r, fill) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    node.setAttribute("cx", cx);
    node.setAttribute("cy", cy);
    node.setAttribute("r", r);
    node.setAttribute("fill", fill);
    return node;
  };
  if (kind === "sun") return paintShape(circle(16, 16, 8, "#8a4b08"));
  if (kind === "cloud") return paintShape(circle(16, 16, 8, "#3d5564"));
  if (kind === "rain") {
    svg.append(circle(16, 12, 6, "#f4fafc"));
    const drop = document.createElementNS("http://www.w3.org/2000/svg", "path");
    drop.setAttribute("d", "M16 18c2 4 3 6 3 7.5a3 3 0 0 1-6 0C13 24 14 22 16 18z");
    drop.setAttribute("fill", "#f4fafc");
    return paintShape(drop);
  }
  return paintShape(circle(16, 16, 8, "#f4fafc"));
}

function buildCells(days) {
  const store = loadStore();
  return days.map((iso) => {
    const entry = store.days[iso] || null;
    const kind = entry?.sky || (entry?.moon ? "moon" : "");
    const cell = el("div", { class: "cell", role: "img", "data-date": iso, "data-cal-day": "true" });
    if (iso === state.clock.iso) cell.setAttribute("aria-current", "date");
    if (entry?.sky) cell.dataset.sky = entry.sky;
    if (entry?.moon) cell.dataset.moon = entry.moon;
    const words = [];
    if (entry?.sky) words.push(entry.sky);
    if (entry?.moon) words.push(entry.moon);
    cell.setAttribute("aria-label", words.length ? `${prettyDate(iso)}, ${words.join(", ")}` : `${prettyDate(iso)}, quiet`);
    if (kind) cell.append(miniIcon(entry.moon && !entry.sky ? entry.moon : kind));
    return cell;
  });
}

function buildParent() {
  const days = [];
  for (let i = 29; i >= 0; i -= 1) days.push(shiftIso(state.clock.iso, -i));
  const [year, month, day] = days[0].split("-").map(Number);
  const mondayIndex = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  const blanks = Array.from({ length: mondayIndex }, () => el("div", { "aria-hidden": "true" }));
  const card = state.seasons && state.seasons[state.clock.week];
  const list = el("ul", { class: "clip-list", "data-testid": "clip-list" });
  if (!state.clips) {
    list.append(el("li", { text: "Looking for the recordings." }));
  } else {
    for (const clip of state.clips) {
      const word = clip.recorded ? "Recorded" : "Waiting";
      list.append(el("li", { class: "clip", "data-clip": clip.id }, [
        el("span", { class: "clip-name", text: clip.label }),
        el("span", {
          class: "clip-state",
          "data-clip-state": "true",
          "data-state": clip.recorded ? "recorded" : "waiting",
          text: word,
        }),
        el("span", { class: "file", text: `audio/${clip.file}` }),
      ]));
    }
  }
  const close = el("button", { class: "close", type: "button", text: "Close" });
  close.addEventListener("click", () => {
    state.parentOpen = false;
    parentFocused = false;
    const parent = document.getElementById("parent");
    if (parent) parent.remove();
    windowEl.hidden = false;
    setPageScroll(false);
  });
  const sheet = el("div", { class: "parent-sheet" }, [
    close,
    el("div", { class: "parent-body" }, [
      el("div", {}, [
        el("h1", { id: "parent-title", text: "For Amma" }),
        el("p", { class: "lead", text: "Samaya's sky stays on this phone." }),
      ]),
      el("section", {}, [
        el("h2", { text: "This week" }),
        el("p", {
          class: "season-line",
          "data-testid": "season-note",
          text: card ? card.line : "The season note is quiet today.",
        }),
      ]),
      el("section", {}, [
        el("h2", { text: "Thirty days" }),
        el("div", { class: "weekdays", "aria-hidden": "true" }, ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((name) => el("span", { text: name }))),
        el("div", { class: "cells", "data-testid": "sky-calendar" }, [...blanks, ...buildCells(days)]),
      ]),
      el("section", {}, [
        el("h2", { text: "Amma's voice" }),
        list,
      ]),
    ]),
  ]);
  const dialog = el("div", {
    id: "parent",
    class: "parent",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "parent-title",
    tabindex: "-1",
  });
  dialog.append(sheet);
  return dialog;
}

function setPageScroll(open) {
  const value = open ? "auto" : "hidden";
  document.documentElement.style.overflow = value;
  document.body.style.overflow = value;
}

async function openParent() {
  state.parentOpen = true;
  state.clips = null;
  windowEl.hidden = true;
  setPageScroll(true);
  const dialog = buildParent();
  document.getElementById("app").append(dialog);
  if (!parentFocused) {
    parentFocused = true;
    dialog.focus();
  }
  const clips = await Promise.all(CLIPS.map(async (clip) => ({
    ...clip,
    recorded: await clipExists(clip.file),
  })));
  if (!state.parentOpen) return;
  state.clips = clips;
  const fresh = buildParent();
  dialog.replaceWith(fresh);
}

function setProgress(amount) {
  const ring = document.querySelector(".hold-progress");
  if (!ring) return;
  const length = 2 * Math.PI * 12;
  ring.style.strokeDasharray = String(length);
  ring.style.strokeDashoffset = String(length * (1 - amount));
}

function holdTick() {
  if (!holding) return;
  setProgress(Math.min(1, (performance.now() - holdStart) / HOLD_MS));
  holdFrame = requestAnimationFrame(holdTick);
}

function finishHold() {
  if (!holding) return;
  holding = false;
  clearTimeout(holdTimer);
  cancelAnimationFrame(holdFrame);
  setProgress(1);
  openParent();
}

function cancelHold() {
  window.removeEventListener("pointerup", cancelHold);
  window.removeEventListener("pointercancel", cancelHold);
  if (!holding) return;
  holding = false;
  clearTimeout(holdTimer);
  cancelAnimationFrame(holdFrame);
  setProgress(0);
}

function onHoldDown(event) {
  if (event.button !== 0 || holding || state.parentOpen) return;
  event.preventDefault();
  holding = true;
  holdStart = performance.now();
  setProgress(0);
  holdTimer = setTimeout(finishHold, HOLD_MS);
  holdFrame = requestAnimationFrame(holdTick);
  window.addEventListener("pointerup", cancelHold);
  window.addEventListener("pointercancel", cancelHold);
}

function showToday() {
  const saved = loadStore().days[state.clock.iso];
  if (state.clock.evening) {
    state.scene = "moon";
    state.phase = saved && saved.moon ? saved.moon : "full";
  } else if (saved && saved.sky) {
    state.scene = saved.sky;
    state.phase = saved.moon || "full";
  } else {
    state.scene = "open";
    state.phase = "full";
  }
  state.settled = false;
  paint();
}

function init() {
  state.clock = readClock();
  buildWeatherBits();
  bindSky();
  windowEl.querySelector(".hold").addEventListener("pointerdown", onHoldDown);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.parentOpen) {
      state.parentOpen = false;
      const parent = document.getElementById("parent");
      if (parent) parent.remove();
      windowEl.hidden = false;
      setPageScroll(false);
    }
  });
  showToday();
  requestAnimationFrame(() => {
    requestAnimationFrame(() => windowEl.classList.add("live"));
  });
  fetch("data/seasons.json", { cache: "no-store" })
    .then((res) => {
      if (!res.ok) throw new Error("seasons");
      return res.json();
    })
    .then((data) => {
      state.seasons = data;
      const note = document.querySelector("[data-testid='season-note']");
      const card = data && data[state.clock.week];
      if (note && card) note.textContent = card.line;
    })
    .catch(() => {
      state.seasons = null;
    });
}

init();
