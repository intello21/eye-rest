import { device } from "@shared/device";
import type { TextElement, XpmBitmapElement } from "@busy-app/busy-lib";
import manifest from "./appmeta/manifest.json";

const APP = manifest.id;
const W = 72;
const H = 16;
const PRI = 50;

/* ── Configuration ───────────────────────────────────────────── */

interface Cfg {
  breakMin: number;
  breakSec: number;
  blinkSec: number;
  accent: string; // #RRGGBB
  useMetres: boolean;
}

const DEF: Cfg = {
  breakMin: 20,
  breakSec: 20,
  blinkSec: 25,
  accent: "#00E5FF",
  useMetres: false,
};

let cfg: Cfg = { ...DEF };

function col6(v: unknown, fb: string): string {
  if (typeof v !== "string") return fb;
  const m = /^#([0-9A-Fa-f]{6})/.exec(v);
  return m ? `#${m[1]}` : fb;
}

function clamp(v: unknown, lo: number, hi: number, fb: number): number {
  if (typeof v !== "number") return fb;
  const n = Math.round(v);
  return n < lo ? lo : n > hi ? hi : n;
}

async function loadCfg(): Promise<void> {
  try {
    const doc = await device.AppsSettingsGet({ app_id: APP });
    const v = (doc.values ?? {}) as Record<string, unknown>;
    cfg = {
      breakMin: clamp(v.break_minutes, 5, 60, DEF.breakMin),
      breakSec: clamp(v.break_seconds, 10, 60, DEF.breakSec),
      blinkSec: clamp(v.blink_seconds, 0, 120, DEF.blinkSec),
      accent: col6(v.accent_color, DEF.accent),
      useMetres: v.use_metres === true,
    };
  } catch {
    cfg = { ...DEF };
  }
}

/* ── Global state ────────────────────────────────────────────── */

let stopped = false;
let paused = false;
let breaks = 0;
let breakRemMs = 0;
let blinkRemMs = 0;
let breakCountdown = 0;
let breakStartedAt = 0;
let blinkFrame = -1;

type Screen = "idle" | "blink" | "break";
let screen: Screen = "idle";

/* ── XPM rendering — hand-rolled, no generateXpm2 ───────────── */

const DOT_ROW = ".".repeat(W);
const BLK_ROW = "b".repeat(W);
const rowBuf: string[] = new Array<string>(W);

/**
 * xpmLines[0] = header+palette (multi-line string with \n).
 * xpmLines[1..16] = one pixel-row string each.
 * Full XPM = xpmLines.join("\n").
 */
const xpmLines: string[] = new Array<string>(1 + H).fill("");

/** Pre-cached blink-eye XPM strings (one per animation frame). */
let blinkXpms: string[] = [];
/** Pre-cached solid-black break background. */
let breakBgXpm = "";
/** Cached idle XPM — rebuilt only when the progress-bar pixel count changes. */
let idleXpmCache = "";
let lastFilledPx = -1;

/*
 * Eye pixel art — 29×11 almond (x 21‑49, y 2‑12), iris r≈5, pupil r≈2.
 * Each entry is [x, y] for accent (#) or [x, y, 2] for black (b).
 */

/** Horizontal span helper: returns [x,y,c] tuples for x0..x1. */
function sp(y: number, x0: number, x1: number, c = 1): number[][] {
  const r: number[][] = [];
  for (let x = x0; x <= x1; x++) r.push([x, y, c]);
  return r;
}

/* ---- OPEN: full almond outline + iris ring + black pupil ---- */
const EYE_OPEN: number[][] = [
  /* outline top */
  ...sp(2, 32, 38),
  ...sp(3, 28, 31), ...sp(3, 39, 42),
  ...sp(4, 25, 27), ...sp(4, 43, 45),
  ...sp(5, 23, 25), ...sp(5, 45, 47),
  ...sp(6, 22, 23), ...sp(6, 47, 48),
  ...sp(7, 21, 22), ...sp(7, 48, 49),
  ...sp(8, 22, 23), ...sp(8, 47, 48),
  ...sp(9, 23, 25), ...sp(9, 45, 47),
  ...sp(10, 25, 27), ...sp(10, 43, 45),
  ...sp(11, 28, 31), ...sp(11, 39, 42),
  ...sp(12, 32, 38),
  /* iris (filled circle r≈5, ring only where pupil is cut out) */
  ...sp(3, 33, 37),
  ...sp(4, 32, 38),
  ...sp(5, 31, 39),
  ...sp(6, 30, 33), ...sp(6, 37, 40),
  ...sp(7, 30, 32), ...sp(7, 38, 40),
  ...sp(8, 30, 33), ...sp(8, 37, 40),
  ...sp(9, 31, 39),
  ...sp(10, 32, 38),
  ...sp(11, 33, 37),
  /* pupil (black) */
  ...sp(6, 34, 36, 2),
  ...sp(7, 33, 37, 2),
  ...sp(8, 34, 36, 2),
];

