import { APP, displayClear, displayDraw, outstanding, playStock, readSettings, type Element } from "./device.ts";
import * as screens from "./screens.ts";

// ---------------------------------------------------------------- settings

const SETTINGS_VERSION = 3;

let players: string[] = [];
/** A perfect hit is within this many ms. */
let perfectMs = 10;
let sound = true;

function applySettings(v: Record<string, unknown>) {
  const names = typeof v["players"] === "string" ? v["players"] : "";
  players = names
    .split(",")
    .map((s) => s.trim().replace(/[^\x20-\x7E]/g, ""))
    .filter((s) => s.length > 0)
    .slice(0, 8)
    // Cut long names, and the space a cut can leave at the end.
    .map((s) => s.slice(0, 50).trim());
  if (players.length < 2) players = [];
  sound = v["sound"] !== false;
  const p = typeof v["perfect"] === "string" ? Number(v["perfect"]) : NaN;
  perfectMs = p > 0 && p <= 10 ? Math.round(p * 1000) : 10;
}

// ---------------------------------------------------------------- state

const TARGETS = [3, 5, 7, 10, 15, 20, 30, 45, 60, 100];
const STORE_KEY = "records";

type Saved = { target: number; best: Record<string, number>; recent: number[] };

let target = 10;
/** Best miss in ms, by target, for one player. */
let best: Record<string, number> = {};
/** The last misses in ms at the current target, newest first. */
let recent: number[] = [];

type Score = { best: number | null; last: number | null };
let table: Score[] = [];
let turn = 0;

type Phase = "ready" | "countdown" | "running" | "win" | "result" | "timeout" | "confirm";
let phase: Phase = "ready";
let startedAt = 0;
/** When the 3, 2, 1 began. */
let countFrom = 0;
let result: screens.Result | null = null;
let frame = 0;
/** Results arriving before this time ignore Start, so the press that ended a try does not start the next one. */
let calmUntil = 0;

let stopped = false;
let unbindInput: BusyUnbind | undefined;
let anim: ReturnType<typeof setInterval> | undefined;
let animStop: ReturnType<typeof setTimeout> | undefined;
/** Ends a try nobody stopped. */
let deadline: ReturnType<typeof setTimeout> | undefined;
let resendTimer: ReturnType<typeof setTimeout> | undefined;

function report(err: unknown, context: string) {
  console.error(`${APP}: ${context}: ${err instanceof Error ? err.message : String(err)}`);
}

function save() {
  try {
    const saved: Saved = { target, best, recent };
    localStorage.setItem(STORE_KEY, JSON.stringify(saved));
  } catch (err) {
    report(err, "save");
  }
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw) as Partial<Saved>;
    if (typeof s.target === "number" && TARGETS.indexOf(s.target) >= 0) target = s.target;
    if (s.best && typeof s.best === "object") best = s.best;
    if (Array.isArray(s.recent)) recent = s.recent.filter((n) => typeof n === "number").slice(0, 5);
  } catch (err) {
    report(err, "load");
  }
}

// ---------------------------------------------------------------- formatting

function seconds(ms: number): string {
  return (ms / 1000).toFixed(2);
}

function signed(ms: number): string {
  return `${ms < 0 ? "-" : "+"}${seconds(Math.abs(ms))}`;
}

/** A hit this close is perfect for real: rainbow digits and PERFECT! on the result. */
const TRUE_PERFECT_MS = 10;

/**
 * The verdict is always the honest one. `show`: within the settings' margin, so the rainbow show plays first;
 * the result after it still tells the real time and the real miss.
 */
function judge(diff: number): { verdict: string; color: string; perfect: boolean; show: boolean } {
  const a = Math.abs(diff);
  const show = a <= Math.max(perfectMs, TRUE_PERFECT_MS);
  if (a <= TRUE_PERFECT_MS) return { verdict: "PERFECT!", color: screens.GREEN, perfect: true, show };
  const side = diff < 0 ? "early" : "late";
  if (a <= 100) return { verdict: `great, ${side}`, color: screens.GREEN, perfect: false, show };
  if (a <= 250) return { verdict: `close, ${side}`, color: screens.LIME, perfect: false, show };
  if (a <= 600) return { verdict: `a bit ${side}`, color: screens.AMBER, perfect: false, show };
  return { verdict: `too ${side}`, color: screens.RED, perfect: false, show };
}

// ---------------------------------------------------------------- animation

/** One timer drives whatever moves on the screen now; it stops when nothing does. */
function animate(ms: number, step: () => void, forMs: number) {
  stopAnimation();
  anim = setInterval(() => {
    step();
    paint();
  }, ms);
  animStop = setTimeout(() => {
    animStop = undefined;
    stopAnimation();
    paint();
  }, forMs);
}

