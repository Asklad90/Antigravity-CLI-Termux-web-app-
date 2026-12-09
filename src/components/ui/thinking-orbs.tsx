import { useEffect, useRef } from "react";

/** One state per thing an agent does, and the looks each comes in, `default` first. */
export const VARIANTS = {
  base: ["default"],
  working: ["default", "gyro"],
  reasoning: ["default", "twins"],
  searching: ["default", "lighthouse"],
  background: ["default", "spiral"],
  retrying: ["default", "surge"],
  compacting: ["default", "squeeze", "fuse"],
  waiting: ["default"],
} as const;

export type OrbState = keyof typeof VARIANTS;
export type OrbVariant<S extends OrbState = OrbState> = (typeof VARIANTS)[S][number];
/** A state and one of its own variants, `default` if left out. With no state it's `base`. */
export type OrbLook =
  | { state?: undefined; variant?: undefined }
  | { [S in OrbState]: { state: S; variant?: OrbVariant<S> } }[OrbState];

/** What the drawing keys on: the state alone for its default look, or state-variant. */
type Look =
  | OrbState
  | { [S in OrbState]: `${S}-${Exclude<OrbVariant<S>, "default">}` }[OrbState];

const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const ease = (x: number) => (1 - Math.cos(Math.PI * x)) / 2;
const hash = (n: number) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
const dist2 = (a: number[], b: number[]) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * The k points nearest pts[i], nearest first: one pass keeping a short sorted list.
 */
export const nearest = (pts: number[][], i: number, k: number) => {
  const idx: number[] = [];
  const d: number[] = [];
  const p = pts[i];
  for (let j = 0; j < pts.length; j++) {
    if (j === i) continue;
    const e = dist2(p, pts[j]);
    let at = idx.length;
    if (at === k) {
      if (e >= d[k - 1]) continue;
      at--;
    }
    while (at > 0 && d[at - 1] > e) {
      idx[at] = idx[at - 1];
      d[at] = d[at - 1];
      at--;
    }
    idx[at] = j;
    d[at] = e;
  }
  return idx;
};

/** Time for one full turn, in ms. Retrying's two set their own pace in `yawOf`. */
const PERIOD: Record<Look, number> = {
  base: 6500,
  working: 3000,
  "working-gyro": 3000,
  reasoning: 6500,
  "reasoning-twins": 6500,
  searching: 13000,
  "searching-lighthouse": 13000,
  background: 13000,
  "background-spiral": 13000,
  retrying: 13000,
  "retrying-surge": 13000,
  compacting: 10000,
  "compacting-squeeze": 10000,
  "compacting-fuse": 10000,
  waiting: 13000,
};

/**
 * One clock (ms) per look (state and speed), so every orb of it stays in phase.
 */
const clocks = new Map<string, { t: number; last: number }>();
function tick(look: string, now: number, speed: number) {
  let c = clocks.get(look);
  if (!c) clocks.set(look, (c = { t: 0, last: now }));
  if (now > c.last) {
    c.t += Math.min(now - c.last, 100) * speed;
    c.last = now;
  }
  return c.t;
}

const spring = (x: number) =>
  1 - Math.exp(-4.5 * x) * Math.cos(3 * Math.PI * x) - x * Math.exp(-4.5);

function rewind(t: number, w: number) {
  const P = 3200;
  const k = Math.floor(t / P);
  const u = t - k * P;
  const back = 0.6 * 2100 * w;
  const fwd = (2000 + 100 + 100) * w;
  let a: number;
  if (u < 2000) a = u * w;
  else if (u < 2200) {
    const x = (u - 2000) / 200;
    a = (2000 + 200 * (x - (x * x) / 2)) * w;
  } else if (u < 3000) a = 2100 * w - back * spring((u - 2200) / 800);
  else {
    const x = (u - 3000) / 200;
    a = 2100 * w - back + 100 * x * x * w;
  }
  return k * (fwd - back) + a;
}