/* ---- HALF-CLOSED: lids cover rows 2-5 & 9-12, slit at 6-8 ---- */
const EYE_HALF: number[][] = [
  /* filled lids (top) */
  ...sp(2, 32, 38),
  ...sp(3, 28, 42),
  ...sp(4, 25, 45),
  ...sp(5, 23, 47),
  /* visible slit: outline + iris ring + pupil (same as OPEN rows 6-8) */
  ...sp(6, 22, 23), ...sp(6, 30, 33), ...sp(6, 37, 40), ...sp(6, 47, 48),
  ...sp(7, 21, 22), ...sp(7, 30, 32), ...sp(7, 38, 40), ...sp(7, 48, 49),
  ...sp(8, 22, 23), ...sp(8, 30, 33), ...sp(8, 37, 40), ...sp(8, 47, 48),
  /* pupil */
  ...sp(6, 34, 36, 2),
  ...sp(7, 33, 37, 2),
  ...sp(8, 34, 36, 2),
  /* filled lids (bottom) */
  ...sp(9, 23, 47),
  ...sp(10, 25, 45),
  ...sp(11, 28, 42),
  ...sp(12, 32, 38),
];

/* ---- CLOSED: outline + thick 3-row crease, no iris/pupil ---- */
const EYE_SHUT: number[][] = [
  ...sp(2, 32, 38),
  ...sp(3, 28, 31), ...sp(3, 39, 42),
  ...sp(4, 25, 27), ...sp(4, 43, 45),
  ...sp(5, 23, 25), ...sp(5, 45, 47),
  ...sp(6, 22, 48),   /* thick crease top */
  ...sp(7, 21, 49),   /* thick crease center */
  ...sp(8, 22, 48),   /* thick crease bottom */
  ...sp(9, 23, 25), ...sp(9, 45, 47),
  ...sp(10, 25, 27), ...sp(10, 43, 45),
  ...sp(11, 28, 31), ...sp(11, 39, 42),
  ...sp(12, 32, 38),
];

const BLINK_SEQ = [EYE_OPEN, EYE_HALF, EYE_SHUT, EYE_HALF, EYE_OPEN];

/** Rasterise a pixel list ([x,y,color]) into an XPM2 string. */
function buildBlinkFrame(pixels: number[][]): string {
  const grid = new Uint8Array(W * H); // 0=transparent, 1=accent, 2=black
  for (const p of pixels) grid[p[1] * W + p[0]] = p[2] ?? 1;
  const lines: string[] = [xpmLines[0]];
  for (let y = 0; y < H; y++) {
    const base = y * W;
    let any = false;
    for (let x = 0; x < W; x++) {
      if (grid[base + x]) { any = true; break; }
    }
    if (!any) { lines.push(DOT_ROW); continue; }
    for (let x = 0; x < W; x++) {
      const v = grid[base + x];
      rowBuf[x] = v === 1 ? "#" : v === 2 ? "b" : ".";
    }
    lines.push(rowBuf.join(""));
  }
  return lines.join("\n");
}

function rebuildCaches(): void {
  xpmLines[0] =
    `! XPM2\n${W} ${H} 4 1\n. c none\n# c ${cfg.accent}\ng c #333333\nb c #000000`;
  for (let y = 0; y < H; y++) xpmLines[y + 1] = DOT_ROW;
  lastFilledPx = -1;
  blinkXpms = BLINK_SEQ.map(buildBlinkFrame);
  const lines = [xpmLines[0]];
  for (let y = 0; y < H; y++) lines.push(BLK_ROW);
  breakBgXpm = lines.join("\n");
}

