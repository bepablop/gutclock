// Front 72x16 RGB and back 160x80 grey (its right 12 px are the status bar). Device fonts are ASCII only.

import type { Element } from "./device.ts";

const WHITE = "#FFFFFFFF";
const DIM = "#777777FF";
const GREY = "#AAAAAAFF";
export const GREEN = "#30E060FF";
export const LIME = "#B0F030FF";
export const AMBER = "#FFB000FF";
export const RED = "#FF4030FF";
const VIOLET = "#B070FFFF";

/** The colours the digits run through after a perfect hit. */
export const RAINBOW = ["#FF3030FF", "#FF9A00FF", "#FFE600FF", "#30E060FF", "#30C0FFFF", "#A060FFFF", "#FF40C0FF"];

function text(id: string, x: number, y: number, value: string, font: string, color: string, display = "front"): Element {
  return { id, type: "text", x, y, text: value, font, color, display, z_index: 1 };
}

function back(id: string, x: number, y: number, value: string, font: string, color = WHITE): Element {
  return text(id, x, y, value, font, color, "back");
}

/** Text that scrolls when it is wider than `width`; short text just sits there. */
function scroll(el: Element, width: number): Element {
  return { ...el, width, scroll_rate: 1200, scroll_start_delay: 1500, scroll_repeat_delay: 2000 };
}

function right(el: Element): Element {
  return { ...el, align: "top_right" };
}

const TRIANGLE = ["X..", "XX.", "XXX", "XX.", "X.."];

function rect(id: string, x: number, y: number, width: number, height: number, color: string): Element {
  return { id, type: "rectangle", x, y, width, height, fill: "solid", fill_colors: [color], border_width: 0, display: "front", z_index: 1 };
}

function image(id: string, x: number, y: number, path: string, z = 1): Element {
  return { id, type: "image", x, y, path, display: "front", z_index: z };
}

/** Hex colours of the screen and the big digits drawn in them. */
const DIGIT_NAMES: Record<string, string> = {
  [AMBER]: "amber",
  [WHITE]: "white",
  [GREEN]: "green",
  [LIME]: "lime",
  [RED]: "red",
  [VIOLET]: "violet",
};

function glyphName(c: string): string {
  return c === "." ? "dot" : c === "?" ? "q" : c;
}

/** Width of a string in the big digits: 8 px a digit, 4 the point. */
export function bigWidth(s: string): number {
  let w = 0;
  for (const c of s) w += c === "." ? 4 : 8;
  return w;
}

/** A number in the big drawn digits, one picture per character, so each can have its own colour. */
function bigDigits(x: number, value: string, colors: string[]): Element[] {
  const out: Element[] = [];
  let at = x;
  for (let i = 0; i < 6; i++) {
    const c = value[i];
    if (c === undefined) break;
    const hex = colors[i % colors.length]!;
    const name = DIGIT_NAMES[hex] ?? `r${Math.max(0, RAINBOW.indexOf(hex))}`;
    out.push(image(`d${i}`, at, 1, `images/n_${name}_${glyphName(c)}.png`));
    at += c === "." ? 4 : 8;
  }
  return out;
}

// ---------------------------------------------------------------- front

/** Before a try: the target, whose turn it is, and the Start key being pressed. */
export function readyFront(target: number, player: string | null, hintFrame: number): Element[] {
  const out: Element[] = [];
  if (player) {
    // Up to the arrow at x 42.
    out.push(scroll(text("who", 1, 0, player, "small", WHITE), 40));
    out.push(text("unit", 1, 10, `${target} s`, "tiny", AMBER));
  } else {
    const t = String(target);
    out.push(...bigDigits(1, t, [AMBER]));
    out.push(text("unit", 1 + bigWidth(t) + 1, 6, "sec", "small", GREY));
  }
  // Like the bar's own menu: a green arrow at a green START, nudging towards it.
  TRIANGLE.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) if (row[dx] === "X") out.push(rect(`tri_${dy}_${dx}`, 42 + hintFrame + dx, 5 + dy, 1, 1, GREEN));
  });
  out.push(text("start", 48, 3, "START", "small", GREEN));
  return out;
}

const COUNT_COLORS = ["green", "amber", "red"];

/** Before a try: 3, 2, 1 with rings racing out around it. */
export function countdownFront(n: number, frame: number): Element[] {
  const name = COUNT_COLORS[n - 1] ?? "red";
  return [image("ring", 0, 0, `images/ring_${name}${frame}.png`), image("d0", 33, 1, `images/n_${name}_${n}.png`, 2)];
}

/** During a try: the time is hidden, only a question mark and what to do. */
export function runningFront(target: number): Element[] {
  return [
    ...bigDigits(1, "???", [VIOLET]),
    right(text("unit", 71, 1, "press START", "tiny", GREY)),
    right(text("who", 71, 8, `at ${target} s`, "tiny", AMBER)),
  ];
}

