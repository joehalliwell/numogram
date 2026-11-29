/**
 * Every tuning knob of the piece, in one place. Structural data (lore tables, Hershey glyphs,
 * reference geometry, GPU buffer sizes) stays with the code that owns it.
 *
 * Comments say what a knob does, never what it is currently set to.
 * WGSL cannot import this: `CHAMBER_OVERSCAN` is mirrored in `scene.wgsl` (guarded by wgsl.test.ts).
 */

import { TEXT_ROLES, type Segment, type TextRole, type ZoneEnv } from "./core/types";

// ── Loop & pacing ────────────────────────────────────────────────────────────────────────────
export const BPM = 144; // tempo shared by the visual clock and the audio synth
export const FPS = 30; // simulation and export frame rate
export const CROSSING_PHASES = 9; // number of demon/mesh crossing windows per loop
export const PHRASE_BEATS = 32; // length of the 8-bar macro cycle each dive closes
export const DIVE_BEATS = 1; // length of the wormhole dive that ends each segment
export const BOOT_BEATS = 16; // cold-boot ramp length on the global clock (beats; whole bars)
export const BOOT_SECONDS = (BOOT_BEATS * 60) / BPM; // cold-boot duration derived from BOOT_BEATS at BPM (s)
export const SHOCK_SECONDS = 4.5; // length of the chamber-shock re-lock envelope (s)

// ── Segments: the loop's slots, one 8-bar world each ─────────────────────────────────────────
// beats: one 8-bar phrase each; insight: what the analysis has worked out (0 = detect, 1 = +
// topology with one wrong chord, 2 = + lore; used when insight is staged, see DEFAULTS.insightFull).
// What a world is made of, sounds like and how it is canted comes from the zone it lands in, not
// from its slot.
export const SEGMENTS: readonly Segment[] = [
  { beats: PHRASE_BEATS, insight: 0 },
  { beats: PHRASE_BEATS, insight: 1 },
  { beats: PHRASE_BEATS, insight: 2 },
];

/**
 * Each zone's stage cant (radians): the world entered through it rests at this orientation, and
 * the roll servo treats it as that world's horizontal (it squares the camera to the stage, not to
 * the screen). One per zone, all different.
 */
export const ZONE_STAGE_ANGLES: readonly number[] = [1.15, 0.0, -1.05, 0.6, -1.7, -0.4, 1.85, 2.72, -2.3, 2.95];

