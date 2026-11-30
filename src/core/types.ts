import type { ExitName } from "./exit";

export type Vec2 = [number, number];
export type RGB = [number, number, number];

export interface AffineOp {
  readonly kind: "affine";
  readonly m00: number;
  readonly m01: number;
  readonly m10: number;
  readonly m11: number;
  readonly tx: number;
  readonly ty: number;
}

export type XfOp =
  | AffineOp
  | {
      readonly kind: "fish";
      readonly cx: number;
      readonly cy: number;
      readonly qx: number;
      readonly qy: number;
      readonly s: number;
      readonly lam: number; // Infinity => linear identity around c
    };

export type TextAnchor = "left" | "middle" | "centre" | "right";
export const TEXT_ROLES = ["zone", "gate", "demon", "mesh", "epithet", "region", "counter"] as const;
export type TextRole = (typeof TEXT_ROLES)[number];

export interface TextOp {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly alpha: number;
  readonly anchor: TextAnchor;
  readonly halo: boolean;
  readonly role?: TextRole;
}

export interface ZoneAnchor {
  readonly zone: number;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly alpha: number;
  readonly diveTarget?: boolean;
  /** The one active zone (outside startup): its reticle is always shown, whatever the overlay's state. */
  readonly active?: boolean;
  readonly lockLevel?: number;
  readonly activeLevel?: number;
  readonly chamberX?: number;
  readonly chamberY?: number;
  readonly chamberR?: number;
}

export interface SproutAnchor {
  readonly zone: number;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly alpha: number;
}

export interface WholeDraw {
  readonly ops: readonly XfOp[];
  readonly alpha: number;
  readonly sigma: number;
  readonly detail: number;
  readonly suppress: number | null;
  readonly dominantIdx: number;
  readonly crossingIdx: number;
  readonly crossingEnv: number;
  readonly crossingProg: number;
  readonly crossingSyzygetic: boolean;
  readonly crossingPair: readonly [number, number];
  readonly flareCurrentIdx: number;
  readonly flareEnv: number;
  /** Per-syzygy crisis weight of each current (the current into each crisis zone flares). */
  readonly currentFlare: readonly number[];
  /** Thick current arrows' fade-up over the segment (0 for miniatures and the dive child). */
  readonly currentFade: number;
  readonly dialSpins: readonly number[];
  readonly zoneLums: readonly number[];
  readonly zoneScreenR: readonly number[];
}

export interface SproutDraw {
  readonly wholeIndex: number;
  readonly zone: number;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly screenR: number;
  readonly angle: number;
  readonly alpha: number;
  readonly pop: number;
  readonly detail: boolean;
  readonly stemOriginX: number;
  readonly stemOriginY: number;
  readonly stemCtrlX: number;
  readonly stemCtrlY: number;
  readonly stemEndX: number;
  readonly stemEndY: number;
  readonly stemGrow: number;
}

export interface DustDot {
  readonly x: number;
  readonly y: number;
  readonly alpha: number;
}

export interface GraphEdgeOverlay {
  readonly kind: "syzygy" | "current";
  readonly zones: readonly number[];
  readonly pts: readonly Vec2[];
  readonly alpha: number;
  /** A confident wrong hypothesis the analysis draws (and later withdraws). */
  readonly hypothesis?: boolean;
}

export interface TargetPull {
  readonly x: number;
  readonly y: number;
  readonly strength: number;
}

export interface WormholeFlow {
  /** "dive": singularity pinch / punch-through. "carry": rigidly carry the swarm with the geometry. */
  readonly kind: "dive" | "carry";
  readonly x: number;
  readonly y: number;
  /** Previous frame's singularity centre (chamber space): the flow maps prev -> (x, y) exactly. */
  readonly prevX: number;
  readonly prevY: number;
  readonly zoomRatio: number;
  readonly rotDelta: number;
}

/** The material a world is made of: one per zone environment, crossfaded across each dive (see regime.ts). */
export interface Regime {
  /** Swarm whorl multiplier; the sign is the handedness of the flight curl. */
  readonly whorl: number;
  /** Swarm stride multiplier (flight speed). */
  readonly speed: number;
  /** Crisis suction multiplier (<= 1: TRACK_R is the ceiling). */
  readonly pull: number;
  /** Crisis branch-length multiplier (how far the recursive crown sprawls). */
  readonly spread: number;
  /** Quantum superposition smear multiplier (higher = hazier unobserved swarm). */
  readonly smear: number;
  /** Quantum shot-noise photon multiplier (lower = grainier black snow in dim areas). */
  readonly shot: number;
  /** Background non-crisis sprout abundance multiplier (0 = barren, higher = denser). */
  readonly sprouts: number;
  /** Black snow: 0 = particles emit light, 1 = they absorb it from a grey ground. */
  readonly snow: number;
  /** Camera closeness: scene zoom multiplier (higher = the walls press in). */
  readonly close: number;
  /** Kick-pump visual gain and swarm perturbation intensity multiplier (0 = calm, higher = harder thump). */
  readonly pump: number;
}