/** Nobody pressed in three times the target. */
export function timeoutFront(target: number, player: string | null): Element[] {
  return [
    text("who", 1, 0, "TIME'S UP", "small", RED),
    scroll(text("unit", 1, 10, player ? `${player}: no press in ${target * 3} s` : `no press in ${target * 3} s`, "tiny", GREY), 70),
  ];
}

/** One picture of the perfect-hit show, over the whole screen. */
export function winFront(frame: number): Element[] {
  return [image("win", 0, 0, `images/win${frame}.png`, 3)];
}

export type Result = {
  /** "10.04" */
  time: string;
  /** "+0.04" */
  diff: string;
  verdict: string;
  color: string;
  perfect: boolean;
  player: string | null;
};

/** After a try: the time pressed big, how far off and a word for it. A perfect hit gets rainbow digits. */
export function resultFront(r: Result, rainbowShift: number): Element[] {
  const colors = r.perfect ? RAINBOW.map((_, i) => RAINBOW[(i + rainbowShift) % RAINBOW.length]!) : [r.color];
  return [
    ...bigDigits(1, r.time, colors),
    right(text("unit", 71, 0, r.diff, "small", r.color)),
    // No name here: it ran into the time. Whose try it was is on the back.
    right(text("who", 71, 9, r.verdict, "tiny", r.perfect ? RAINBOW[(rainbowShift + 3) % RAINBOW.length]! : GREY)),
  ];
}

export function confirmFront(what: string): Element[] {
  return [text("who", 1, 0, what, "small", WHITE), text("unit", 1, 10, "OK yes, Back no", "tiny", GREY)];
}

// ---------------------------------------------------------------- back

export type Row = { name: string; best: string; last: string };

/**
 * Title and target, then the rules or the latest result, then either the table of players or one player's best and
 * last tries.
 */
export function backScreen(o: {
  target: number;
  phase: "ready" | "countdown" | "running" | "result" | "confirm";
  turn: string | null;
  lines: string[];
  rows: Row[] | null;
  best: string | null;
  recent: string[];
}): Element[] {
  const out: Element[] = [back("b_title", 2, 1, "GUT CLOCK", "small"), right(back("b_target", 146, 1, `target ${o.target} s`, "small", GREY))];
  const head =
    o.phase === "running" || o.phase === "countdown"
      ? o.turn
        ? `${o.turn} is counting...`
        : "Counting... no peeking at a clock."
      : o.turn
        ? o.phase === "result"
          ? `Next: ${o.turn}, press Start.`
          : `${o.turn}'s turn: press Start.`
        : "";
  let y = 12;
  if (head) {
    out.push(scroll(back("b_head", 2, y, head, "small"), 144));
    y += 10;
  }
  if (!o.rows && o.phase !== "running" && o.phase !== "countdown") {
    const rules = o.lines.length > 0 ? o.lines : rulesLines(o.target);
    rules.forEach((line, i) => out.push(back(`b_rule${i}`, 2, y + i * 7, line, "tiny", GREY)));
    y += rules.length * 7 + 3;
    if (o.best) out.push(back("b_best", 2, y, `Best at ${o.target} s: ${o.best}`, "small"));
    if (o.recent.length > 0) out.push(back("b_recent", 2, y + 10, `Last: ${o.recent.join("  ")}`, "tiny", GREY));
    return out;
  }
  if (o.rows) {
    // How far off each one was, in seconds: the closest try so far and the latest one.
    out.push(back("b_cols", 2, y, "PLAYER", "tiny", DIM));
    out.push(right(back("b_cbest", 104, y, "BEST", "tiny", DIM)));
    out.push(right(back("b_clast", 146, y, "LAST TRY", "tiny", DIM)));
    // As many rows as fit on the 80 px screen.
    const shown = o.rows.slice(0, Math.floor((80 - (y + 8)) / 9));
    shown.forEach((r, i) => {
      const yy = y + 8 + i * 9;
      // Up to the BEST column.
      out.push(scroll(back(`b_name${i}`, 2, yy, r.name, "small", r.name === o.turn ? WHITE : GREY), 64));
      out.push(right(back(`b_rbest${i}`, 104, yy, r.best, "small")));
      out.push(right(back(`b_rlast${i}`, 146, yy, r.last, "small", GREY)));
    });
  }
  return out;
}

function rulesLines(target: number): string[] {
  return [
    `Start or OK: 3, 2, 1, then the clock hides.`,
    `Press Start or OK when you think`,
    `${target} s have passed.`,
    `Wheel: target. Hold OK: clear records.`,
  ];
}
