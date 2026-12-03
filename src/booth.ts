import {
  PANEL_PITCH, PANEL_PRINT_W, PANEL_PRINT_H, FASCIA_PRINT_H, FASCIA_PRINT_W_BAY,
  SQM_TO_SQFT, TV_SIZES, TV_DEFAULT_IDX, FOOTPRINT, TOTAL_H, WALL_T, AISLE_W,
  ITEM_EXTENT,
} from './constants';
import type { Config, EdgeId, ItemType, Placement, StallId, Tv, WallId } from './types';

// --- Topology --------------------------------------------------------------
// Convention: X = width axis, Z = depth axis, origin at floor centre.
// The FRONT edge (z = +D/2) is always open. Walls close the remainder.

export function wallsFor(openSides: 1 | 2 | 3, mirror: boolean): WallId[] {
  if (openSides === 1) return ['back', 'left', 'right'];
  if (openSides === 2) return mirror ? ['back', 'right'] : ['back', 'left'];
  return ['back'];
}

/** Fascia runs along the OPEN edges — the complement of the walls. */
export function fasciaEdges(openSides: 1 | 2 | 3, mirror: boolean): EdgeId[] {
  if (openSides === 1) return ['front'];
  if (openSides === 2) return mirror ? ['front', 'left'] : ['front', 'right'];
  return ['front', 'left', 'right'];
}

// --- The arrangement -------------------------------------------------------
// Three stalls on one plot. 'a' and 'b' are backed onto each other and share
// a wall line; 'c' stands diagonally across the aisle crossing. Every piece of
// geometry below is written in a single stall's local frame -- origin at its
// floor centre, front edge at +z -- and the arrangement exists only as a pose
// per stall.

export const STALLS: StallId[] = ['a', 'b', 'c'];

export const stallsOf = (cfg: Config): StallId[] =>
  STALLS.filter((s) => s === 'a' || (s === 'b' && cfg.partner) || (s === 'c' && cfg.third));

export const stallOf = (x: { stall?: StallId }): StallId => x.stall ?? 'a';

export const STALL_ROLE: Record<StallId, string> = {
  a: 'main', b: 'rear', c: 'diagonal',
};

/** A stall's own footprint: its kit's, else the shared one. */
export const footprintOf = (cfg: Config, s: StallId) => ({
  w: cfg.kit?.[s]?.w ?? cfg.width,
  d: cfg.kit?.[s]?.d ?? cfg.depth,
});

/** The config as that stall sees it: its own name and its own open sides.
 *  'b' carries the opposite `mirror` because it is turned 180 degrees -- the
 *  flip and the rotation cancel, leaving both stalls open on the SAME flank
 *  of the block, their two openings parallel and continuous. */
export function stallCfg(cfg: Config, s: StallId): Config {
  const k = cfg.kit?.[s];
  // A stall's own footprint and built structure ride on its derived config,
  // so everything downstream sees them without threading extra props.
  const own = {
    width: (k?.w ?? cfg.width) as Config['width'],
    depth: (k?.d ?? cfg.depth) as Config['depth'],
    wallT: k?.wallT,
    wings: k?.wings,
    centreColumn: k?.centreColumn,
  };
  if (s === 'a') return { ...cfg, ...own };
  if (s === 'b') return { ...cfg, ...own, mirror: !cfg.mirror, companyName: cfg.partnerName };
  return {
    ...cfg, ...own,
    openSides: cfg.thirdOpenSides,
    mirror: cfg.thirdMirror,
    companyName: cfg.thirdName,
  };
}

export const stallLabel = (cfg: Config, s: StallId) =>
  stallCfg(cfg, s).companyName || `Stall ${s.toUpperCase()}`;

/** Where a stall stands, and which way it faces. Only 0 and 180 degrees are
 *  used, which is why one sign covers both axes of the inverse transform. */
export interface Pose { x: number; z: number; rotY: number; flip: boolean }

/** Sideways offset of the diagonal stall from the block, metres. Taken from
 *  the client's layout: its near edge clears the block's walled flank by a
 *  shoulder rather than lining up with it. */
export const DIAG_SHOULDER = 1;