// ── Zone environments: the world entered through each zone (lore in .plex/lore/) ─────────────
// regime: the swarm's material (whorl: flight curl multiplier, sign = handedness; speed: flight
// stride multiplier; pull: crisis suction multiplier, <= 1 as TRACK_R is the ceiling; spread:
// crisis branch length; smear: superposition spread multiplier; shot: shot-noise photon multiplier;
// sprouts: background sprout abundance; pump: kick-pump gain & swarm perturbation intensity;
// snow: 0 emits light, 1 is black snow, particles absorbing from a grey ground; close: scene zoom
// multiplier, higher = the walls press in);
// acoustic: how it sounds (see `Acoustic`); groove: which score layers play in this world
// (differentiation by subtraction); voice: its entry voice.
export const ZONES: Readonly<Record<number, ZoneEnv>> = {
  // 1: viscous, heavy curl; a damp, dark, low-ceilinged chamber with a thick dub tail; noise sweep
  1: {
    regime: { whorl: 1.25, speed: 0.8, pull: 1.0, spread: 1.0, smear: 1.0, shot: 1.0, sprouts: 1.0, pump: 0.7, snow: 0, close: 1 },
    acoustic: { roomSeconds: 2.2, roomDamp: 0.75, roomMix: 0.22, echoBeats: 0.75, echoFeedback: 0.55, echoToneHz: 1100, lowCutHz: 25, highCutHz: 6500, wobble: 0 },
    groove: { drone: "build", kick: "four", bass: "full", chh: true, snare: true, micro: { cycle: 5, kind: "rim" }, chord: true },
    voice: "sweep",
  },
  // 7: counter-handed, frantic, tight crown; a small bright box, thin floor, quick slapback; a whale call
  7: {
    regime: { whorl: -2.0, speed: 2.0, pull: 0.6, spread: 0.7, smear: 0.4, shot: 1.5, sprouts: 0.9, pump: 1.2, snow: 0, close: 1 },
    acoustic: { roomSeconds: 0.6, roomDamp: 0.15, roomMix: 0.14, echoBeats: 0.25, echoFeedback: 0.35, echoToneHz: 3600, lowCutHz: 70, highCutHz: 17000, wobble: 0 },
    groove: { drone: "off", kick: "four", bass: "full", chh: true, snare: true, micro: { cycle: 5, kind: "rim" }, chord: false },
    voice: "whale",
  },
  // 5: near-ballistic, slow, sprawling crown; a vast open hall, long wide echo; crystalline arp
  5: {
    regime: { whorl: 0.2, speed: 0.45, pull: 1.0, spread: 1.45, smear: 0.7, shot: 1.9, sprouts: 1.5, pump: 0.65, snow: 0, close: 1 },
    acoustic: { roomSeconds: 5.0, roomDamp: 0.45, roomMix: 0.3, echoBeats: 1.5, echoFeedback: 0.62, echoToneHz: 1800, lowCutHz: 20, highCutHz: 11000, wobble: 0 },
    groove: { drone: "build", kick: "four", bass: "full", chh: true, snare: true, micro: null, chord: true },
    voice: "arp",
  },
  // 2: air: mist, vaporization and hazing (the hydrocycle's cloud-building), winged totems, Venus's
  // atmosphere. A light drifting hazy swarm; thin bright air, high ceiling, no floor weight, faint
  // drift; a breathy string top breathing in and out over a spacious groove
  2: {
    regime: { whorl: 0.6, speed: 1.25, pull: 0.55, spread: 1.25, smear: 2.2, shot: 0.65, sprouts: 1.1, pump: 0.25, snow: 0, close: 1 },
    acoustic: { roomSeconds: 3.5, roomDamp: 0.2, roomMix: 0.3, echoBeats: 0.75, echoFeedback: 0.45, echoToneHz: 4500, lowCutHz: 120, highCutHz: 18000, wobble: 0.15 },
    groove: { drone: "off", kick: "four", bass: "dark", chh: true, snare: false, micro: null, chord: true },
    voice: "breath",
  },
  // 3: the Warp, first zone: swirling nebulae, alien pattern, xenosignal; 'zx', the "buzz-cutter",
  // a "swarming insectoid reversion within mammalian vocality". A fast, tight-curling swarm; a dark
  // swirling room with a feeding-back dub echo; odd-cycle metallic rims and buzz
  3: {
    regime: { whorl: 2.6, speed: 2.1, pull: 0.8, spread: 0.9, smear: 0.55, shot: 1.3, sprouts: 0.85, pump: 1.15, snow: 0, close: 1 },
    acoustic: { roomSeconds: 2.8, roomDamp: 0.6, roomMix: 0.25, echoBeats: 0.5, echoFeedback: 0.6, echoToneHz: 1400, lowCutHz: 40, highCutHz: 7000, wobble: 0.35 },
    groove: { drone: "build", kick: "four", bass: "full", chh: true, snare: true, micro: { cycle: 7, kind: "clave" }, chord: false },
    voice: "buzz",
  },
  // 6: the Warp's other zone: "the dead eye of the cyclone", turbular erosion, "gnostic death",
  // event horizon, shocking disappearances; 'tch'. Sharp, cold counter-vortex (6+3 Warp spin) with
  // the 4/4 storm pulsing behind the event horizon (score chain) under a bone-dry sinking sub and 'tch'
  6: {
    regime: { whorl: -1.6, speed: 0.9, pull: 0.75, spread: 0.65, smear: 0.45, shot: 1.4, sprouts: 0.25, pump: 0.45, snow: 0, close: 1 },
    acoustic: { roomSeconds: 0.4, roomDamp: 0.9, roomMix: 0.05, echoBeats: 2.0, echoFeedback: 0.3, echoToneHz: 800, lowCutHz: 30, highCutHz: 3000, wobble: 0 },
    score: { roomSeconds: 4.5, roomDamp: 0.8, roomMix: 0.45, echoBeats: 1.5, echoFeedback: 0.35, echoToneHz: 700, lowCutHz: 110, highCutHz: 900, wobble: 0.1 },
    groove: { drone: "floor", kick: "four", bass: "dark", chh: false, snare: false, micro: { cycle: 7, kind: "clave" }, chord: false },
    voice: "eye",
  },
  // 4: Mars and the volcanic jungles of the Tak Nma; riverine flow, delta-phase terminal deliria,
  // malarial nightmares, red-out, rabid predators; "the 'four-four beats' of rigidly metric
  // dance-music". A razor-sharp, counter-handed, predatory swarm; a hot humid room with heat-haze
  // wobble; the beat hard, tight and dry (its own score acoustic); single-note beating Reese pulse
  4: {
    regime: { whorl: -1.4, speed: 1.7, pull: 1.0, spread: 1.1, smear: 0.35, shot: 1.8, sprouts: 1.6, pump: 1.3, snow: 0, close: 1 },
    acoustic: { roomSeconds: 2.5, roomDamp: 0.7, roomMix: 0.25, echoBeats: 0.75, echoFeedback: 0.5, echoToneHz: 1500, lowCutHz: 30, highCutHz: 8000, wobble: 0.25 },
    score: { roomSeconds: 0.6, roomDamp: 0.5, roomMix: 0.08, echoBeats: 0.5, echoFeedback: 0.2, echoToneHz: 3000, lowCutHz: 25, highCutHz: 16000, wobble: 0 },
    groove: { drone: "off", kick: "four", bass: "full", chh: true, snare: true, micro: null, chord: false, bassGate: 0.45 },
    voice: "reese",
  },
  // 9: the Plex, the bottom of everything: the "Cthellloid metallic ocean of the earth's iron core",
  // the City of the Worms, the Old Ones, the deep past; 'tn', vocal nullity. Loops on itself (Gt-45).
  // It "initiates and envelops the Ninth-Phase of Pandemonium" (512 impulse-entities): a compact swarm
  // pulled in to the core but churning like molten metal and teeming with impulses; a metallic ringing
  // room, dark dub echo; plaintive metal tone & strikes, a nine-sixteenth rim cycle looping on itself
  9: {
    regime: { whorl: -1.8, speed: 1.3, pull: 1.0, spread: 0.65, smear: 0.3, shot: 2.0, sprouts: 1.4, pump: 1.4, snow: 0, close: 1 },
    acoustic: { roomSeconds: 4.0, roomDamp: 0.35, roomMix: 0.35, echoBeats: 1.0, echoFeedback: 0.55, echoToneHz: 900, lowCutHz: 25, highCutHz: 5000, wobble: 0.2 },
    groove: { drone: "off", kick: "four", bass: "full", chh: true, snare: true, micro: { cycle: 9, kind: "rim" }, chord: false },
    voice: "core",
  },
  // 0: the Plex's void: "flatline and loss of signal", "black snow", 'eiaoung', "the silent whisper
  // of the ulterior depths"; no populations. A barren, motionless, heavy black-snow swarm; dead dry
  // air; flatline silence mid-world (only black-snow hiss and landing/launch accents)
  0: {
    regime: { whorl: 0.0, speed: 0.3, pull: 0.1, spread: 1.2, smear: 0.8, shot: 0.9, sprouts: 0.6, pump: 0.0, snow: 1, close: 2.0 },
    acoustic: { roomSeconds: 0.3, roomDamp: 0.95, roomMix: 0.02, echoBeats: 2.0, echoFeedback: 0.2, echoToneHz: 600, lowCutHz: 60, highCutHz: 9000, wobble: 0 },
    score: { roomSeconds: 5.5, roomDamp: 0.85, roomMix: 0.5, echoBeats: 2.0, echoFeedback: 0.4, echoToneHz: 500, lowCutHz: 380, highCutHz: 1400, wobble: 0.3 },
    groove: { drone: "floor", kick: "none", bass: "mute", chh: false, snare: false, micro: null, chord: false, metronome: true },
    voice: "void",
    blind: ["gates", "rites", "analysis"], // loss of signal: the analysis reads nothing but the way out
    straight: true, // its one way out (its only link) is a straight drop: no spin
  },
  // 8: underwater, the drowned cities of the Mu Nma and the deep sea; 'mnm', the subvocal hum.
  // Heavy, silky, slow, barely curling mass; everything muffled under a low ceiling in a long dark
  // room, the whole mix wobbling; muffled woody toms, hum, bubbles and hydrophone sonar pings
  8: {
    regime: { whorl: 0.35, speed: 0.25, pull: 0.5, spread: 1.15, smear: 1.35, shot: 2.2, sprouts: 1.25, pump: 0.35, snow: 0, close: 1 },
    acoustic: { roomSeconds: 6.0, roomDamp: 0.88, roomMix: 0.38, echoBeats: 1.0, echoFeedback: 0.5, echoToneHz: 600, lowCutHz: 20, highCutHz: 1300, wobble: 0.7 },
    groove: { drone: "build", kick: "four", bass: "dark", chh: false, snare: true, micro: { cycle: 5, kind: "tom" }, chord: false },
    voice: "deep",
  },
};
/** The environment of the world entered through `zone`. */
export const envOf = (zone: number): ZoneEnv => {
  const env = ZONES[zone];
  if (!env) throw new Error(`no environment for zone ${zone}`);
  return env;
};
/** How `zone` colours the non-diegetic rhythm track: its own score acoustic, or its world's. */
export const scoreAcousticOf = (zone: number) => envOf(zone).score ?? envOf(zone).acoustic;
// Derived from SEGMENTS (never edit these directly)
export const SEG_BEATS: readonly number[] = SEGMENTS.map((s) => s.beats);
export const LOOP_BEATS = SEG_BEATS.reduce((a, b) => a + b, 0);
export const LOOP_SECONDS = (LOOP_BEATS * 60) / BPM;
export const LOOP_FRAMES = LOOP_SECONDS * FPS; // must be a whole number for a seamless loop (audio.test.ts)
/** Segment starts as loop phase, plus a closing 1. */
export const SEG_BOUNDS: readonly number[] = SEG_BEATS.reduce<number[]>(
  (acc, b) => [...acc, acc[acc.length - 1] + b],
  [0],
).map((beats) => beats / LOOP_BEATS); // integer beats / LOOP_BEATS: exact, and the last is exactly 1
/** Fraction of each segment spent resting before its dive launches. */
export const SEG_HOLDS: readonly number[] = SEG_BEATS.map((b) => (b - DIVE_BEATS) / b);
export const INSIGHT_STAGES: readonly (0 | 1 | 2)[] = SEGMENTS.map((s) => s.insight);
export const REGIME_SETTLE_BEATS = 2.0; // how long after landing the crossfade to the new regime ends
// Confident wrong chords the topology insight stage may draw: pairs summing to ten, not nine.
export const INSIGHT_WRONG_CHORDS = [
  [1, 9],
  [2, 8],
  [3, 7],
  [4, 6],
] as const;