/** Returns the idle-screen XPM with a progress bar on rows 14-15. */
function getIdleXpm(): string {
  const total = cfg.breakMin * 60 * 1000;
  const frac = total > 0 ? Math.max(0, Math.min(1, 1 - breakRemMs / total)) : 1;
  const barW = W - 4;
  const filled = Math.round(frac * barW);
  if (filled === lastFilledPx) return idleXpmCache;
  lastFilledPx = filled;
  for (let x = 0; x < W; x++) {
    if (x < 2 || x >= W - 2) rowBuf[x] = ".";
    else rowBuf[x] = (x - 2) < filled ? "#" : "g";
  }
  const barRow = rowBuf.join("");
  xpmLines[15] = barRow; // pixel row 14
  xpmLines[16] = barRow; // pixel row 15
  idleXpmCache = xpmLines.join("\n");
  return idleXpmCache;
}

/* ── Render ──────────────────────────────────────────────────── */

const TRANS = "#00000000";
const LED_OFF = "#000000FF";

/** LED colour waiting to ride along with the next draw that carries elements. */
let pendingLed: string | null = null;
/** Delayed LED-off timer (lets the notification animation play out). */
let ledOffTimer: ReturnType<typeof setTimeout> | undefined;

function report(err: unknown): void {
  console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
}

async function render(): Promise<void> {
  let bmpData: string;
  let t1Text: string;
  let t1Color: string;
  const t1Y = 4;
  let t2Text: string;
  let t2Color: string;
  let t2Y = 11;
  let t2Font: "tiny" | "small" = "tiny";

  const accentA = `${cfg.accent}FF`;

  if (screen === "blink") {
    bmpData = blinkXpms[blinkFrame] ?? blinkXpms[0];
    t1Text = "";
    t1Color = TRANS;
    t2Text = "";
    t2Color = TRANS;
  } else if (screen === "break") {
    bmpData = breakBgXpm;
    t1Text = cfg.useMetres ? "LOOK 6m" : "LOOK 20ft";
    t1Color = accentA;
    t2Text = String(breakCountdown);
    t2Font = "small";
    t2Color = "#FFFFFFFF";
    t2Y = 12;
  } else if (paused) {
    bmpData = getIdleXpm();
    t1Text = "PAUSED";
    t1Color = "#FFFFFF80";
    t2Text = `${breaks} break${breaks !== 1 ? "s" : ""}`;
    t2Color = "#FFFFFF60";
  } else {
    bmpData = getIdleXpm();
    const totalSec = Math.max(0, Math.ceil(breakRemMs / 1000));
    const mm = Math.floor(totalSec / 60);
    const ss = totalSec % 60;
    t1Text = `${mm}:${ss < 10 ? "0" : ""}${ss}`;
    t1Color = accentA;
    t2Text = `${breaks} break${breaks !== 1 ? "s" : ""}`;
    t2Color = "#FFFFFF80";
  }

  const bmpEl: XpmBitmapElement = {
    id: "bmp",
    type: "xpmbitmap",
    data: bmpData,
    x: 0,
    y: 0,
    display: "front",
  };
  const t1El: TextElement = {
    id: "t1",
    type: "text",
    text: t1Text,
    font: "small",
    color: t1Text ? t1Color : TRANS,
    x: 36,
    y: t1Y,
    align: "center",
    display: "front",
  };
  const t2El: TextElement = {
    id: "t2",
    type: "text",
    text: t2Text,
    font: t2Font,
    color: t2Text ? t2Color : TRANS,
    x: 36,
    y: t2Y,
    align: "center",
    display: "front",
  };

  const payload: Parameters<typeof device.DisplayDraw>[0] = {
    application_name: APP,
    priority: PRI,
    elements: [bmpEl, t1El, t2El],
  };
  if (pendingLed !== null) {
    payload.led_notification_color = pendingLed;
    pendingLed = null;
  }
  await device.DisplayDraw(payload);
}

/**
 * Queue the LED notification and the matching switch-off.
 *
 * The firmware ignores `led_notification_color` on a draw that carries no
 * elements, so the colour has to travel with a real frame.
 */
function scheduleLed(color: string, durationMs: number): void {
  cancelLedOff();
  pendingLed = color;
  ledOffTimer = setTimeout(() => {
    if (stopped) return;
    pendingLed = LED_OFF;
  }, durationMs);
}

function cancelLedOff(): void {
  if (ledOffTimer !== undefined) { clearTimeout(ledOffTimer); ledOffTimer = undefined; }
}

/* ── Timer engine ────────────────────────────────────────────── */

let timer: ReturnType<typeof setTimeout> | undefined;
let lastTick = 0;
/** Generation counter — avoids duplicate tick chains after restartLoop(). */
let gen = 0;

function cancel(): void {
  if (timer !== undefined) {
    clearTimeout(timer);
    timer = undefined;
  }
  cancelLedOff();
}