export function stallPose(cfg: Config, s: StallId): Pose {
  const a = footprintOf(cfg, 'a');
  const back = a.d / 2 + WALL_T / 2;          // half the back-to-back block
  if (s === 'a') return { x: 0, z: back, rotY: 0, flip: false };
  if (s === 'b') return { x: 0, z: -back, rotY: Math.PI, flip: true };
  // Diagonally off the block's far corner, a walkway clear of it, facing the
  // same way as the front stall so its frontage opens onto that walkway.
  const c = footprintOf(cfg, 'c');
  return {
    x: a.w + DIAG_SHOULDER,
    z: -(back + AISLE_W + c.d / 2),
    rotY: 0,
    flip: false,
  };
}

/**
 * Camera positions around one stall, named, in world coordinates. Written as
 * offsets in the stall's own frame and then pushed through its pose, so the
 * same six angles mean the same thing whichever way a stall faces.
 */
export const STALL_ANGLES = [
  'frontage', 'open side', 'open corner', 'far corner', 'interior', 'plan',
] as const;
export type StallAngle = typeof STALL_ANGLES[number];

export interface StallShot {
  /** Offset direction from the target; the rig scales it to fit. */
  dir: [number, number, number];
  target: [number, number, number];
  /** What has to be in frame, metres, so the whole stall is covered. */
  subject: [number, number];
  overhead: boolean;
  /** Fixed position instead of a fitted one, for the inside-the-stall view. */
  fixed?: [number, number, number];
}

export function stallCamera(cfg: Config, stall: StallId, angle: StallAngle): StallShot {
  const { width: W, depth: D } = cfg;
  const pose = stallPose(cfg, stall);
  const sc = stallCfg(cfg, stall);
  const open = sc.mirror ? -1 : 1;      // local x of the open flank
  const diag = Math.hypot(W, D);
  const tall = TOTAL_H + 0.9;

  const local: Record<StallAngle, Omit<StallShot, 'overhead'>> = {
    frontage: { dir: [0, 0.34, 1], target: [0, 1.2, 0], subject: [W + 0.9, tall] },
    'open side': { dir: [open, 0.34, 0], target: [0, 1.2, 0], subject: [D + 0.9, tall] },
    'open corner': {
      dir: [open * 0.74, 0.46, 0.92], target: [0, 1.1, -D * 0.08],
      subject: [diag * 0.98, tall + 0.3],
    },
    'far corner': {
      dir: [-open * 0.74, 0.46, 0.92], target: [0, 1.1, -D * 0.08],
      subject: [diag * 0.98, tall + 0.3],
    },
    interior: {
      dir: [0, 0, 1], target: [-open * (W * 0.32), 1.25, -D / 2],
      subject: [W, tall],
      fixed: [open * (W * 0.3), 1.62, D / 2 - 0.5],
    },
    plan: { dir: [0, 1, 0.012], target: [0, 0, 0], subject: [W + 1.1, D + 1.1] },
  };

  const toWorld = ([x, y, z]: [number, number, number]): [number, number, number] =>
    pose.flip ? [pose.x - x, y, pose.z - z] : [pose.x + x, y, pose.z + z];
  const rotOnly = ([x, y, z]: [number, number, number]): [number, number, number] =>
    pose.flip ? [-x, y, -z] : [x, y, z];

  const a = local[angle];
  return {
    dir: rotOnly(a.dir),
    target: toWorld(a.target),
    subject: a.subject,
    overhead: angle === 'plan',
    fixed: a.fixed ? toWorld(a.fixed) : undefined,
  };
}