// ── Stage & sprouting cadences (whole cycles per loop, so the loop closes) ───────────────────
export const SPROUT_SLOT_CYCLES = [3, 4, 5] as const; // sprout slot lifecycles per loop
export const SPROUT_BUD_CYCLES = [5, 7] as const; // secondary bud lifecycles per loop
// Crisis recursion cadences per generation: long-lived, so the crown never strobes.
export const CRISIS_SLOT_CYCLES = [4, 5, 6, 4, 5, 6, 7] as const;
export const CRISIS_GEN2_CYCLES = [5, 7] as const;
export const CRISIS_GEN3_CYCLES = [5, 7] as const;
export const CRISIS_GEN4_CYCLES = [7] as const;

// ── Landing, emergence & acquisition (beats after landing unless noted) ──────────────────────
export const EXPAND_START = 0.5; // when the diagram starts to unfurl out of the singularity...
export const EXPAND_BEATS = 2.5; // ...and when it is fully open
export const EXPAND_FROM = 0.35; // diagram scale at the instant of landing (partly open, never a point)
export const ACQUIRE_START = 1.0; // when the tracking-acquisition front starts to spread...
export const ACQUIRE_FORM_LAG_BEATS = 0.75; // ...how long after the front a zone's reticle appears
export const ACQUIRE_BEATS = 4.0; // how long the front takes to cover the diagram
export const ACQUIRE_SOFT = 0.06; // softness of the front's edge (layout units)
export const ACQUIRE_RAMP_START = 0.0; // when tracking strength starts to fade in (eased out)...
export const ACQUIRE_RAMP_BEATS = 2.0; // ...and how long it takes to reach full
export const ACQUIRE_FLOOR = 0.05; // tracking strength at landing, so the strongest structure stays drawn

// ── Crisis ───────────────────────────────────────────────────────────────────────────────────
export const CRISIS_HANDOVER_FRAC = 0.5; // fraction of a segment at which the crisis moves to the next target
export const CRISIS_HANDOVER_BEATS = 2.0; // length of the crisis crossfade from exit zone to target

// ── Dive & detent ────────────────────────────────────────────────────────────────────────────
export const DIVE_LAUNCH_VEL = 0.25; // log-depth velocity leaving the Bar 8 coil (1/beat)
export const DIVE_IMPACT_VEL = 1.8; // log-depth velocity at impact (1/beat); higher = harder landing
export const DIVE_PHASE_SPLIT = 0.2; // dive depth where the pinch (Phase A) hands over to punch-through (B)
export const LANDING_SPRING_OMEGA = 8.4; // landing detent natural frequency (rad/beat); higher = stiffer
export const LANDING_SPRING_ZETA = 0.75; // landing detent damping ratio; < 1 rings, 1 is critical
export const LANDING_KICK = 0.1; // fraction of the dive impact the camera catch shows

// ── Camera (Kalman gimbal) ───────────────────────────────────────────────────────────────────
export const CHAMBER_OVERSCAN = 2.0; // chamber size / viewport: headroom for roll + pan (mirrored in WGSL)
export const CAMERA_Q_ACC = 0.28; // process noise: lower = heavier, more inertial camera...
export const CAMERA_R_MEAS = 0.2; // ...measurement noise: higher = trusts each centroid less
export const CAMERA_WANDER = 0.025; // idle drift amplitude layered on the tracker (viewport heights)
export const CAMERA_FOCUS_BEATS = 2.5; // how long the focus-pull zoom takes to engage after emergence

