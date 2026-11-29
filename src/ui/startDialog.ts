/** Minimalist vector-style start dialog gating playback, audio, and photosensitivity flashing. */

import { DEFAULTS, TEXT_STROKE_PX } from "../config";
import { HERSHEY_CAP } from "../overlay/hershey";
import { HERSHEY_CAP_EM, layoutHershey } from "../overlay/hersheyText";
import { overlayCase } from "../overlay/overlayRenderer";

export interface StartOptions {
  audio: boolean;
  flash: boolean;
  gates: boolean;
}

export interface HersheySvgData {
  /** Combined SVG path data for all glyph strokes. */
  readonly d: string;
  readonly width: number;
  readonly height: number;
  /** Y coordinate of the text baseline inside the viewBox. */
  readonly baseline: number;
}

/** Square viewBox and optically centred equilateral play triangle for the vector play button. */
export const PLAY_VIEWBOX = 48;
export const PLAY_TRIANGLE: readonly (readonly [number, number])[] = [
  [17, 12],
  [38, 24],
  [17, 36],
];

const LABEL_PX = 27; // one size for every label in the dialog, title included
const HERSHEY_ASCENT_UNITS = 22;
const HERSHEY_DESCENT_UNITS = 7;

function parseFlag(params: URLSearchParams, name: string, dflt: boolean): boolean {
  const v = params.get(name);
  if (v === null) return dflt;
  return v === "1" || v === "true" || v === "on";
}

/** Resolves initial dialog toggles from URL query parameters, falling back to `DEFAULTS`. */
export function resolveStartOptions(params: URLSearchParams): StartOptions {
  return {
    audio: parseFlag(params, "audio", DEFAULTS.audio),
    flash: parseFlag(params, "flash", DEFAULTS.flash),
    gates: parseFlag(params, "gates", DEFAULTS.gates),
  };
}

/** Converts Hershey Simplex strokes into an SVG path with uniform baseline-aligned bounds. */
export function hersheySvg(text: string, px = LABEL_PX): HersheySvgData {
  const cap = HERSHEY_CAP_EM * px;
  const ascent = (HERSHEY_ASCENT_UNITS / HERSHEY_CAP) * cap;
  const descent = (HERSHEY_DESCENT_UNITS / HERSHEY_CAP) * cap;
  const pad = 1.5;
  const baseline = ascent + pad;
  const height = ascent + descent + 2 * pad;
  const { strokes, width: rawWidth } = layoutHershey(overlayCase(text), px, "left");
  const width = rawWidth + 2 * pad;

  const fmt = (n: number) => n.toFixed(2);
  const parts: string[] = [];
  for (const s of strokes) {
    if (s.length < 2) continue;
    const x0 = s[0] + pad;
    const y0 = s[1] + baseline;
    let cmd = `M${fmt(x0)} ${fmt(y0)}`;
    if (s.length === 2) {
      cmd += ` L${fmt(x0 + 0.01)} ${fmt(y0)}`;
    } else {
      for (let i = 2; i < s.length; i += 2) {
        cmd += ` L${fmt(s[i] + pad)} ${fmt(s[i + 1] + baseline)}`;
      }
    }
    parts.push(cmd);
  }
  return { d: parts.join(" "), width, height, baseline };
}

/** Pure state controller for the start dialog; invokes `onStart` at most once. */
export class StartDialogController {
  private state: StartOptions;
  private started = false;

  constructor(
    initial: StartOptions,
    private readonly onStart: (opts: StartOptions) => void,
  ) {
    this.state = { audio: initial.audio, flash: initial.flash, gates: initial.gates };
  }

  get options(): Readonly<StartOptions> {
    return { ...this.state };
  }

  get isStarted(): boolean {
    return this.started;
  }

  setAudio(on: boolean): void {
    if (!this.started) this.state.audio = on;
  }

  setFlash(on: boolean): void {
    if (!this.started) this.state.flash = on;
  }

  setGates(on: boolean): void {
    if (!this.started) this.state.gates = on;
  }

  play(): boolean {
    if (this.started) return false;
    this.started = true;
    this.onStart({ ...this.state });
    return true;
  }
}

function renderHersheyLabel(text: string): string {
  const { d, width, height } = hersheySvg(text);
  const w = width.toFixed(2);
  const h = height.toFixed(2);
  return (
    `<svg class="start-label" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">` +
    `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${TEXT_STROKE_PX}" stroke-linecap="square" stroke-linejoin="miter" />` +
    `</svg>` +
    `<span class="sr-only">${overlayCase(text)}</span>`
  );
}

function renderCheckbox(id: string, text: string, checked: boolean): string {
  return (
    `<label class="start-opt" for="${id}">` +
    `<input id="${id}" class="start-check-input sr-only" type="checkbox"${checked ? " checked" : ""} />` +
    `<svg class="start-check-box" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">` +
    `<rect x="0.5" y="0.5" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1" />` +
    `<polyline class="start-check-mark" points="3,7.5 6,10.5 11,4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="square" stroke-linejoin="miter" />` +
    `</svg>` +
    renderHersheyLabel(text) +
    `</label>`
  );
}

const TITLE = ["ccru", "numogram"] as const; // one line each

export class StartDialog {
  private readonly root: HTMLDivElement;
  private readonly controller: StartDialogController;

  constructor(initial: StartOptions, onStart: (opts: StartOptions) => void) {
    this.controller = new StartDialogController(initial, (opts) => {
      this.root.remove();
      onStart(opts);
    });

    const playPoints = PLAY_TRIANGLE.map(([x, y]) => `${x},${y}`).join(" ");
    const root = document.createElement("div");
    root.id = "start-dialog";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", TITLE.join(" "));
    root.innerHTML =
      `<form class="start-box">` +
      `<div class="start-title">${TITLE.map(renderHersheyLabel).join("")}</div>` +
      `<button type="submit" class="start-play" aria-label="play">` +
      `<svg class="start-play-icon" viewBox="0 0 ${PLAY_VIEWBOX} ${PLAY_VIEWBOX}" width="${PLAY_VIEWBOX}" height="${PLAY_VIEWBOX}" aria-hidden="true">` +
      `<polygon points="${playPoints}" fill="none" stroke="currentColor" stroke-width="1" stroke-linejoin="miter" vector-effect="non-scaling-stroke" />` +
      `</svg>` +
      `</button>` +
      `<div class="start-options">` +
      renderCheckbox("start-audio", "audio", initial.audio) +
      renderCheckbox("start-flash", "flashing", initial.flash) +
      renderCheckbox("start-gates", "gates", initial.gates) +
      `</div>` +
      `</form>`;

    document.body.appendChild(root);
    this.root = root;

    const form = root.querySelector<HTMLFormElement>(".start-box")!;
    const playBtn = root.querySelector<HTMLButtonElement>(".start-play")!;
    const audioInput = root.querySelector<HTMLInputElement>("#start-audio")!;
    const flashInput = root.querySelector<HTMLInputElement>("#start-flash")!;
    const gatesInput = root.querySelector<HTMLInputElement>("#start-gates")!;

    audioInput.addEventListener("change", () => {
      this.controller.setAudio(audioInput.checked);
    });
    flashInput.addEventListener("change", () => {
      this.controller.setFlash(flashInput.checked);
    });
    gatesInput.addEventListener("change", () => {
      this.controller.setGates(gatesInput.checked);
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.controller.play();
    });

    playBtn.focus();
  }
}