/** Camera roll servo state (radians): physical roll, the servo's square-up goal, engagement 0..1. */
export interface RollState {
  readonly angle: number;
  readonly target: number;
  readonly servo: number;
}

/** One world of the loop: a dive of the Time-Circuit route (see SEGMENTS in config.ts). */
export interface Segment {
  /** Length in beats, ending in its dive. */
  readonly beats: number;
  /** What the analysis has worked out: 0 detect, 1 + topology, 2 + lore. */
  readonly insight: 0 | 1 | 2;
}

/** Per-zone rhythmic subtraction profile (set in each zone's part, src/score/zones). */
export interface GrooveProfile {
  /** Drone behaviour in this zone: builds over the phrase, holds at the low dark floor growl, or off. */
  readonly drone: "build" | "floor" | "off";
  /** Kick presence: straight 4-on-the-floor, dropped out mid-world (none), or 4/4 signal dropouts. */
  readonly kick: "four" | "none" | "dropout";
  /** Bass treatment of the main pattern: full, dark (extra low-passed), muted, or signal dropouts. */
  readonly bass: "full" | "dark" | "mute" | "dropout";
  /** Whether the sparse skittering closed hi-hat plays in this zone. */
  readonly chh: boolean;
  /** Whether the snare plays in this zone (after SNARE_ENTRY_BARS). */
  readonly snare: boolean;
  /** Polymetric micro-percussion voice (cycle in sixteenths + timbre), or null when subtracted. */
  readonly micro: null | { readonly cycle: number; readonly kind: "rim" | "clave" | "tom" };
  /** Whether the sparse dark dub stab plays in this zone. */
  readonly chord: boolean;
  /** Whether the instrument's metronome (tick on each bar's downbeat, tock on the rest) keeps the beat here. */
  readonly metronome?: boolean;
  /** Scales the whole bass envelope (note length, release, filter pluck): below 1 = tighter, more clipped. */
  readonly bassGate?: number;
}

/** A zone's environment: what the world entered through it is made of and sounds like. */
export interface ZoneEnv {
  /**
   * The world's fundamental: semitones from the drone's pitch (`DRONE_SEMITONES`). The drone, the bass
   * and the entry voices sound it; it retunes on the landing.
   */
  readonly root: number;
  /**
   * The zone's leitmotif, chimed in the lab when the zone is announced. By principle it sounds the
   * root (the chime's pitch, `STAB_SEMITONES`, shares the drone's pitch class); nothing enforces it.
   */
  readonly motif: readonly MotifNote[];
  /** Its stage cant (radians): the orientation the world rests at, and the roll servo's horizontal. */
  readonly stage: number;
  /** The swarm's material (crossfaded across each dive, see regime.ts). */
  readonly regime: Regime;
  /** The world's acoustic space (switched on the landing cut). */
  readonly acoustic: Acoustic;
  /** Per-zone rhythmic subtraction profile (which rhythm layers play in this world). */
  readonly groove: GrooveProfile;
  /** The sound that announces and inhabits the world, if any. */
  readonly voice?: EntryVoice;
  /** How the zone colours the non-diegetic rhythm track (its own FX chain); the world's acoustic if absent. */
  readonly techno?: Acoustic;
  /**
   * What the analysis cannot read in this world: gate labels, rite traces, or (`analysis`) everything
   * but its own current and its own reticle (not even the next zone's active reticle).
   */
  readonly blind?: readonly ("gates" | "rites" | "analysis")[];
  /** The transition scene its world leaves by (`EXITS` in exit.ts); the dive if absent. */
  readonly exit?: ExitName;
}

/** One note of a motif: semitones from the chime's pitch, onset in beats from the announcement, velocity in (0, 1]. */
export interface MotifNote {
  readonly semis: number;
  readonly at: number;
  readonly vel: number;
}

/** A sound that announces and inhabits the world entered through a given zone. */
export type EntryVoice = "sweep" | "whale" | "arp" | "deep" | "breath" | "buzz" | "eye" | "reese" | "core" | "void";

/** A world's acoustic space. */
export interface Acoustic {
  /** Reverb decay to -60 dB (s). */
  readonly roomSeconds: number;
  /** Reverb tail damping in [0, 1): higher = darker. */
  readonly roomDamp: number;
  /** Reverb send level. */
  readonly roomMix: number;
  /** Dub echo time (beats; whole sixteenths). */
  readonly echoBeats: number;
  /** Echo regeneration in [0, 1): higher = longer tail. */
  readonly echoFeedback: number;
  /** Lowpass inside the echo loop: each repeat darker. */
  readonly echoToneHz: number;
  /** The world's air band: highpass floor and lowpass ceiling on the whole mix. */
  readonly lowCutHz: number;
  readonly highCutHz: number;
  /** Slow pitch-wobble (modulated delay) on the whole mix in [0, 1]: 0 = none, 1 = seasick. */
  readonly wobble: number;
}