// ── Telemetry dropout: the readback link stalls and the tracker coasts on prediction alone ─────
export const TELEMETRY_DROPOUTS = 2; // stalls per loop, each in a different segment (at most one per segment)
export const TELEMETRY_DROPOUT_BEATS = 1.5; // length of each stall (beats): longer = the camera drifts further before it catches up

// ── Camera roll ──────────────────────────────────────────────────────────────────────────────
export const ROLL_SERVO_FRAC = 0.01; // fraction of a segment after which the servo engages (until the dive)
export const ROLL_SERVO_OMEGA = 0.9; // servo spring (rad/beat)...
export const ROLL_SERVO_ZETA = 0.5; // ...and its damping ratio while engaged
export const ROLL_FRICTION = 0.001; // free-coast friction (1/beat): lower = dive spin carries further
export const ROLL_DIVE_TORQUE = 3.2; // angular impulse the dive pumps into the roll

// ── Optics: display-only, telemetry untouched ─────────────────────────────────────────────────
export const FOCUS_HUNTS = 2; // focus-hunt glitches per loop, each in a different segment (at most one per segment)
export const FOCUS_HUNT_BEATS = 2; // length of each hunt (beats)
export const FOCUS_HUNT_CELLS = 1.6; // peak display blur (Gaussian sigma, cells): higher = blurrier (mirror limit in swarm_display.wgsl)
export const SNOW_GROUND = 0.21; // black snow: grey level of the ground particles absorb from
export const SNOW_INK = 3.5; // black snow: absorption per unit density; higher = darker flakes
export const SNOW_RELEASE_BEATS = 0.25; // entering a snow world, the snow comes in this fast after landing (beats)
export const SNOW_CRISIS_DARK = 0.85; // fraction of the snow ground lost at full crisis: higher = darker coil
// ── Death: a straight exit (no dive) fades to black, holds it, then cuts to the next world ──────
export const DEATH_FADE_BEATS = 4; // how long the world takes to fade to black (beats)...
export const DEATH_AUDIO_FLOOR = 0.05; // the dying world's own sound in the black (gain): it tapers with the fade to this...
export const DEATH_AUDIO_LAG_BEATS = 4; // ...this many beats behind the picture: higher = the sound outlives the light longer
export const DEATH_DARK_BEATS = 12; // ...then how long it stays pure black before the cut (beats): longer = more lost

// ── Swarm ────────────────────────────────────────────────────────────────────────────────────
export const VISIBLE = 0.02; // priority below which a cell is empty (mirrored in WGSL)
export const TRACK_R = 4; // tracking velocity ceiling (cells/frame); faster geometry evicts particles
export const CAPTURE_R = 16; // capture radius (cells) inside which flights curve onto their target
export const BASE_PARTICLES = 150_000; // particle count at the 1280x720 reference grid

// ── Overlay ──────────────────────────────────────────────────────────────────────────────────
export const ACCENT = "#ff9424"; // the one accent colour: every overlay line and label
/** Exactly two label sizes (viewport heights): large zone numerals, medium for the rest. */
export const HERSHEY_MONO_ADVANCE = 20; // the cell every Hershey character takes when monospaced (DEFAULTS.mono; font units, cap height 21)
export const TEXT_LARGE = 0.04;
export const TEXT_MEDIUM = 0.017;
export const TEXT_STROKE_PX = 1; // Hershey stroke width (px); 1 = hairline, like every other overlay line
/** Drawn label size per role: zone numerals large, everything else medium. */
// The log (beat counter + event lines) is the one exception to the two sizes: smaller, tight lines
export const LOG_SIZE = 0.7; // log text size as a fraction of TEXT_MEDIUM
export const LOG_LINE_SPACING = 1.25; // log line pitch as a multiple of its text size: lower = tighter
export const TEXT_SIZE = Object.fromEntries(
  TEXT_ROLES.map((r) => [r, r === "zone" ? TEXT_LARGE : r === "counter" ? TEXT_MEDIUM * LOG_SIZE : TEXT_MEDIUM]),
) as Record<TextRole, number>;
// Screen-space size below which a label of a role is not drawn at all (roles not listed: always drawn).
export const TEXT_MIN: Partial<Record<TextRole, number>> = {
  zone: 0.02,
  gate: 0.012,
  demon: 0.015,
  mesh: 0.007,
  region: 0.012,
};
// ── Log: the instrument's log (behind LOG), printed line by line ──────────────────────
// What it prints for each event (after its subsystem's prefix): lower case at draw time; {zone} (number), {name} (the zone's lore
// name, as on the active reticle), {mesh}, and for intercepts {text} and its AQ value {aq} are filled in.
// A line may be one string or a list of variants (one is picked per moment, deterministically).
// STUB flavour text: rework freely.
export const LOG_TEXT = {
  dive: ["dive {name}", "descend {name}"],
  land: ["land {name}", "surface {name}"],
  seek: ["seek {name}", "bearing {name}"],
  next: "next {name}",
  trackingLost: ["tracking lost", "lock lost", "contact lost"],
  tracking: ["tracking", "lock regained"],
  refocus: "refocus",
  rxLost: ["rx lost", "carrier lost"],
  rx: ["rx", "carrier"],
  meshLost: "{mesh} lost",
  intercept: "read {aq} {text}",
} as const satisfies Record<string, string | readonly string[]>;
// Which part of the instrument reports each event, and the prefix each subsystem's lines carry
export const LOG_SUBSYSTEM = {
  dive: "drive",
  land: "drive",
  seek: "drive",
  next: "drive",
  trackingLost: "instrument",
  tracking: "instrument",
  meshLost: "instrument",
  refocus: "instrument",
  rxLost: "instrument",
  rx: "instrument",
  intercept: "signal",
} as const satisfies Record<keyof typeof LOG_TEXT, string>;
// The sensing instrument (detector, telemetry link, optics), the drive (navigation), and the signal (intercepts)
export const LOG_PREFIX = { instrument: "+++", drive: "", signal: "" } as const; // empty: bare lines, which stand out
export const HUD_BASELINE_Y = 0.945; // baseline of the beat counter (viewport heights); the event lines stack above it
// Intercepts: what the instrument picks up in each world, printed LOG_INTERCEPT_BEATS after landing
// (one line per beat listed, picked deterministically). STUBS: verbatim fragments from .plex/lore
// (a secondary copy): every line is UNVERIFIED against Ccru: Writings 1997-2003 until checked.
export const LOG_INTERCEPT_BEATS: readonly number[] = [6, 20];
export const LOG_INTERCEPTS: Readonly<Partial<Record<number, readonly string[]>>> = {
  0: ["zero flatline", "absolute desolation", "dense void"],
  1: ["collapsed gargle", "meta_ecstatic pod_deliria", "immortal gateway"], //gl
  2: ["navigable crypt", "occulted cyberspace", "time fragmentation", "storm-worm cast"], //dt
  3: ["zxxx zxxx", "signal nebulae", "xenoglottal pattern"], // zx
  4: ["severed retina", "terminal deliria", "constant geoconvulsions", "airborne red-out"], //skr
  5: ["marble cats-eye", "paravocal tic", "hyperborean architecture", "wendigo mythology"],
  6: ["bumpy itch", "occulted undu", "turbular erosion", "dead eye-of-the-cyclone"],
  7: ["lead plop", "compounded plosive", "depth emergence", "amphibious colonization"],
  8: ["immmanent immanence", "diffuse subvocal_hum", "limbic drift", "foetal sentience"],
  9: ["tonal warp", "unutterable mystery", "vocal nullity", "cthellloid ocean", "iron core"],
};
export const LOG_LINES = 6; // lines kept on screen (oldest scrolls off)
export const OVERLAY_MIN_GAIN = 0.68; // signal gain below which the overlay loses lock
export const ACTIVE_FOLLOW_LEVEL = 0.2; // target crisis level at which the active reticle follows it
export const ACTIVE_MIN_R = 0.035; // minimum radius of the active reticle (viewport heights)
export const ACTIVE_GAP_PX = 4; // spacing between the active zone's two boxes (px)
export const RITE_DOT_PX = 3; // dot pitch of a traced rite path (px): higher = fainter
export const RITE_SAMPLES = 16; // samples per current/gate curve when a rite follows one