/** Camera for a close-up of one item: a three-quarter view of its own front. */
export function itemCamera(cfg: Config, stall: StallId, p: Placement): StallShot {
  const pose = stallPose(cfg, stall);
  const [w, h, d] = ITEM_EXTENT[p.type] ?? [1, 1, 1];
  const r = p.rotY;
  // The item's own front, swung round a little for a three-quarter view.
  const f: [number, number, number] = [Math.sin(r), 0, Math.cos(r)];
  const side: [number, number, number] = [Math.cos(r), 0, -Math.sin(r)];
  const dir: [number, number, number] = [
    f[0] * 0.92 + side[0] * 0.34,
    0.42,
    f[2] * 0.92 + side[2] * 0.34,
  ];
  const toWorld = ([x, y, z]: [number, number, number]): [number, number, number] =>
    pose.flip ? [pose.x - x, y, pose.z - z] : [pose.x + x, y, pose.z + z];
  const rotOnly = ([x, y, z]: [number, number, number]): [number, number, number] =>
    pose.flip ? [-x, y, -z] : [x, y, z];

  return {
    dir: rotOnly(dir),
    target: toWorld([p.x, Math.max(0.45, h * 0.5), p.z]),
    subject: [Math.max(w, d) * 1.45, h * 1.3],
    overhead: false,
  };
}

/** Footprint of the whole arrangement in world coordinates. */
export function arrangementBounds(cfg: Config) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of stallsOf(cfg)) {
    const p = stallPose(cfg, s);
    const f = footprintOf(cfg, s);
    minX = Math.min(minX, p.x - f.w / 2);
    maxX = Math.max(maxX, p.x + f.w / 2);
    minZ = Math.min(minZ, p.z - f.d / 2);
    maxZ = Math.max(maxZ, p.z + f.d / 2);
  }
  return {
    minX, maxX, minZ, maxZ,
    w: maxX - minX, d: maxZ - minZ,
    cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2,
  };
}

/** Front-to-back size of the back-to-back block alone. */
export const pairDepth = (cfg: Config) => {
  const a = footprintOf(cfg, 'a');
  return cfg.partner ? a.d * 2 + WALL_T : a.d;
};

export const wallLength = (w: WallId, W: number, D: number) => (w === 'back' ? W : D);

/** Walls in the order a screen should take them: the 3 m side wall first,
 *  the long back wall last. A screen on the side wall faces across the stall
 *  and leaves the whole back wall free for printed graphics. */
export const screenWalls = (openSides: 1 | 2 | 3, mirror: boolean): WallId[] =>
  wallsFor(openSides, mirror).slice()
    .sort((a, b) => Number(a === 'back') - Number(b === 'back'));
export const edgeLength = (e: EdgeId, W: number, D: number) => (e === 'front' ? W : D);

/** One panel per running metre (960 mm leaf + 40 mm upright = 1000 mm pitch). */
export const panelsOnWall = (w: WallId, W: number, D: number) =>
  Math.round(wallLength(w, W, D) / PANEL_PITCH);

/** Map a distance `t` along a wall to a world position + facing rotation. */
export function wallPoint(w: WallId, t: number, W: number, D: number) {
  if (w === 'back')  return { x: -W / 2 + t, z: -D / 2, rotY: 0 };
  if (w === 'left')  return { x: -W / 2, z: -D / 2 + t, rotY: Math.PI / 2 };
  return { x: W / 2, z: -D / 2 + t, rotY: -Math.PI / 2 };
}

export function edgePoint(e: EdgeId, t: number, W: number, D: number) {
  if (e === 'front') return { x: -W / 2 + t, z: D / 2, rotY: Math.PI };
  if (e === 'left')  return { x: -W / 2, z: -D / 2 + t, rotY: Math.PI / 2 };
  return { x: W / 2, z: -D / 2 + t, rotY: -Math.PI / 2 };
}

// --- Package scaling -------------------------------------------------------
// Reference pack is 9 sqm: 3 spotlights, 5 chairs, 1 round table,
// 1 counter, 1 cabinet, 1 socket, 1 bin. Everything scales pro-rata.

export const ITEM_TYPES: ItemType[] = [
  'counter', 'table', 'cabinet', 'kiosk', 'steps',
  'glasscase', 'standeeGirl', 'standeeBoy', 'photobooth', 'modelcase',
  'modelMentorship', 'modelAedp', 'bookwallU',
  'mannequinGirl', 'mannequinBoy', 'figureGroup', 'bin',
];