function yawOf(state: Look, t: number) {
  if (state === "retrying") return rewind(2 * t, TAU / 9000);
  if (state === "retrying-surge") {
    const turns = t / 3250;
    const u = turns - Math.floor(turns);
    return (Math.floor(turns) + (1 - (1 - u) ** 3)) * TAU;
  }
  return (t / PERIOD[state]) * TAU;
}

/** Working's ring axis in view space: tipped 30° toward you, rolled 10°. */
const RING_AXIS = (() => {
  const tip = (30 * Math.PI) / 180;
  const roll = (10 * Math.PI) / 180;
  return [
    -Math.sin(roll) * Math.cos(tip),
    Math.cos(roll) * Math.cos(tip),
    Math.sin(tip),
  ];
})();

const TWIST = 1.4;
const LEAN = (30 * Math.PI) / 180;
const TRAIL = Math.PI / 2;

const LENS_MS = 1800;
const MOVE = 0.4;
const LENS = 0.6;

function spot(k: number) {
  const phi = k * 2.45 + hash(k) * 1.5;
  const theta = ((15 + 30 * hash(k + 0.5)) * Math.PI) / 180;
  return [
    Math.sin(theta) * Math.cos(phi),
    Math.sin(theta) * Math.sin(phi),
    Math.cos(theta),
  ];
}

function lensAt(t: number) {
  const k = Math.floor(t / LENS_MS);
  const u = t / LENS_MS - k;
  const e = u < MOVE ? (1 - Math.cos((u / MOVE) * Math.PI)) / 2 : 1;
  const a = spot(k);
  const b = spot(k + 1);
  const v = a.map((ai, j) => ai + (b[j] - ai) * e);
  const n = Math.hypot(v[0], v[1], v[2]);
  return v.map((vi) => vi / n);
}

const HOP = 220;
const TAIL = 5;
const REACH = 24;
const WALK = 16;

export type OrbShape = {
  points: (count: number, look: string) => number[][];
  scale?: number;
  tip?: number;
};

export type OrbRender = {
  mount: (orb: {
    make: (tag: string) => SVGElement;
    pts: number[][];
    size: number;
    radius: number;
  }) => {
    dot: (
      i: number,
      x: number,
      y: number,
      r: number,
      a: number,
      dx: number,
      dy: number
    ) => void;
    frame?: () => void;
  };
  flat?: boolean;
};

const DOTS: OrbRender = {
  mount: ({ make, pts }) => {
    const els = pts.map(() => make("circle"));
    const hidden = new Uint8Array(pts.length);
    return {
      dot(i, x, y, r, a) {
        const el = els[i];
        const o = a.toFixed(2);
        if (o === "0.00" && hidden[i]) return;
        hidden[i] = +(o === "0.00");
        el.setAttribute("cx", x.toFixed(2));
        el.setAttribute("cy", y.toFixed(2));
        el.setAttribute("r", Math.max(0.45, r).toFixed(2));
        el.setAttribute("fill-opacity", o);
      },
    };
  },
};

function arms(count: number): number[][] {
  const at = (lat: number, lon: number) => [
    Math.cos(lat) * Math.cos(lon),
    Math.sin(lat),
    Math.cos(lat) * Math.sin(lon),
  ];
  const g = Math.sqrt((4 * Math.PI) / count);
  const n = 8;
  const along = 0.6 * g;
  return Array.from({ length: n }, (_, m) => {
    const room = m ? m & -m : n;
    const lim = Math.min(
      (85 * Math.PI) / 180,
      Math.acos(Math.min(1, (g * n) / (TAU * room)))
    );
    const out: number[][] = [];
    for (
      let lat = -lim + ((m * 0.618) % 1) * along;
      lat <= lim;
      lat += along / Math.sqrt(1 + Math.cos(lat) ** 2)
    ) {
      out.push(at(lat, (m / n) * TAU - lat));
    }
    return out;
  }).flat();
}

function distribute(state: Look, count: number, shape?: OrbShape): number[][] {
  if (shape) return shape.points(count, state);
  if (state === "background-spiral") return arms(count);
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / count;
    const r = Math.sqrt(1 - y * y);
    const th = i * GOLDEN;
    return [r * Math.cos(th), y, r * Math.sin(th)];
  });
}