// ── Tracker internals (the robot's Kalman state, drawn by the overlay) ────────────────────────────
export const TRACKER_TRAIL_FRAMES = 60; // how many past estimates the trail keeps
export const TRACKER_TRAIL_STRIDE = 2; // draw every n-th trail estimate as a 1px dot
export const TRACKER_LEAD_SECONDS = 0.5; // how far ahead the lead line extrapolates the velocity
export const TRACKER_RESIDUAL_TAU = 0.5; // smoothing time constant of the residual (s): lower = twitchier
export const TRACKER_ARM = 0.09; // crosshair half-length (viewport heights); fixed, the readout carries the error
export const TRACKER_HORIZON = 0.21; // half-length of the dotted roll horizon through the crosshair (viewport heights)
export const TRACKER_SERVO_SHOW = 0.1; // servo engagement above which the square-up target marks are drawn

// ── Quantum display (changes where particles are drawn, never where they are) ──────────────────
export const QUANTUM_SMEAR_CELLS = 3; // superposition spread of unobserved particles (cells); observed = crisp
export const QUANTUM_STATES = 3; // candidate cells each particle flickers between while unobserved
export const QUANTUM_GROUND = 0.6; // chance per frame an unobserved particle is drawn home: higher = more detail
export const QUANTUM_BOUND = 0.35; // spread of settled (bound) particles relative to flying (free) ones
export const QUANTUM_OBSERVE_SOFT = 0.4; // collapse falloff beyond a reticle's radius (fraction of that radius)
export const QUANTUM_SHOT_PHOTONS = 24; // photons per unit density: lower = grainier shot noise in dim regions

// ── Audio drone (sawtooth stack under the kick, building through each phrase, cut on landing) ─
export const DRONE_SEMITONES = -38; // drone pitch, semitones from A4
export const DRONE_DETUNE_CENTS = 9; // spread of the outer saws either side of the centre one
export const DRONE_CHORUS_CYCLES = [13, 19] as const; // chorus LFO rates (whole cycles per loop), one per side
export const DRONE_CHORUS_DELAY = 0.014; // chorus delay-line centre (s)...
export const DRONE_CHORUS_DEPTH = 0.004; // ...and how far its LFO sweeps it (s)
export const DRONE_BUILD_CURVE = 2.0; // exponent of the phrase build: higher = holds back longer, surges late
export const DRONE_LEVEL = [0.07, 0.3] as const; // drone gain at rest and at the dive peak
export const DRONE_CUTOFF_HZ = [140, 2400] as const; // drone lowpass at rest and at the dive peak (swept exponentially)
export const DRONE_RESONANCE = 3.0; // drone lowpass Q: higher = more vocal sweep
export const DUCK_DEPTH = 0.8; // fraction of the drone the kick sidechain removes at the hit
export const DUCK_RELEASE = 0.07; // sidechain recovery time constant (s); must recover well inside a beat

// ── Visual kick-pump flicker (non-random, modulated by a slow LFO starting at zero) ──────────
export const KICK_PUMP_BARS = 32; // LFO period modulating visual kick-pump intensity (bars on the global clock)
export const KICK_PUMP_BOOST = 0.22; // peak visual gain lift on a kick hit at full LFO depth
export const KICK_PUMP_DIP = 0.1; // trough visual gain dip between kicks at full LFO depth
export const KICK_PUMP_DECAY = 0.12; // exponential decay time constant of each visual kick pulse (s)
export const KICK_SWARM_CELLS = 0.85; // peak swarm velocity impulse on a kick hit at full LFO depth (cells/frame at reference height)

// ── Audio percussion entries (enter after a run of bars of music, whatever the scene) ──────────
export const CHH_ENTRY_BARS = 4; // bars of music played before the sparse skittering closed hat enters
export const MICRO_ENTRY_BARS = 4; // bars of music played before polymetric micro-percussion enters
export const HAT_ENTRY_BARS = 8; // bars of music played (since audio started) before the open hat comes in
export const SNARE_ENTRY_BARS = 16; // bars of music played (since audio started) before the snare comes in