export const ITEM_LABEL: Record<ItemType, string> = {
  counter: 'Reception counter',
  table: 'Coffee table + chairs',
  cabinet: 'Lockable cabinet',
  kiosk: 'Touchscreen kiosk',
  steps: 'Project display steps',
  glasscase: 'Glass book display',
  standeeGirl: 'Standee — girl in uniform',
  standeeBoy: 'Standee — boy in uniform',
  photobooth: 'Photo booth',
  modelcase: 'Model display vitrine',
  modelMentorship: 'Model — Anna–Akka Mentorship',
  modelAedp: 'Model — Skilling Telangana AEDP',
  bookwallU: 'U-shaped book wall',
  mannequinGirl: 'Mannequin — girls uniform',
  mannequinBoy: 'Mannequin — boys uniform',
  figureGroup: 'Instructor + students',
  bin: 'Dustbin',
};

export function defaultCounts(area: number): Record<ItemType, number> & {
  spotlights: number; tvs: number;
} {
  return {
    counter: 1,
    table: area <= 15 ? 1 : area <= 28 ? 2 : 3,
    cabinet: Math.max(1, Math.round(area / 18)),
    kiosk: area <= 12 ? 0 : area <= 28 ? 1 : 2,
    // Stand features, switched on per stall rather than scaled by area.
    steps: 0, glasscase: 0, standeeGirl: 0, standeeBoy: 0,
    photobooth: 0, modelcase: 0, modelMentorship: 0, modelAedp: 0, bookwallU: 0,
    mannequinGirl: 0, mannequinBoy: 0, figureGroup: 0,
    bin: 1,
    spotlights: Math.max(3, Math.ceil(area / 3)),
    tvs: area <= 12 ? 1 : area <= 20 ? 1 : area <= 28 ? 2 : 3,
  };
}

// --- Auto layout -----------------------------------------------------------
// Each item type has its own anchor rule, indexed so that adding an item later
// lands somewhere sensible rather than on top of its neighbour.

export function anchorFor(type: ItemType, i: number, cfg: Config) {
  const W = cfg.width, D = cfg.depth;
  // On a corner stall the wall sits on one side; staff items back onto it.
  const wallSide = cfg.mirror ? 1 : -1;
  const clampZ = (z: number) => Math.min(D / 2 - 0.6, Math.max(-D / 2 + 0.5, z));
  const clampX = (x: number) => Math.min(W / 2 - 0.4, Math.max(-W / 2 + 0.4, x));

  switch (type) {
    // Each type gets its own zone of the stall, so a default layout never
    // parks one item inside another. The screen owns the 3 m side wall, the
    // models face the aisle from the open corner, and the helpdesk sits on
    // the screen side at the open end where visitors reach it first.
    case 'counter':
      return {
        x: clampX(wallSide * (W / 2 - 0.78)),
        z: clampZ(D / 2 - 0.8 - i * 1.1),
        rotY: -wallSide * 0.45,          // angled out toward the aisle
      };
    case 'steps':
      // The open corner: the staircase runs front to back along the open
      // flank, so all three captions and models are read from the aisle
      // rather than from inside the stall.
      return {
        x: clampX(-wallSide * (W / 2 - 0.78)),
        z: clampZ(D / 2 - 1.2 - i * 1.9),
        rotY: 0,
      };
    case 'table':
      return { x: clampX(-wallSide * (W * 0.09)), z: clampZ(D / 2 - 1.0 - i * 1.7), rotY: 0 };
    case 'cabinet':
      return { x: clampX(-wallSide * (W / 2 - 0.55 - i * 1.0)), z: clampZ(-D / 2 + 0.3), rotY: 0 };
    case 'kiosk':
      return {
        x: clampX(-wallSide * (W * 0.18 + i * 0.9)),
        z: clampZ(-D / 2 + 0.5),
        rotY: -wallSide * 0.6,
      };
    case 'glasscase':
      return { x: clampX(-wallSide * (W / 2 - 0.6 - i * 1.1)), z: clampZ(-D / 2 + 0.35), rotY: 0 };
    case 'mannequinGirl':
    case 'mannequinBoy':
      return {
        x: clampX((type === 'mannequinGirl' ? -1 : 1) * (W / 2 - 0.4)),
        z: clampZ(D / 2 - 0.3),
        rotY: (type === 'mannequinGirl' ? 1 : -1) * 0.2,
      };
    case 'figureGroup':
      return { x: clampX(wallSide * (W * 0.25)), z: clampZ(-D / 2 + 0.55), rotY: 0 };
    case 'standeeGirl':
    case 'standeeBoy':
      return {
        x: clampX((type === 'standeeGirl' ? -1 : 1) * 0.35 - wallSide * i * 0.7),
        z: clampZ(-D / 2 + 0.3),
        rotY: 0,
      };
    case 'photobooth':
      // At the exit: just inside the open frontage, turned to face the aisle.
      return {
        x: clampX(-wallSide * (W * 0.18 + i * 1.6)),
        z: clampZ(D / 2 - 0.4),
        rotY: -wallSide * 0.45,
      };
    case 'bookwallU':
      // Against the stall's short wall, facing in.
      return {
        x: clampX(wallSide * (W / 2 - 0.23)),
        z: clampZ(0),
        rotY: wallSide * (Math.PI / 2),
      };
    case 'modelcase':
      return { x: clampX(i * 1.5), z: clampZ(0), rotY: 0 };
    case 'modelMentorship':
    case 'modelAedp':
      return {
        x: clampX((type === 'modelMentorship' ? -1 : 1) * 1.05 + i * 2.1),
        z: clampZ(-D / 2 + 0.75),
        rotY: 0,
      };
    case 'bin':
    default:
      // Back of the screen-side flank, out of the helpdesk's way.
      return { x: clampX(wallSide * (W / 2 - 0.25)), z: clampZ(-D / 2 + 0.4 + i * 0.6), rotY: 0 };
  }
}

