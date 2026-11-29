/** Out-of-band debug / oblique instrument control panel (hidden behind ?debug=1 or Tab/`). */

import type { ShadeMode, SwarmConfig, TransportKind } from "../core/types";

export interface DebugPanelState {
  paused: boolean;
  t: number;
  seed: number;
  transport: TransportKind;
  shadeMode: ShadeMode;
  speedSpec: string;
  densityScale: number;
  gainFlicker: boolean;
  whiteFlash: boolean;
  gatesOpen: boolean;
  insightFull: boolean;
  log: boolean;
  mono: boolean;
  quantum: boolean;
  exportRes: "viewport" | "720p" | "1080p" | "1440p";
}

export interface DebugPanelCallbacks {
  onTogglePause(): void;
  onToggleAudio(): Promise<boolean>;
  onToggleGainFlicker(): boolean;
  onToggleInsight(): boolean;
  onToggleLog(): boolean;
  onToggleMono(): boolean;
  onToggleQuantum(): boolean;
  onToggleWhiteFlash(): boolean;
  onToggleGates(): boolean;
  onSeek(t: number): void;
  onConfigChange(partial: Partial<SwarmConfig> & { densityScale?: number }): void;
  onSnap(width: number, height: number): Promise<void>;
  onRecordClip(width: number, height: number): Promise<void>;
  onRecordLoop(width: number, height: number): Promise<void>;
  onAbortExport(): void;
  getViewportSize(): { width: number; height: number };
}

function resolveRes(
  preset: DebugPanelState["exportRes"],
  vp: { width: number; height: number },
): { width: number; height: number } {
  if (preset === "720p") return { width: 1280, height: 720 };
  if (preset === "1080p") return { width: 1920, height: 1080 };
  if (preset === "1440p") return { width: 2560, height: 1440 };
  return vp;
}

export class DebugPanel {
  private readonly root: HTMLDivElement;
  private readonly btnRun: HTMLButtonElement;
  private readonly btnAudio: HTMLButtonElement;
  private readonly btnFlicker: HTMLButtonElement;
  private readonly btnInsight: HTMLButtonElement;
  private readonly btnLog: HTMLButtonElement;
  private readonly btnMono: HTMLButtonElement;
  private readonly btnQuantum: HTMLButtonElement;
  private readonly btnFlash: HTMLButtonElement;
  private readonly btnGates: HTMLButtonElement;
  private readonly phaseSlider: HTMLInputElement;
  private readonly phaseVal: HTMLSpanElement;
  private readonly seedInput: HTMLInputElement;
  private readonly trnsSelect: HTMLSelectElement;
  private readonly shadeSelect: HTMLSelectElement;
  private readonly velInput: HTMLInputElement;
  private readonly densSelect: HTMLSelectElement;
  private readonly resSelect: HTMLSelectElement;
  private readonly btnSnap: HTMLButtonElement;
  private readonly btnClip: HTMLButtonElement;
  private readonly btnLoop: HTMLButtonElement;
  private readonly btnAbort: HTMLButtonElement;
  private readonly statEl: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  private visible: boolean;
  private exporting = false;