// ── Beefy snare (two-mode shell + mid/hi wire + micro-flam snap through soft saturation) ───────
export const SNARE_LEVEL = 0.56; // snare peak gain (shell + wire + snap)
export const SNARE_DECAY = 0.16; // wire tail decay (s): longer = thicker
export const SNARE_WIRE_BP_HZ = 1350; // mid-body wire band-pass centre (Hz)
export const SNARE_WIRE_BP_Q = 1.1; // mid-body wire band-pass Q: higher = more nasal
export const SNARE_CRACK_HZ = 3200; // high-pass on the top snare crack (Hz)
export const SNARE_BODY_HZ = [245, 148] as const; // primary shell pitch at the hit and after its drop (Hz)
export const SNARE_SHELL_RATIO = 1.47; // upper shell mode frequency multiplier relative to primary shell
export const SNARE_BODY = 0.72; // dual-mode shell level relative to wire
export const SNARE_SNAP_DELAYS = [0, 0.008, 0.016] as const; // micro-flam transient snap offsets (s)
export const SNARE_DRIVE = 2.8; // soft-clip saturation drive on the summed snare

// ── Sparse skittering closed hi-hat (chokes ringing open hat; stripped on dive beat) ───────────
export const CHH_LEVEL = 0.16; // closed hi-hat peak gain
export const CHH_DECAY_RANGE = [0.02, 0.052] as const; // closed hat decay at softest and hardest velocity (s)
export const CHH_HP_HZ = 7600; // high-pass cutoff on the closed hat (Hz)
export const CHH_PAN_SPREAD = 0.35; // deterministic stereo pan drift half-width
export const CHH_SWING_SECONDS = 0.009; // micro-push on off-sixteenths (s)
export const CHH_RATCHET_RATE = 0.24; // chance an active closed hat fires a quiet 32nd-note skitter ghost

// ── Restrained polymetric micro-percussion (odd-cycle FM rim / clave / woody tom) ─────────────
export const MICRO_LEVEL = 0.11; // micro-percussion peak gain (sits beneath the groove)
export const MICRO_ECHO_SEND = 0.35; // dub echo throw send on accented micro-percussion hits

// ── Ghostly dark dub chord stab (cold low-passed minor/fifth cluster) ─────────────────────────
export const CHORD_LEVEL = 0.085; // dark dub stab peak gain
export const CHORD_CUTOFF_HZ = [260, 1450] as const; // dark low-pass floor and envelope peak (Hz)
export const CHORD_DECAY = 0.16; // stab amplitude and filter decay (s)
export const CHORD_ECHO_SEND = 0.45; // dub echo send on dark dub stabs

// ── Audio stab (the active zone's note: zone z is degree z of two octaves of minor pentatonic) ─
export const STAB_SEMITONES = 10; // Zone 0's motif pitch, semitones from A4 (same pitch class as the drone, high up)
export const STAB_LEVEL = 0.05; // motif chime peak gain (a piezo square: loud for its level)
export const METRONOME_LEVEL = 0.035; // the instrument's clock click (a piezo square: loud for its level)
export const METRONOME_HZ = [1050, 760] as const; // its pitch on the bar's downbeat (tick) and the other beats (tock) (Hz)
export const STAB_DECAY = 0.08; // each chime note's length (s): a flat gate, like a piezo beeper
export const STAB_MOTIF_STEP = 0.25; // spacing of the chime's notes (beats)
// ── Audio bass (mono saw + square sub, resonant lowpass; the score lives in audio/pattern.ts) ─
export const BASS_LEVEL = 0.34; // bass peak gain (accented note)
export const BASS_SUB = 0.45; // level of the square an octave below, relative to the saw
export const BASS_GATE = 0.5; // note length as a fraction of a sixteenth (ties hold to the next)
export const BASS_CUTOFF_HZ = [200, 700] as const; // filter floor at rest and at the phrase peak (follows the drone build)
export const BASS_DARK_CUTOFF_SCALE = 0.42; // filter floor multiplier in dark-bass zones: lower = warmer, more submerged
export const BASS_ENV_OCTAVES = 1.6; // filter envelope sweep above the floor on an accent (octaves)
export const BASS_ENV_DECAY = 0.07; // filter envelope time constant (s): lower = snappier pluck
export const BASS_RESONANCE = 5; // filter Q: higher = more squelch

// ── Audio entry voices (what entering a zone's world sounds like; the score is in audio/pattern.ts) ─
export const SWEEP_HZ = [180, 7000] as const; // noise band-pass centre at landing and at the dive (swept exponentially)
export const SWEEP_Q = 4; // noise band-pass resonance: higher = more whistling
export const SWEEP_LEVEL = 0.22; // noise level at full fade-in
export const SWEEP_FADE_BEATS = 4; // fade-in after landing
export const WHALE_SECONDS = 5.2; // one whale call, swell to fade (s)
export const WHALE_OCTAVES = 1; // its pitch above the drone's world root (octaves)
export const WHALE_LEVEL = 0.36; // its peak gain into the vowel formant (higher = cuts further through the groove)
export const WHALE_GLIDE_SEMIS = 5; // how far the moan rises above its pitch, and half that it sags below at the end
export const WHALE_VIBRATO = [4.5, 22] as const; // its slow vibrato: rate (Hz) and depth (cents)
export const WHALE_FORMANT_HZ = [260, 880] as const; // the vowel band it opens through ("ooo" to "aaa" and back)
export const WHALE_BIG_VERB = 0.85; // the whale's send into the big reverb (BIG_VERB_SECONDS): higher = more cavernous
export const BIG_VERB_SECONDS = 7; // the big reverb (landing ker-chunk, the smash; whatever the world's room): decay to -60 dB (s)...
export const BIG_VERB_DAMP = 0.04; // ...tail damping (low = hissy, noisy)...
export const BIG_VERB_MIX = 0.9; // ...send level...
export const BIG_VERB_HIGH_CUT_HZ = 2600; // low-pass on the machinery reverb's return: dark, heavy
export const BIG_VERB_LOW_CUT_HZ = 110; // ...and the high-pass on its return (keeps it a wash, not mud)