function enterBreak(): void {
  screen = "break";
  breakStartedAt = Date.now();
  breakCountdown = cfg.breakSec;
  scheduleLed("#FF4400FF", cfg.breakSec * 1000 + 500);
}

function exitBreak(): void {
  breaks += 1;
  screen = "idle";
  breakRemMs = cfg.breakMin * 60 * 1000;
  if (cfg.blinkSec > 0) blinkRemMs = cfg.blinkSec * 1000;
  lastFilledPx = -1;
}

function enterBlink(): void {
  screen = "blink";
  blinkFrame = 0;
  scheduleLed(`${cfg.accent}FF`, 2500);
}

function exitBlink(): void {
  blinkFrame = -1;
  if (cfg.blinkSec > 0) blinkRemMs = cfg.blinkSec * 1000;
  if (breakRemMs <= 0) {
    enterBreak();
  } else {
    screen = "idle";
  }
}

function restartLoop(): void {
  cancel();
  gen += 1;
  lastTick = Date.now();
  void tick();
}

async function tick(): Promise<void> {
  const g = gen;
  if (stopped) return;

  const now = Date.now();
  const dt = lastTick > 0 ? now - lastTick : 0;
  lastTick = now;

  /* ── State transitions ── */
  if (screen === "idle" && !paused && dt > 0) {
    breakRemMs -= dt;
    if (cfg.blinkSec > 0) blinkRemMs -= dt;
    if (breakRemMs <= 0) {
      enterBreak();
    } else if (cfg.blinkSec > 0 && blinkRemMs <= 0) {
      enterBlink();
    }
  } else if (screen === "blink") {
    blinkFrame += 1;
    if (blinkFrame >= BLINK_SEQ.length) exitBlink();
  } else if (screen === "break") {
    const elapsed = Math.floor((now - breakStartedAt) / 1000);
    breakCountdown = Math.max(0, cfg.breakSec - elapsed);
    if (breakCountdown <= 0) exitBreak();
  }

  /* ── Render ── */
  const t0 = Date.now();
  await render().catch(report);
  if (stopped || g !== gen) return;

  /* ── Schedule next tick, compensating for render time ── */
  const renderMs = Date.now() - t0;
  let interval: number;
  if (screen === "blink") interval = 220;
  else if (screen === "break") interval = 500;
  else interval = 1000;

  timer = setTimeout(() => void tick(), Math.max(10, interval - renderMs));
}

/* ── Entry point ─────────────────────────────────────────────── */

function main(): void {
  /* Initialise with defaults so the screen appears instantly. */
  rebuildCaches();
  breakRemMs = DEF.breakMin * 60 * 1000;
  blinkRemMs = DEF.blinkSec * 1000;
  lastTick = Date.now();
  void tick();

  /* Then reload config from the device (async). */
  void loadCfg().then(() => {
    if (stopped) return;
    rebuildCaches();
    if (screen === "idle") {
      breakRemMs = cfg.breakMin * 60 * 1000;
      blinkRemMs = cfg.blinkSec > 0 ? cfg.blinkSec * 1000 : 0;
    }
    restartLoop();
  });

  const unbind = listen("input", (event) => {
    if (stopped) return;

    /* Back: clean exit */
    if (event.key === "back" && event.action === "short") {
      stopped = true;
      cancel();
      setTimeout(() => {
        unbind();
        void device.DisplayDraw({
          application_name: APP,
          priority: PRI,
          led_notification_color: LED_OFF,
          elements: [],
        }).then(() => device.DisplayClear({ application_name: APP })).catch(report);
      }, 0);
      return;
    }

    /* OK: trigger an immediate eye break */
    if (event.key === "ok" && event.action === "short") {
      if (screen === "idle" && !paused) {
        enterBreak();
        restartLoop();
      }
      return;
    }

    /* Start: pause / resume reminders */
    if (event.key === "start" && event.action === "short") {
      if (screen === "break") return;
      paused = !paused;
      if (!paused) restartLoop();
      return;
    }

    /* Encoder: postpone (+) or advance (-) next break by 5 min */
    if (event.key === "encoder") {
      if (screen === "idle" && !paused) {
        breakRemMs += event.delta * 5 * 60 * 1000;
        if (breakRemMs < 60000) breakRemMs = 60000;
        const maxMs = 60 * 60 * 1000;
        if (breakRemMs > maxMs) breakRemMs = maxMs;
        lastFilledPx = -1;
      }
    }
  });
}

main();