export interface SceneFrame {
  readonly t: number;
  readonly frameIdx: number;
  readonly aspect: number;
  readonly flicker: number;
  readonly signalGain: number;
  /** Kick-locked swarm perturbation impulse on kick onset frames (0 outside kick frames or with flicker off). */
  readonly kickImpulse: number;
  readonly bootReveal: number;
  readonly turbulence: number;
  readonly regime: Regime;
  /** Display blur from focus hunting (Gaussian sigma, cells; 0 = sharp). */
  readonly defocus: number;
  /** Black snow ground level this frame (darkens into the crisis). */
  readonly snowGround: number;
  readonly roll: RollState;
  /** Analysis insight stage (INSIGHT_STAGES): 0 detect, 1 topology, 2 lore. */
  readonly insight: number;
  readonly inBoot: boolean;
  readonly targetPull: TargetPull | null;
  readonly wormhole: WormholeFlow | null;
  /** Post-landing tracking acquisition front (chamber space): priority only inside radius r. */
  readonly acquire: {
    readonly x: number;
    readonly y: number;
    readonly r: number;
    /** Lagged radius inside which forms have taken shape: zone reticles appear only within it. */
    readonly formed: number;
    readonly soft: number;
    /** Tracking strength inside the front (0 -> 1 over the emergence ramp). */
    readonly gain: number;
    /** `gain` lagged by ACQUIRE_FORM_LAG_BEATS: zone reticles follow it. */
    readonly formedGain: number;
  } | null;
  /** While tracking is acquired after landing: idle particles wait here (chamber space) to fountain out. */
  readonly fountain: Vec2 | null;
  /** On the landing frame: where the live tracker moves to (the exit zone, holding the mass); momentum kept. */
  readonly kalmanReset: Vec2 | null;
  readonly cameraOp: AffineOp;
  readonly cameraInv: AffineOp;
  readonly copies: number;
  readonly dust: readonly DustDot[];
  readonly wholes: readonly WholeDraw[];
  readonly sprouts: readonly SproutDraw[];
  readonly zoneAnchors: readonly ZoneAnchor[];
  readonly sproutAnchors: readonly SproutAnchor[];
  readonly graphEdges: readonly GraphEdgeOverlay[];
  /** A crossing demon's rite, traced (screen space) up to `progress` (lore stage only). */
  readonly rite: { readonly pts: readonly Vec2[]; readonly progress: number } | null;
  readonly texts: readonly TextOp[];
  /** The planner's destination for the current world (live itinerary with a planner; else null). */
  readonly seek: number | null;
  /** The zone this world dives into next (the steered target live, the lore's otherwise). */
  readonly next: number;
  /** The zone of the world playing (its environment: regime, acoustic, intercepts). */
  readonly world: number;
  /** The only zones whose reticles the analysis may draw, the active one included (null = all). */
  readonly sees: readonly number[] | null;
}

export interface Scene {
  readonly id: string;
  buildFrame(
    t: number,
    frameIdx: number,
    aspect: number,
    loopCount?: number,
    coldBoot?: boolean,
    relockSec?: number,
    relockNonce?: number,
    trackedCentroid?: Vec2,
  ): SceneFrame;
}

export type TransportKind = "tracked-curved" | "tracked" | "hilbert";
export type ShadeMode =
  | "density"
  | "density-crisp"
  | "1bit"
  | "particle"
  | "particle-fly"
  | "1bit-fly"
  | "mono"
  | "wide";

export interface SwarmConfig {
  seed: number;
  transport: TransportKind;
  speedSpec: string; // e.g. "0.1:0.4" or "0.2"
  shadeMode?: ShadeMode;
  vMax?: number;
  vMin?: number;
  ease?: number;
  jitter?: number;
  whorl?: number;
}

export interface ZoneMeasurement {
  readonly anchor: ZoneAnchor;
  readonly resolved: number;
  readonly coverage: number;
  readonly flying: number;
}

export interface SwarmTelemetry {
  readonly total: number;
  readonly visible: number;
  readonly flying: number;
  readonly parked: number;
  readonly flux: number;
  readonly zones: readonly ZoneMeasurement[];
  readonly centroid?: Vec2;
  readonly seq?: number;
  readonly diag?: {
    readonly tgtNeg: number;
    readonly lost: number;
    readonly oob: number;
    readonly darkTgt: number;
  };
}

export interface SwarmEngine {
  readonly backend: "webgpu" | "cpu";
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly particleCount: number;
  reset(config: SwarmConfig): void;
  dispose(): void;
}