// ── Audio landing ker-chunk (giant machinery dragging the new world into place) ──────────────
export const KERCHUNK_LEVEL = 0.6; // overall peak gain
// ── Smash: an explosion bringing a new universe into being, on a landing out of a snow world ──
// (scaled by its snow): a sub boom, a short blast of noise rolling away, and a big white-noise splash tailing down;
// on the world bus (the new world's own birth: its room and dub echo, ungated by the swarm), plosive:
// a pressure swell from SMASH_SWELL_EIGHTHS before the landing, released on Beat 1
export const SMASH_SWELL_EIGHTHS = 2; // how far ahead of the landing the swell starts (eighths)...
export const SMASH_DIP_EIGHTHS = 1; // ...and how long before it everything dips, the swell included (eighths; <= the swell)
export const SMASH_DIP_LEVEL = 0.06; // how far the whole mix dips just before the burst (gain): lower = a deeper hole
export const SMASH_LEVEL = 0.45; // overall peak gain
export const SMASH_SECONDS = 2.5; // the splash's tail to silence (s): longer = a bigger splash
export const SMASH_BIG_VERB = 0.8; // the smash's send into the big reverb (BIG_VERB_SECONDS): higher = a vaster space
export const SMASH_BOOM_HZ = [85, 22] as const; // the boom's pitch drop, start and end (Hz); it punches in from above the start
export const SMASH_BOOM_SECONDS = 1.0; // the boom's decay (s)
export const SMASH_BOOM_LEVEL = 2.2; // the boom against the blast and shimmer: higher = bassier
export const SMASH_BLAST_HZ = [9000, 160] as const; // the blast's low-pass sweep as the shockwave rolls away (Hz)
export const SMASH_BLAST_SECONDS = 0.55; // the blast's decay (s)
export const KERCHUNK_DRAG_EIGHTHS = 2; // the strain starts this many eighths before landing (through the dive)
export const KERCHUNK_KER_EIGHTHS = 1; // the 'ker' (the mechanism catching) this many eighths before landing (<= KERCHUNK_DRAG_EIGHTHS)
export const KERCHUNK_CLICK = 0.7; // the latch-and-bolt click on the seat (things locking in), relative level
export const KERCHUNK_GROAN_HZ = [52, 27] as const; // the groan's pitch as the drag starts and as it seats
export const KERCHUNK_GROAN_DRIVE = 60; // hardness of the groan's distortion
export const KERCHUNK_SCREECH_HZ = [1130, 1710, 2870] as const; // metal-on-metal resonances (sag as it drags)
export const KERCHUNK_SCREECH_Q = 28; // their narrowness: higher = purer squeal
export const KERCHUNK_JUDDER = 14; // stick-slip jerks across the drag
export const KERCHUNK_CRACKS = 5; // cracks and snaps across the drag (the machine almost breaking)
export const KERCHUNK_THUD_HZ = [58, 24] as const; // the seat's sub thud: at the hit and after its fall
export const KERCHUNK_CLANG_HZ = [58, 91, 134, 208, 305, 440] as const; // inharmonic metal partials of the seat
export const KERCHUNK_CLANG_DECAY = 1.1; // clang decay (s)
export const KERCHUNK_RATTLE = 0.45; // debris settling after the seat (s)
export const ARP_OCTAVES = 2; // arp root above the drone's world root (octaves)
export const ARP_LEVEL = 0.09; // arp pluck peak gain (accented)
export const ARP_DECAY = 0.12; // arp pluck decay (s): short = staccato
export const ARP_CUTOFF_HZ = [320, 2200] as const; // arp filter floor at Bar 2 and at the dive (swept exponentially)
export const ARP_ENV_OCTAVES = 2.2; // per-note filter snap above the floor (octaves): the squelch
export const ARP_RESONANCE = 10; // arp filter Q

export const REESE_OCTAVES = 1; // Reese root above the drone's world root (octaves)
export const REESE_DROP_SEMIS = 1; // semitones the Reese drops at the halfway mark (even when discordant against the bass)
export const REESE_GLIDE = 0.035; // pitch-bend time constant on the Reese drop (s)
export const REESE_LEVEL = 0.2; // Reese peak gain at full fade-in (ducked by kick)
export const REESE_DETUNE_CENTS = [-26, -9, 9, 26] as const; // detuned sawtooth spread for slow phase-beating
export const REESE_CUTOFF_HZ = [240, 1250] as const; // low-pass floor at rest and peak heat-haze creep (Hz)
export const REESE_RESONANCE = 3.2; // Reese low-pass Q: higher = more nasal growl
export const REESE_LFO_CYCLES = 11; // heat-haze filter creep rate (whole cycles per loop)
export const REESE_DRIVE = 5; // soft saturation drive on the Reese stack
export const REESE_BASS_DUCK = 0.2; // Reese gain under each bass note (sidechained to the bass): lower = more rhythm
export const REESE_DUCK_RELEASE = 0.05; // how fast the Reese swells back after a bass note (s, time constant)
export const CORE_OCTAVES = 1; // the metal tone's root above the drone's world root (octaves)
export const CORE_PARTIALS = [1, 2.76, 5.4, 8.93] as const; // its inharmonic (plate / bell) partials
export const CORE_LEVEL = 0.07; // metal tone at full fade-in
export const CORE_STRIKE_LEVEL = 0.14; // clangorous iron-plate strike peak gain
export const CORE_SWELL_CYCLES = 9; // its slow swell (whole cycles per loop)
export const VOID_LEVEL = 0.1; // black-snow hiss at full fade-in
export const VOID_HZ = 600; // centre of the hiss's band
export const BUZZ_OCTAVES = 2; // the buzz cluster above the drone's world root (octaves)
export const BUZZ_LEVEL = 0.06; // buzz burst peak gain
export const BUZZ_FLOOR = 0.15; // the swarm's level between bursts, relative to a burst
export const BUZZ_WING_HZ = 27; // wingbeat tremolo rate
export const BUZZ_SWIRL_HZ = [450, 1900] as const; // the swirling band-pass's range
export const BUZZ_SWIRL_CYCLES = 11; // swirl rate (whole cycles per loop)
export const BUZZ_Q = 7; // swirl band-pass resonance
export const EYE_SUB_LEVEL = 0.22; // the eye's sub pressure at full fade-in
export const EYE_FALL_SEMIS = 3; // how far the sub sinks over the world (semitones)
export const EYE_TCH_RATE = 0.06; // chance of a 'tch' on each sixteenth
export const EYE_TCH_LEVEL = 0.07; // 'tch' tick peak gain
export const BREATH_OCTAVES = 4; // the breath line's root above the drone's world root (octaves)
export const BREATH_LEVEL = 0.06; // breath line at full fade-in
export const BREATH_GLIDE = 0.25; // glide time constant between its notes (s)
export const BREATH_CUTOFF_HZ = 2600; // soft low-pass on its strings
export const BREATH_NOISE = 0.6; // breath noise (band-passed around the note) relative to the strings
export const DEEP_HUM_LEVEL = 0.12; // the 'mnm' hum at full fade-in
export const DEEP_HUM_FORMANTS_HZ = [260, 2500] as const; // nasal 'm' formants: the murmur and its ring
export const DEEP_HUM_Q = 5; // formant resonance: higher = more vocal
export const DEEP_BUBBLE_RATE = 0.07; // chance of a bubble on each sixteenth
export const DEEP_BUBBLE_LEVEL = 0.05; // bubble blip peak gain
export const DEEP_SONAR_LEVEL = 0.095; // Drexciyan hydrophone sonar ping peak gain
export const DEEP_SONAR_VIBRATO = [6.2, 48] as const; // underwater vibrato on the hydrophone ping: rate (Hz) and depth (cents)
export const WOBBLE_DEPTH = 0.004; // pitch-wobble delay swing at full wobble (s)
export const WOBBLE_CYCLES = 23; // wobble LFO rate (whole cycles per loop)