export type OrbOptions = OrbLook & {
  /** Width and height in px. Every orb is tuned to read at 20. */
  size?: number;
  /** How fast it runs: 1 is as designed, 0.5 half speed, 2 double. */
  speed?: number;
  /** What screen readers announce, like "Thinking". */
  label?: string;
  shape?: OrbShape | OrbShape["points"];
  render?: OrbRender;
  density?: number;
  dotSize?: number;
  tilt?: number;
};

/**
 * Draws an orb into `svg` and keeps it moving until `destroy()`; `pause()` holds it on its frame
 * and `play()` carries on. The orb draws in `currentColor`, so the svg's CSS `color` tints it.
 */
export function mountOrb(
  svg: SVGSVGElement,
  {
    state: asked,
    variant,
    size = 20,
    speed = 1,
    label,
    shape,
    render = DOTS,
    density = 1,
    dotSize = 1,
    tilt = 20,
  }: OrbOptions = {}
) {
  const which: OrbState =
    asked && Object.hasOwn(VARIANTS, asked) ? asked : "base";
  const own =
    variant !== "default" &&
    (VARIANTS[which] as readonly string[]).includes(variant ?? "");
  const state = (own ? `${which}-${variant}` : which) as Look;

  svg.replaceChildren();
  const attrs = {
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    fill: "currentColor",
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, String(v));
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
    svg.removeAttribute("aria-hidden");
  } else {
    svg.setAttribute("aria-hidden", "true");
    svg.removeAttribute("role");
    svg.removeAttribute("aria-label");
  }

  const dens = state === "background" ? 1 : 4;
  const count = Math.max(8, Math.round(size * dens * density));
  const form = typeof shape === "function" ? { points: shape } : shape;
  const c = size / 2;
  const R = c * 0.8 * (form?.scale ?? 1);
  const rs = (size / 64) ** 0.6 * (0.72 * Math.sqrt(4 / dens)) * dotSize;
  const pts = distribute(state, count, form);

  const make = (tag: string) =>
    svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", tag));
  const drawer = render.mount({
    make: make as (tag: string) => SVGElement,
    pts,
    size,
    radius: rs,
  });
  const flat = !!render.flat;

  const reasoning =
    (state === "reasoning" || state === "reasoning-twins") && pts.length > 1;
  const compacting = state === "compacting" || state === "compacting-fuse";
  const near = reasoning ? pts.map((_, i) => nearest(pts, i, REACH)) : [];
  const walks: number[][] = Array.from(
    { length: state === "reasoning-twins" ? 2 : 1 },
    () => []
  );
  let hops = 0;

  const draw = (t: number) => {
    const period = PERIOD[state];
    const yaw = yawOf(state, t);
    const gyro = state === "working-gyro" ? (t / 5000) * TAU : null;
    const pitch =
      (((flat ? 0 : tilt) +
        (form?.tip ?? 0) +
        (gyro === null ? 0 : 10 * Math.cos(gyro))) *
        Math.PI) /
      180;
    const roll = gyro === null ? 0 : (12 * Math.sin(gyro) * Math.PI) / 180;
    const sr = Math.sin(roll);
    const cr = Math.cos(roll);
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    const st = Math.sin(pitch);
    const ct = Math.cos(pitch);

    const facing = (k: number) =>
      pts[k][1] * st + (-pts[k][0] * sy + pts[k][2] * cy) * ct;

    const lit = new Map<number, number>();
    if (reasoning) {
      const s = t / HOP;
      const n = Math.floor(s);
      const f = s - n;
      if (!walks[0].length) {
        const first = [...pts.keys()].reduce(
          (b, k) => (facing(k) > facing(b) ? k : b),
          0
        );
        const apart = (k: number) => facing(k) + dist2(pts[k], pts[first]);
        walks.forEach((walk, w) =>
          walk.push(
            w
              ? [...pts.keys()].reduce(
                  (b, k) => (apart(k) > apart(b) ? k : b),
                  0
                )
              : first
          )
        );
      }
      hops = Math.max(hops, n - WALK);
      for (; hops < n; hops++) {
        walks.forEach((walk, w) => {
          const recent = walk.slice(-8);
          const from = walk[walk.length - 1];
          let best = -1;
          let score = -Infinity;
          const other =
            state === "reasoning-twins" ? walks[1 - w].at(-1) : undefined;
          near[from].forEach((k, j) => {
            const apart =
              other === undefined
                ? 0
                : 1.2 * Math.min(Math.sqrt(dist2(pts[k], pts[other])), 0.8);
            const sc =
              facing(k) + 0.35 * hash(hops * 31 + j + w * 977) + apart;
            if (!recent.includes(k) && sc > score) {
              score = sc;
              best = k;
            }
          });
          walk.push(best < 0 ? near[from][0] : best);
          if (walk.length > WALK) walk.shift();
        });
      }
      const light = (k: number | undefined, v: number) =>
        k !== undefined && lit.set(k, Math.max(lit.get(k) ?? 0, v));
      for (const walk of walks) {
        for (let j = TAIL - 1; j >= 0; j--) {
          light(
            walk[walk.length - 1 - j],
            j === 0 ? ease(Math.min(1, f * 2)) : 1 - (j - 1 + f) / TAIL
          );
        }
      }
    }

    const head = (t / 2000) * TAU + yaw;
    const ahead = TAU / 2000 + TAU / period;
    const headLat = (tt: number) =>
      ((70 * Math.PI) / 180) * (1 - 2 * ((tt % 6000) / 6000));
    const glow = Math.min(1, 3 * Math.sin(Math.PI * ((t % 6000) / 6000)));
    const lens = state === "searching" ? lensAt(t) : null;
    const tw =
      state === "working-gyro"
        ? 0.5 * Math.sin((t / 2600) * TAU)
        : state === "compacting-squeeze"
          ? Math.sin((t / 2600) * TAU)
          : 0;

    let sweep: { at: number; hold: number } | null = null;
    if (compacting) {
      const u = (t % 2800) / 2800;
      const s = (u - 0.7) / 0.3;
      const release =
        state === "compacting-fuse"
          ? (1 - s) ** 3
          : s < 0.45
            ? 1 - 1.25 * ease(s / 0.45)
            : s < 0.7
              ? -0.25 * (1 - (s - 0.45) / 0.25) ** 2
              : 0;
      sweep = { at: -1.15 + 2.3 * Math.min(1, u / 0.7), hold: u < 0.7 ? 1 : release };
    }

    const beamAngle = (t / 2400) * TAU;
    const ringPhase = (t / 1200) * TAU;
    const ringAxis = flat ? [0, 1, 0] : RING_AXIS;

    pts.forEach(([x, y, z], i) => {
      const turn = yaw + TWIST * tw * y;
      const [ly, lc] = tw ? [Math.sin(turn), Math.cos(turn)] : [sy, cy];
      const z1 = -x * ly + z * lc;
      let vx = x * lc + z * ly;
      let vy = y * ct - z1 * st;
      const sx = z1;
      const sy2 = vx * st;
      const vz = y * st + z1 * ct;
      const d = (vz + 1) / 2;
      let r = (0.5 + 1.4 * d) * rs;
      let a = Math.max(0, (d - 0.3) / 0.7);

      if (lens) {
        const norm = Math.hypot(vx, vy, vz) || 1;
        const ang = Math.acos(
          Math.max(
            -1,
            Math.min(1, (vx * lens[0] + vy * lens[1] + vz * lens[2]) / norm)
          )
        );
        const w = ang < LENS ? (1 - (ang / LENS) ** 2) ** 2 : 0;
        a *= 1 - 0.55 * (1 - w);
        r *= 1 + (size <= 24 ? 0.95 : 0.55) * w;
      }

      if (state === "searching-lighthouse") {
        const lon = Math.atan2(vx, vz) - vy * Math.tan(LEAN);
        const delta = ((beamAngle - lon) % TAU + TAU) % TAU;
        const w = delta < TRAIL ? (1 - delta / TRAIL) ** 2 : 0;
        a *= 0.32 + 0.68 * w;
        r *= 1 + 0.5 * w;
      }

      if (state === "working") {
        const proj = vx * ringAxis[0] + vy * ringAxis[1] + vz * ringAxis[2];
        const band = 0.5 + 0.5 * Math.cos(proj * Math.PI * 2.2 - ringPhase);
        const boost = band ** 3;
        a *= 0.45 + 0.55 * boost;
        r *= 0.92 + 0.42 * boost;
      }

      if (reasoning) {
        const v = lit.get(i) ?? 0;
        a = a * 0.42 + v * 0.58 * Math.max(0.35, a);
        r *= 1 + (size <= 24 ? 0.85 : 0.65) * v;
      }

      if (state === "waiting") {
        const lon = Math.atan2(z, x);
        const lat = Math.asin(Math.max(-1, Math.min(1, y)));
        const behind = ((head - lon) % TAU + TAU) % TAU;
        const lagMs = behind / ahead;
        const tLat = headLat(Math.max(0, t - lagMs));
        const dLat = Math.abs(lat - tLat);
        const tailFade = behind < Math.PI ? (1 - behind / Math.PI) ** 2 : 0;
        const latFade = dLat < 0.42 ? (1 - dLat / 0.42) ** 2 : 0;
        const w = tailFade * latFade * glow;
        a = a * 0.35 + w * 0.65;
        r *= 1 + 0.7 * w;
      }

      if (sweep) {
        if (vx < sweep.at) {
          const dist = sweep.at - vx;
          vx = vx + dist * 0.48 * sweep.hold;
          r *= 1 + 0.25 * Math.max(0, sweep.hold) * Math.exp(-dist * 3);
        }
      }

      if (roll !== 0) {
        const rx = vx * cr - vy * sr;
        const ry = vx * sr + vy * cr;
        vx = rx;
        vy = ry;
      }

      drawer.dot(
        i,
        c + vx * R,
        c - vy * R,
        r,
        Math.max(0, Math.min(1, a)),
        sx,
        -sy2
      );
    });

    drawer.frame?.();
  };

  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const clockKey = `${state}@${speed}`;

  let raf = 0;
  let running = false;

  const loop = (now: number) => {
    if (!running) return;
    draw(tick(clockKey, now, speed));
    raf = requestAnimationFrame(loop);
  };

  const play = () => {
    if (running || reduced) return;
    running = true;
    raf = requestAnimationFrame(loop);
  };

  const pause = () => {
    running = false;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };

  // Draw initial frame immediately so there is zero flash on mount
  draw(tick(clockKey, performance.now(), speed));
  if (!reduced) play();

  return {
    play,
    pause,
    destroy() {
      pause();
      svg.replaceChildren();
    },
  };
}

export type ThinkingOrbProps = OrbOptions & {
  className?: string;
  paused?: boolean;
};

export function ThinkingOrb({
  state,
  variant,
  size = 20,
  speed = 1,
  label,
  shape,
  render,
  density = 1,
  dotSize = 1,
  tilt = 20,
  className,
  paused = false,
}: ThinkingOrbProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const ctrlRef = useRef<ReturnType<typeof mountOrb> | null>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const ctrl = mountOrb(svg, {
      state,
      variant,
      size,
      speed,
      label,
      shape,
      render,
      density,
      dotSize,
      tilt,
    } as OrbOptions);
    ctrlRef.current = ctrl;
    if (paused) ctrl.pause();
    return () => {
      ctrl.destroy();
      ctrlRef.current = null;
    };
  }, [state, variant, size, speed, label, shape, render, density, dotSize, tilt]);

  useEffect(() => {
    if (paused) {
      ctrlRef.current?.pause();
    } else {
      ctrlRef.current?.play();
    }
  }, [paused]);

  return (
    <svg
      ref={svgRef}
      width={size}
      height={size}
      className={className}
      style={{ display: "block", flexShrink: 0 }}
    />
  );
}

export default ThinkingOrb;