function stopAnimation() {
  if (anim !== undefined) clearInterval(anim);
  if (animStop !== undefined) clearTimeout(animStop);
  if (deadline !== undefined) clearTimeout(deadline);
  anim = animStop = deadline = undefined;
}

/** The arrow at START nudging right and back, as in the bar's menu: for a minute, then it rests until any input. */
const HINT = [0, 1, 2, 2, 1, 0];

function ready() {
  phase = "ready";
  frame = 0;
  animate(
    200,
    () => {
      frame = (frame + 1) % HINT.length;
    },
    60_000,
  );
  // When the minute is over, the key rests unpressed.
  paint();
}

const TICK = "shared/sounds/calendar_reminder_ends.snd";
const FANFARE = "shared/sounds/calendar_event_starts.snd";

function beep(name: string) {
  // A frame held back while the sound was asked for goes out once it is answered.
  if (sound) playStock(name).then(settled, (err) => report(err, "sound"));
}

/** 3, 2, 1 with rings, a beep on each, then the try begins with the clock hidden. */
function countdown() {
  stopAnimation();
  phase = "countdown";
  countFrom = Date.now();
  let shown = 0;
  beep(TICK);
  anim = setInterval(() => {
    const t = Date.now() - countFrom;
    if (t >= 3000) {
      begin(countFrom + 3000);
      return;
    }
    const n = Math.floor(t / 1000);
    if (n !== shown) {
      shown = n;
      beep(TICK);
    }
    paint();
  }, 100);
  paint();
}

function begin(at: number) {
  stopAnimation();
  phase = "running";
  startedAt = at;
  // Nobody waits forever: three times the target and the try is over.
  deadline = setTimeout(() => {
    deadline = undefined;
    timeOut();
  }, target * 3000 - (Date.now() - at));
  paint();
}

function timeOut() {
  stopAnimation();
  beep(TICK);
  setTimeout(() => beep(TICK), 350);
  phase = "timeout";
  paintLed = "#FF0000FF";
  calmUntil = Date.now() + 700;
  paint();
}

function finish(at: number) {
  stopAnimation();
  const elapsed = at - startedAt;
  const diff = elapsed - target * 1000;
  const j = judge(diff);
  const player = players.length > 0 ? players[turn]! : null;
  result = { time: seconds(Math.min(elapsed, 99_990)), diff: signed(diff), ...j, player };

  const miss = Math.abs(diff);
  if (players.length > 0) {
    const s = table[turn]!;
    s.last = diff;
    if (s.best === null || miss < Math.abs(s.best)) s.best = diff;
  } else {
    const key = String(target);
    if (best[key] === undefined || miss < Math.abs(best[key]!)) best[key] = diff;
    recent = [diff, ...recent].slice(0, 5);
    save();
  }

  calmUntil = Date.now() + 700;
  if (j.show) {
    beep(FANFARE);
    phase = "win";
    frame = 0;
    paintLed = "#FF00FFFF";
    anim = setInterval(() => {
      frame++;
      if (frame >= WIN_FRAMES) {
        stopAnimation();
        showResult();
        return;
      }
      paint();
    }, 100);
    paint();
    return;
  }
  showResult();
}

const WIN_FRAMES = 18;

function showResult() {
  phase = "result";
  frame = 0;
  if (result?.perfect) {
    animate(
      150,
      () => {
        frame++;
      },
      6000,
    );
  }
  paint();
}

function next() {
  // Back to the start screen, where the wheel sets the target: with players, the next one's turn.
  if (players.length > 0) turn = (turn + 1) % players.length;
  ready();
}

function clearRecords() {
  if (players.length > 0) table = players.map(() => ({ best: null, last: null }));
  else {
    best = {};
    recent = [];
    save();
  }
  turn = 0;
}

// ---------------------------------------------------------------- painting

let sent: Record<string, string> = {};
let held = false;
let paintLed: string | null = null;

function front(now: number): Element[] {
  switch (phase) {
    case "ready":
      return screens.readyFront(target, players.length > 0 ? players[turn]! : null, anim === undefined ? 0 : HINT[frame]!);
    case "countdown": {
      const t = Math.max(0, now - countFrom);
      return screens.countdownFront(3 - Math.min(2, Math.floor(t / 1000)), Math.min(4, Math.floor((t % 1000) / 200)));
    }
    case "running":
      return screens.runningFront(target);
    case "timeout":
      return screens.timeoutFront(target, players.length > 0 ? players[turn]! : null);
    case "win":
      return screens.winFront(Math.min(frame, WIN_FRAMES - 1));
    case "result":
      return result ? screens.resultFront(result, frame) : [];
    case "confirm":
      return screens.confirmFront(players.length > 0 ? "New table?" : "Clear records?");
  }
}