// ── Audio servo whine (the roll stabilization servo working) ──────────────────────────────────
export const WHINE_HZ = [160, 440] as const; // every servo motor's pitch at no effort and at full effort (swept exponentially)
export const WHINE_EFFORT_FULL = 0.25; // servo effort (engagement x error, rad) at which the whine is loudest and highest
export const WHINE_LEVEL = 0.2; // whine peak gain
export const PAN_EFFORT_FULL = 0.1; // pan tracking error (viewport heights) at which a pan servo is loudest and highest
export const PAN_WHINE_LEVEL = 0.077; // pan servo whine peak gain
export const MOTOR_STEREO = { roll: 0, panX: -0.45, panY: 0.45 } as const; // where each servo motor sits in the stereo field
export const MOTOR_FILTER_HZ = [380, 650] as const; // heavy low-pass on every servo motor: at no effort and full effort
export const MOTOR_FILTER_Q = 1.6; // its resonance (per stage; two stages, 24 dB/octave)

/**
 * Which bus each voice plays on:
 * - lab: the lab the worlds are watched from (zone motif, servo motors); outside everything,
 *   straight to the master gain, past the master filter and drive.
 * - score: the non-diegetic score (drone, kick, hat, snare, bass, reese, micro, chord); its own FX chain,
 *   coloured per zone by the zone's score acoustic (by default the same settings as the world's, never its chain).
 * - zone: diegetic, the world's own sounds; through the world's air band, room, dub echo and wobble.
 * - machine: diegetic machinery; dry plus the heavy machinery reverb (low-passed return).
 */
export const VOICE_BUS = {
  stab: "lab", servo: "lab", metronome: "lab",
  drone: "score", kick: "score", hat: "score", snare: "score", bass: "score", reese: "score", micro: "score", chord: "score",
  sweep: "zone", arp: "zone", deep: "zone", breath: "zone", buzz: "zone", eye: "zone", core: "zone", void: "zone", smash: "zone", whale: "zone",
  kerchunk: "machine",
} as const;
export const ROOM_SENDS = { sweep: 0.6, arp: 0.25, deep: 0.8, breath: 0.7, buzz: 0.4, eye: 0.1, core: 0.7, void: 0.05, smash: 0.8, whale: 1.0 } as const; // zone voices' room sends, scaled by the world's roomMix
export const ECHO_SENDS = { arp: 0.45, deep: 0.3, breath: 0.25, buzz: 0.35, core: 0.3, smash: 0.6, whale: 0.5 } as const; // zone voices' sends into the world's dub echo
export const SCORE_ROOM_SENDS = { drone: 0.35, kick: 0.15, hat: 1.0, snare: 0.4, bass: 0.08, reese: 0.12, micro: 0.22, chord: 0.35 } as const; // the score's room sends (its own chain)
export const SCORE_ECHO_SENDS = { hat: 0.12, chord: CHORD_ECHO_SEND } as const; // rhythm track's sends into its own dub echo
export const SCORE_SWARM_CUTOFF_HZ = [180, 18500] as const; // music (score) bus low-pass cutoff at zero swarm gain and at full lock (swept exponentially)
export const SCORE_SWARM_GAIN_CURVE = 1.0; // exponent shaping the music bus gain ramp with swarm gain (higher = stays quiet longer)
export const SCORE_SWARM_TAU = 0.035; // smoothing time constant for the music bus swarm-gain gate (s)

// ── URL-param defaults ───────────────────────────────────────────────────────────────────────
export const DEFAULTS = {
  seed: 0,
  transport: "tracked-curved",
  shade: "density",
  speed: "0.1:0.4",
  density: 0.38,
  quantum: true, // ?quantum=0 draws the swarm classically (no superposition, no shot noise)
  mono: false, // ?mono=1 monospaces the Hershey face (HERSHEY_MONO_ADVANCE cells)
  log: false, // ?log=1 (or the L key) shows the log: the TX beat count and the event lines
  insightFull: true, // ?insight=staged stages the analysis across the loop
  flash: true, // ?flash=0 disables white-rail flashes and visual kick-pump flicker (photosensitivity)
  flicker: true, // ?flicker=0 disables kick-locked visual gain pump independently of white flashes
  audio: true, // ?audio=0 starts silent; either way M toggles it (browsers need a gesture to start)
  gates: true, // ?gates=0 closes gates/channels (follows primary currents only, except user picks)
} as const;