/** What a stall starts with: the size-based defaults, with this stall's own
 *  overrides on top. A count of 0 leaves the item out entirely. */
export function countsFor(cfg: Config, stall: StallId) {
  return { ...defaultCounts(cfg.width * cfg.depth), ...(cfg.kit?.[stall] ?? {}) };
}

export function autoLayout(cfg: Config, stall: StallId = 'a'): Placement[] {
  const sc = stallCfg(cfg, stall);
  const designed = cfg.kit?.[stall]?.layout;
  if (designed) {
    // A designed stand is a drawing, not a set of rules: place it verbatim.
    return designed.map((p, i) => ({
      id: `${stall}-${p.type}-${i}`, stall, type: p.type,
      x: p.x, z: p.z, rotY: p.rotY ?? 0,
    }));
  }
  const c = countsFor(cfg, stall);
  const out: Placement[] = [];
  for (const type of ITEM_TYPES) {
    for (let i = 0; i < c[type]; i++) {
      out.push({ id: `${stall}-${type}-${i}`, stall, type, ...anchorFor(type, i, sc) });
    }
  }
  return out;
}

/** Furniture for every stall in the arrangement. */
export const autoLayoutAll = (cfg: Config): Placement[] =>
  stallsOf(cfg).flatMap((s) => autoLayout(cfg, s));

export function autoTvs(cfg: Config, stall: StallId = 'a'): Tv[] {
  const placed = cfg.kit?.[stall]?.tvLayout;
  if (placed) {
    return placed.map((t, i) => ({ id: `${stall}-tv-${i}`, stall, ...t }));
  }
  const sizeIdx = cfg.kit?.[stall]?.tvSizeIdx ?? TV_DEFAULT_IDX;
  const c = countsFor(cfg, stall);
  cfg = stallCfg(cfg, stall);
  const { width: W, depth: D } = cfg;
  const size = TV_SIZES[sizeIdx];
  const walls = screenWalls(cfg.openSides, cfg.mirror);

  // A TV blanks every panel it covers. Open stalls have few panels to begin
  // with, so the DEFAULT layout never spends more than half of them on screens
  // -- otherwise a 3-sides-open stall ships with no printable graphics at all.
  // The user can still add more by hand; computeSpecs warns when they do.
  const span = Math.ceil(size.w / PANEL_PITCH);
  const panelTotal = walls.reduce((a, w) => a + panelsOnWall(w, W, D), 0);
  const maxByBudget = Math.floor(Math.floor(panelTotal * 0.5) / span);

  const out: Tv[] = [];
  let remaining = Math.max(0, Math.min(c.tvs, maxByBudget));
  for (const wall of walls) {
    if (remaining <= 0) break;
    const len = wallLength(wall, W, D);
    const fit = Math.max(0, Math.floor(len / (size.w + 0.4)));
    const n = Math.min(fit, remaining);
    for (let i = 0; i < n; i++) {
      out.push({ id: `${stall}-tv-${out.length}`, stall, wall,
        t: (len * (i + 1)) / (n + 1), sizeIdx });
    }
    remaining -= n;
  }
  return out;
}