function backElements(): Element[] {
  const party = players.length > 0;
  const lines: string[] = [];
  if (phase === "timeout") lines.push(`Time's up: nobody pressed in ${target * 3} s.`);
  else if (phase === "result" && result && !party) {
    lines.push(`${result.time} s, ${result.diff}: ${result.verdict}`);
  }
  return screens.backScreen({
    target,
    phase: phase === "win" || phase === "result" || phase === "timeout" ? "result" : phase === "confirm" ? "ready" : phase,
    // After a try the back already names who goes next: that is what Start does.
    turn: party ? players[phase === "win" || phase === "result" || phase === "timeout" ? (turn + 1) % players.length : turn]! : null,
    lines,
    rows: party
      ? players.map((name, i) => {
          const s = table[i]!;
          return { name, best: s.best === null ? "-" : signed(s.best), last: s.last === null ? "-" : signed(s.last) };
        })
      : null,
    best: best[String(target)] === undefined ? null : signed(best[String(target)]!),
    recent: recent.map(signed),
  });
}

function settled() {
  if (held) paint();
}

function failedDraw(err: unknown) {
  report(err, "draw");
  sent = {};
  if (resendTimer === undefined && !stopped) {
    resendTimer = setTimeout(() => {
      resendTimer = undefined;
      paint();
    }, 1000);
  }
}

function paint() {
  if (stopped) return;
  if (outstanding() > 0) {
    held = true;
    return;
  }
  held = false;

  let elements: Element[];
  try {
    elements = front(Date.now()).concat(backElements());
  } catch (err) {
    report(err, "render");
    return;
  }

  const changed: Element[] = [];
  const seen: Record<string, boolean> = {};
  for (const el of elements) {
    seen[el.id] = true;
    const json = JSON.stringify(el);
    if (sent[el.id] !== json) {
      sent[el.id] = json;
      changed.push(el);
    }
  }
  const stale: string[] = [];
  for (const id in sent) {
    if (!seen[id]) {
      stale.push(id);
      delete sent[id];
    }
  }
  const led = paintLed;
  paintLed = null;
  if (stale.length > 0) displayClear(stale).then(settled, failedDraw);
  if (changed.length > 0) displayDraw(changed, led).then(settled, failedDraw);
}

// ---------------------------------------------------------------- input

function stop() {
  if (stopped) return;
  stopped = true;
  stopAnimation();
  if (resendTimer !== undefined) clearTimeout(resendTimer);
  resendTimer = undefined;
  const unbind = unbindInput;
  unbindInput = undefined;
  if (unbind !== undefined) setTimeout(unbind, 0);
}

/** Start, or OK: the same key for the whole game. */
function onGo(at: number) {
  switch (phase) {
    case "ready":
      countdown();
      return;
    case "running":
      finish(at);
      return;
    case "result":
    case "timeout":
      if (Date.now() < calmUntil) return;
      next();
      return;
    default:
      return;
  }
}

function changeTarget(delta: number) {
  const i = TARGETS.indexOf(target);
  target = TARGETS[Math.min(TARGETS.length - 1, Math.max(0, (i < 0 ? 3 : i) + delta))]!;
  if (players.length === 0) {
    recent = [];
    save();
  }
  ready();
}

function onInput(event: BusyInputEvent) {
  if (stopped) return;
  // Stopping counts from the moment the key goes down; starting goes through the 3, 2, 1, so a tap will do.
  if (event.key === "start") {
    if (event.action === "press" && phase === "running") onGo(Date.now());
    else if (event.action === "short" && phase !== "running") onGo(Date.now());
    return;
  }
  if (event.key === "encoder") {
    // The wheel sets the target on the start screen and on a result alike.
    if (phase === "ready" || phase === "result" || phase === "timeout") changeTarget(event.delta);
    return;
  }
  if (event.key === "back") {
    if (event.action !== "short") return;
    if (phase === "ready") {
      stop();
      return;
    }
    // Back calls off a try or leaves the result.
    ready();
    return;
  }
  if (event.key === "ok") {
    if (event.action === "press" && phase === "running") {
      onGo(Date.now());
      return;
    }
    if (event.action === "long") {
      if (phase === "ready" || phase === "result" || phase === "timeout") {
        stopAnimation();
        phase = "confirm";
        paint();
      }
      return;
    }
    if (event.action !== "short") return;
    if (phase === "confirm") {
      clearRecords();
      ready();
      return;
    }
    onGo(Date.now());
  }
}

// ---------------------------------------------------------------- start

async function start() {
  applySettings((await readSettings(SETTINGS_VERSION)) ?? {});
  if (stopped) return;
  load();
  table = players.map(() => ({ best: null, last: null }));
  ready();
}

function main(): void {
  unbindInput = listen("input", onInput);
  start().catch((err) => {
    report(err, "start");
    ready();
  });
}

main();