  constructor(
    initial: DebugPanelState,
    private readonly cb: DebugPanelCallbacks,
  ) {
    const params = new URLSearchParams(window.location.search);
    this.visible = params.get("debug") === "1" || params.get("debug") === "true";

    const root = document.createElement("div");
    root.id = "debug-panel";
    if (!this.visible) root.classList.add("hidden");
    root.innerHTML = `
      <div class="dbg-head">
        <span>OOB // INSTRUMENT</span>
        <span>TAB</span>
      </div>
      <div class="dbg-row">
        <label>PHASE</label>
        <input id="dbg-phase" type="range" min="0" max="0.999" step="0.001" value="${initial.t.toFixed(3)}" />
        <span id="dbg-phase-val" class="dbg-val">${initial.t.toFixed(3)}</span>
      </div>
      <div class="dbg-row">
        <label>SEED</label>
        <input id="dbg-seed" type="number" step="1" value="${initial.seed}" />
      </div>
      <div class="dbg-row">
        <label>TRNS</label>
        <select id="dbg-trns">
          <option value="tracked-curved">tracked-curved</option>
          <option value="tracked">tracked</option>
          <option value="hilbert">hilbert</option>
        </select>
      </div>
      <div class="dbg-row">
        <label>SHADE</label>
        <select id="dbg-shade">
          <option value="density">translucent density (soft)</option>
          <option value="density-crisp">translucent density (1-cell)</option>
          <option value="1bit">1-bit (silver 185)</option>
          <option value="particle">per-particle grey</option>
          <option value="particle-fly">per-particle + dim flight</option>
          <option value="1bit-fly">1-bit + dim flight</option>
          <option value="mono">field mono (140..255)</option>
          <option value="wide">field wide (48..255)</option>
        </select>
      </div>
      <div class="dbg-row">
        <label>VEL</label>
        <input id="dbg-vel" type="text" value="${initial.speedSpec}" />
      </div>
      <div class="dbg-row">
        <label>DENS</label>
        <select id="dbg-dens">
          <option value="1">1.0x (150k@720)</option>
          <option value="0.75">0.75x</option>
          <option value="0.5">0.5x</option>
          <option value="0.38">0.38x (default)</option>
          <option value="0.25">0.25x</option>
        </select>
      </div>
      <div class="dbg-row">
        <label>AUDIO</label>
        <button id="dbg-audio" class="dbg-btn" type="button">OFF</button>
      </div>
      <div class="dbg-row">
        <label>FLICKER</label>
        <button id="dbg-flicker" class="dbg-btn" type="button">${initial.gainFlicker ? "ON" : "OFF"}</button>
      </div>
      <div class="dbg-row">
        <label>INSIGHT</label>
        <button id="dbg-insight" class="dbg-btn" type="button">${initial.insightFull ? "FULL" : "STAGED"}</button>
      </div>
      <div class="dbg-row">
        <label>QUANTUM</label>
        <button id="dbg-quantum" class="dbg-btn" type="button">${initial.quantum ? "ON" : "OFF"}</button>
      </div>
      <div class="dbg-row">
        <label>LOG</label>
        <button id="dbg-log" class="dbg-btn" type="button">${initial.log ? "ON" : "OFF"}</button>
      </div>
      <div class="dbg-row">
        <label>MONO</label>
        <button id="dbg-mono" class="dbg-btn" type="button">${initial.mono ? "ON" : "OFF"}</button>
      </div>
      <div class="dbg-row">
        <label>FLASH</label>
        <button id="dbg-flash" class="dbg-btn" type="button">${initial.whiteFlash ? "ON" : "OFF"}</button>
      </div>
      <div class="dbg-row">
        <label>GATES</label>
        <button id="dbg-gates" class="dbg-btn" type="button">${initial.gatesOpen ? "ON" : "OFF"}</button>
      </div>
      <div class="dbg-row">
        <label>OUT RES</label>
        <select id="dbg-res">
          <option value="viewport">VIEWPORT</option>
          <option value="1440p">2560x1440</option>
          <option value="1080p">1920x1080</option>
          <option value="720p">1280x720</option>
        </select>
      </div>
      <div class="dbg-actions">
        <button id="dbg-run" class="dbg-btn">${initial.paused ? "RUN" : "HOLD"}</button>
        <button id="dbg-snap" class="dbg-btn">SNAP</button>
        <button id="dbg-clip" class="dbg-btn">CLIP 5s</button>
      </div>
      <div class="dbg-actions-2">
        <button id="dbg-loop" class="dbg-btn">REC 48s LOOP</button>
        <button id="dbg-abort" class="dbg-btn" disabled>ABORT</button>
      </div>
      <div id="dbg-status" class="dbg-status"></div>
      <div id="dbg-stat" class="dbg-stat"></div>
    `;
    document.body.appendChild(root);
    this.root = root;

    this.btnRun = root.querySelector("#dbg-run")!;
    this.btnAudio = root.querySelector("#dbg-audio")!;
    this.btnFlicker = root.querySelector("#dbg-flicker")!;
    this.btnInsight = root.querySelector("#dbg-insight")!;
    this.btnLog = root.querySelector("#dbg-log")!;
    this.btnMono = root.querySelector("#dbg-mono")!;
    this.btnQuantum = root.querySelector("#dbg-quantum")!;
    this.btnFlash = root.querySelector("#dbg-flash")!;
    this.btnGates = root.querySelector("#dbg-gates")!;
    this.phaseSlider = root.querySelector("#dbg-phase")!;
    this.phaseVal = root.querySelector("#dbg-phase-val")!;
    this.seedInput = root.querySelector("#dbg-seed")!;
    this.trnsSelect = root.querySelector("#dbg-trns")!;
    this.shadeSelect = root.querySelector("#dbg-shade")!;
    this.velInput = root.querySelector("#dbg-vel")!;
    this.densSelect = root.querySelector("#dbg-dens")!;
    this.resSelect = root.querySelector("#dbg-res")!;
    this.btnSnap = root.querySelector("#dbg-snap")!;
    this.btnClip = root.querySelector("#dbg-clip")!;
    this.btnLoop = root.querySelector("#dbg-loop")!;
    this.btnAbort = root.querySelector("#dbg-abort")!;
    this.statEl = root.querySelector("#dbg-stat")!;
    this.statusEl = root.querySelector("#dbg-status")!;

    this.trnsSelect.value = initial.transport;
    this.shadeSelect.value = initial.shadeMode;
    this.densSelect.value = String(initial.densityScale);
    this.resSelect.value = initial.exportRes;

    this.btnRun.addEventListener("click", () => this.cb.onTogglePause());
    this.btnAudio.addEventListener("click", () => {
      void this.cb.onToggleAudio().then((on) => this.setAudioActive(on));
    });
    this.btnFlicker.addEventListener("click", () => {
      this.setGainFlicker(this.cb.onToggleGainFlicker());
    });
    this.btnInsight.addEventListener("click", () => {
      this.btnInsight.textContent = this.cb.onToggleInsight() ? "FULL" : "STAGED";
    });
    this.btnQuantum.addEventListener("click", () => {
      this.btnQuantum.textContent = this.cb.onToggleQuantum() ? "ON" : "OFF";
    });
    this.btnMono.addEventListener("click", () => {
      this.btnMono.textContent = this.cb.onToggleMono() ? "ON" : "OFF";
    });
    this.btnLog.addEventListener("click", () => {
      this.btnLog.textContent = this.cb.onToggleLog() ? "ON" : "OFF";
    });
    this.btnFlash.addEventListener("click", () => {
      this.btnFlash.textContent = this.cb.onToggleWhiteFlash() ? "ON" : "OFF";
    });
    this.btnGates.addEventListener("click", () => {
      this.btnGates.textContent = this.cb.onToggleGates() ? "ON" : "OFF";
    });
    this.phaseSlider.addEventListener("input", () => {
      const v = Number(this.phaseSlider.value);
      this.phaseVal.textContent = v.toFixed(3);
      this.cb.onSeek(v);
    });
    this.seedInput.addEventListener("change", () => {
      const s = Math.trunc(Number(this.seedInput.value) || 0);
      this.cb.onConfigChange({ seed: s });
    });
    this.trnsSelect.addEventListener("change", () => {
      this.cb.onConfigChange({
        transport: this.trnsSelect.value as TransportKind,
      });
    });
    this.shadeSelect.addEventListener("change", () => {
      this.cb.onConfigChange({
        shadeMode: this.shadeSelect.value as ShadeMode,
      });
    });
    this.velInput.addEventListener("change", () => {
      this.cb.onConfigChange({ speedSpec: this.velInput.value.trim() || "0.1:0.4" });
    });
    this.densSelect.addEventListener("change", () => {
      this.cb.onConfigChange({ densityScale: Number(this.densSelect.value) || 1 });
    });

    const runExport = async (fn: (w: number, h: number) => Promise<void>) => {
      if (this.exporting) return;
      this.setExporting(true);
      try {
        const { width, height } = resolveRes(
          this.resSelect.value as DebugPanelState["exportRes"],
          this.cb.getViewportSize(),
        );
        await fn(width, height);
        this.setStatus("DONE");
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          this.setStatus("ABORTED");
        } else {
          this.setStatus(`ERR: ${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        this.setExporting(false);
      }
    };

    this.btnSnap.addEventListener("click", () => runExport(this.cb.onSnap));
    this.btnClip.addEventListener("click", () => runExport(this.cb.onRecordClip));
    this.btnLoop.addEventListener("click", () => runExport(this.cb.onRecordLoop));
    this.btnAbort.addEventListener("click", () => this.cb.onAbortExport());

    window.addEventListener("keydown", (e) => {
      if (e.key === "Tab" || e.key === "`") {
        e.preventDefault();
        this.setVisible(!this.visible);
      } else if (e.key === "Escape" && this.visible) {
        this.setVisible(false);
      }
    });
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.classList.toggle("hidden", !v);
  }