export const autoTvsAll = (cfg: Config): Tv[] =>
  stallsOf(cfg).flatMap((s) => autoTvs(cfg, s));

/**
 * Where to put a newly added TV. Previously every new screen went to the wall
 * centre, landing exactly on top of the one already there -- the stall looked
 * unchanged and the screen appeared not to have been added at all.
 * Returns the first gap on any wall that actually fits, else null.
 */
export function nextTvSlot(
  cfg: Config, tvs: Tv[], sizeIdx: number,
): { wall: WallId; t: number } | null {
  const w = TV_SIZES[sizeIdx].w;
  const GAP = 0.2;      // clear space either side of a screen
  const EDGE = 0.15;    // keep clear of the corner uprights

  for (const wall of screenWalls(cfg.openSides, cfg.mirror)) {
    const len = wallLength(wall, cfg.width, cfg.depth);
    const taken = tvs
      .filter((t) => t.wall === wall)
      .map((t) => {
        const half = TV_SIZES[t.sizeIdx].w / 2 + GAP;
        return { a: t.t - half, b: t.t + half };
      })
      .sort((p, q) => p.a - q.a);

    let cursor = EDGE;
    for (const o of taken) {
      if (o.a - cursor >= w) return { wall, t: cursor + w / 2 };
      cursor = Math.max(cursor, o.b);
    }
    if (len - EDGE - cursor >= w) return { wall, t: cursor + w / 2 };
  }
  return null;
}

// --- Lighting --------------------------------------------------------------

export interface SpotSpec { id: string; pos: [number, number, number]; target: [number, number, number] }

export function spotlights(cfg: Config): SpotSpec[] {
  const W = cfg.width, D = cfg.depth;
  const total = defaultCounts(W * D).spotlights;
  const edges = fasciaEdges(cfg.openSides, cfg.mirror);
  const lens = edges.map((e) => edgeLength(e, W, D));
  const sum = lens.reduce((a, b) => a + b, 0);

  const out: SpotSpec[] = [];
  edges.forEach((e, ei) => {
    const n = Math.max(1, Math.round((lens[ei] / sum) * total));
    for (let i = 0; i < n; i++) {
      const t = (lens[ei] * (i + 1)) / (n + 1);
      const p = edgePoint(e, t, W, D);
      // Pull the fitting slightly inboard of the fascia line.
      const inset = 0.18;
      const px = e === 'front' ? p.x : p.x + (e === 'left' ? inset : -inset);
      const pz = e === 'front' ? p.z - inset : p.z;
      // Front spots wash the back wall; side spots wash the floor centreline.
      const target: [number, number, number] =
        e === 'front' ? [px, 1.3, -D / 2] : [0, 0.9, pz];
      out.push({ id: `spot-${out.length}`, pos: [px, TOTAL_H - 0.12, pz], target });
    }
  });
  return out;
}

// --- Specification / BOM ---------------------------------------------------

export interface Specs {
  area: number; areaFt: number;
  panelCount: number; fasciaLen: number;
  fasciaPrintSqm: number; fasciaPrintSqft: number;
  panelPrintGrossSqm: number; panelPrintNetSqm: number; panelPrintNetSqft: number;
  totalPrintSqm: number; totalPrintSqft: number;
  panelsConsumedByTv: number;
  spotlights: number; sockets: number;
  counters: number; tables: number; chairs: number;
  cabinets: number; kiosks: number; tvs: number; bins: number;
  floorUsed: number; density: number;
  warnings: string[];
}