  private setExporting(active: boolean): void {
    this.exporting = active;
    this.btnSnap.disabled = active;
    this.btnClip.disabled = active;
    this.btnLoop.disabled = active;
    this.btnAbort.disabled = !active;
  }

  setPaused(paused: boolean): void {
    this.btnRun.textContent = paused ? "RUN" : "HOLD";
  }

  /** Reflect the log's state (toggled elsewhere, e.g. the L key) on its button. */
  setLog(on: boolean): void {
    this.btnLog.textContent = on ? "ON" : "OFF";
  }

  setAudioActive(active: boolean): void {
    this.btnAudio.textContent = active ? "ON (140 BPM)" : "OFF";
  }

  setGainFlicker(on: boolean): void {
    this.btnFlicker.textContent = on ? "ON" : "OFF";
  }

  setStatus(msg: string): void {
    this.statusEl.textContent = msg;
  }

  updatePerf(info: {
    t: number;
    fps: number;
    frameMs: number;
    gw: number;
    gh: number;
    particles: number;
    adapter: string;
    visible?: number;
    flying?: number;
    parked?: number;
    diag?: { tgtNeg: number; lost: number; oob: number; darkTgt: number };
  }): void {
    if (!this.visible) return;
    if (document.activeElement !== this.phaseSlider) {
      this.phaseSlider.value = info.t.toFixed(3);
      this.phaseVal.textContent = info.t.toFixed(3);
    }
    const telLine =
      info.visible !== undefined
        ? `\nVIS  ${info.visible}  FLY ${info.flying ?? 0}  PRK ${info.parked ?? 0}`
        : "";
    const diagLine = info.diag
      ? `\nNEG  ${info.diag.tgtNeg}  LST ${info.diag.lost}  OOB ${info.diag.oob}  DRK ${info.diag.darkTgt}`
      : "";
    this.statEl.textContent =
      `FPS  ${info.fps.toFixed(1)}   STEP ${info.frameMs.toFixed(1)}ms\n` +
      `GRID ${info.gw}x${info.gh}   PTCL ${info.particles}` +
      telLine +
      diagLine +
      `\nGPU  ${info.adapter.slice(0, 34)}`;
  }
}