export function computeSpecs(cfg: Config, placements: Placement[], tvs: Tv[]): Specs {
  const stalls = stallsOf(cfg);
  // Every stall measured on its own footprint: they need not be alike. The
  // BOM a fabricator works from has to cover the whole build.
  const area = stalls.reduce((a, s) => {
    const f = footprintOf(cfg, s);
    return a + f.w * f.d;
  }, 0);

  const panelCount = stalls.reduce((a, s) => {
    const sc = stallCfg(cfg, s);
    return a + wallsFor(sc.openSides, sc.mirror)
      .reduce((b, w) => b + panelsOnWall(w, sc.width, sc.depth), 0);
  }, 0);

  const fasciaLen = stalls.reduce((a, s) => {
    const sc = stallCfg(cfg, s);
    return a + fasciaEdges(sc.openSides, sc.mirror)
      .reduce((b, e) => b + edgeLength(e, sc.width, sc.depth), 0);
  }, 0);

  // Fascia prints 2970 of every 3000 mm, and 260 of the 300 mm band.
  const fasciaPrintSqm = fasciaLen * (FASCIA_PRINT_W_BAY / 3) * FASCIA_PRINT_H;

  const panelPrintGrossSqm = panelCount * PANEL_PRINT_W * PANEL_PRINT_H;
  // A TV kills the whole panel(s) it covers — you don't print behind it.
  const panelsConsumedByTv = tvs.reduce(
    (a, t) => a + Math.ceil(TV_SIZES[t.sizeIdx].w / PANEL_PITCH), 0);
  const panelPrintNetSqm = Math.max(
    0, (panelCount - panelsConsumedByTv) * PANEL_PRINT_W * PANEL_PRINT_H);

  const totalPrintSqm = fasciaPrintSqm + panelPrintNetSqm;

  const count = (t: string) => placements.filter((p) => p.type === t).length;
  const tables = count('table');
  const spots = stalls.reduce((a, s) => a + spotlights(stallCfg(cfg, s)).length, 0);
  const kiosks = count('kiosk');
  const sockets = 1 + tvs.length + kiosks;

  const floorUsed = placements.reduce((a, p) => a + (FOOTPRINT[p.type] ?? 0), 0);
  const density = floorUsed / area;

  const warnings: string[] = [];
  if (panelsConsumedByTv > panelCount) {
    warnings.push(
      `TVs need ${panelsConsumedByTv} panels but this layout only has ${panelCount}. ` +
      `Reduce TV count or size, or close a side.`);
  } else if (panelCount > 0 && panelsConsumedByTv / panelCount > 0.5) {
    warnings.push(
      `TVs consume ${panelsConsumedByTv} of ${panelCount} wall panels — over half your ` +
      `printable graphics. Consider fewer or smaller screens.`);
  }
  if (cfg.openSides === 3 && tvs.length > 0 && panelCount <= 4 * stalls.length) {
    warnings.push(
      `A 3-sides-open stall has only ${panelCount} wall panels. Wall-mounted TVs and ` +
      `branding are competing for the same small area.`);
  }
  if (density > 0.5) {
    warnings.push(
      `Floor is ${Math.round(density * 100)}% committed before circulation. ` +
      `Exhibition layouts want ~50% free — drop an item or go larger.`);
  }
  if (tvs.length > 0) {
    warnings.push(
      `${tvs.length} TV${tvs.length > 1 ? 's' : ''} and ${kiosks} kiosk${kiosks === 1 ? '' : 's'} ` +
      `need ${sockets} power points, not the 1 included in a standard package.`);
  }

  return {
    area, areaFt: area * SQM_TO_SQFT,
    panelCount, fasciaLen,
    fasciaPrintSqm, fasciaPrintSqft: fasciaPrintSqm * SQM_TO_SQFT,
    panelPrintGrossSqm, panelPrintNetSqm, panelPrintNetSqft: panelPrintNetSqm * SQM_TO_SQFT,
    totalPrintSqm, totalPrintSqft: totalPrintSqm * SQM_TO_SQFT,
    panelsConsumedByTv,
    spotlights: spots, sockets,
    counters: count('counter'), tables, chairs: tables * cfg.chairsPerTable,
    cabinets: count('cabinet'), kiosks, tvs: tvs.length, bins: count('bin'),
    floorUsed, density,
    warnings,
  };
}
