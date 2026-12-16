/**
 * Procedural SDF Liquid Glass Displacement & Specular Map Generator
 *
 * Adapted directly from the signed-distance-field refraction equations of
 * dashersw/liquid-glass-js (roundedRectDistance, pillDistance, circleDistance,
 * exponential edge/rim refraction falloff, cornerBoost, and ripple modulation).
 *
 * Produces compact data-URL displacement maps consumed by global SVG
 * <feDisplacementMap> backdrop filters for true 60fps real-time refraction of
 * live scrolling UI without per-frame html2canvas snapshots or WebGL context limits.
 */

export type GlassShape = "pill" | "card" | "circle";

export interface GlassOpticsParams {
  edgeIntensity: number;
  rimIntensity: number;
  edgeDistance: number;
  rimDistance: number;
  cornerBoost: number;
  rippleEffect: number;
}

export const DEFAULT_GLASS_OPTICS: GlassOpticsParams = {
  edgeIntensity: 0.014,
  rimIntensity: 0.055,
  edgeDistance: 0.16,
  rimDistance: 0.72,
  cornerBoost: 0.024,
  rippleEffect: 0.045,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function roundedRectDistance(
  px: number,
  py: number,
  w: number,
  h: number,
  radius: number
): number {
  const cx = w * 0.5;
  const cy = h * 0.5;
  const qx = Math.abs(px - cx) - (cx - radius);
  const qy = Math.abs(py - cy) - (cy - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius;
}

function pillDistanceAndNormal(
  px: number,
  py: number,
  w: number,
  h: number
): { dist: number; nx: number; ny: number } {
  const r = h * 0.5;
  const cy = h * 0.5;
  const startX = r;
  const endX = Math.max(r, w - r);
  const clampedX = clamp(px, startX, endX);
  const dx = px - clampedX;
  const dy = py - cy;
  const len = Math.hypot(dx, dy);
  const dist = len - r;
  if (len > 0.0001) {
    return { dist, nx: dx / len, ny: dy / len };
  }
  return { dist, nx: 0, ny: 1 };
}

function roundedRectNormal(
  px: number,
  py: number,
  w: number,
  h: number,
  radius: number
): { dist: number; nx: number; ny: number } {
  const dist = roundedRectDistance(px, py, w, h, radius);
  const eps = 0.75;
  const gx =
    roundedRectDistance(px + eps, py, w, h, radius) -
    roundedRectDistance(px - eps, py, w, h, radius);
  const gy =
    roundedRectDistance(px, py + eps, w, h, radius) -
    roundedRectDistance(px, py - eps, w, h, radius);
  const len = Math.hypot(gx, gy);
  if (len > 0.0001) {
    return { dist, nx: gx / len, ny: gy / len };
  }
  const dx = px - w * 0.5;
  const dy = py - h * 0.5;
  const dLen = Math.hypot(dx, dy) || 1;
  return { dist, nx: dx / dLen, ny: dy / dLen };
}

/**
 * Generates an RGBA displacement map encoded for SVG <feDisplacementMap>:
 *   R channel (128 = 0): X displacement along SDF surface normal
 *   G channel (128 = 0): Y displacement along SDF surface normal
 *   B channel (128 = 0): Neutral
 *   A channel (255)    : Full opacity
 */
export function buildGlassDisplacementDataUrl(
  shape: GlassShape,
  optics: Partial<GlassOpticsParams> = {}
): string {
  if (typeof document === "undefined") return "";

  const p: GlassOpticsParams = { ...DEFAULT_GLASS_OPTICS, ...optics };

  const dims =
    shape === "pill"
      ? { w: 192, h: 64, radius: 32 }
      : shape === "circle"
        ? { w: 96, h: 96, radius: 48 }
        : { w: 192, h: 128, radius: 28 };

  const canvas = document.createElement("canvas");
  canvas.width = dims.w;
  canvas.height = dims.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const img = ctx.createImageData(dims.w, dims.h);
  const data = img.data;
  const minDim = Math.min(dims.w, dims.h);

  // First pass: compute vector field and track peak magnitude for lossless normalization
  const vxArr = new Float32Array(dims.w * dims.h);
  const vyArr = new Float32Array(dims.w * dims.h);
  let maxMag = 0.0001;

  for (let y = 0; y < dims.h; y++) {
    const py = y + 0.5;
    const coordY = py / dims.h;
    for (let x = 0; x < dims.w; x++) {
      const px = x + 0.5;
      const coordX = px / dims.w;
      const idx = y * dims.w + x;

      let sdf: { dist: number; nx: number; ny: number };
      if (shape === "pill") {
        sdf = pillDistanceAndNormal(px, py, dims.w, dims.h);
      } else if (shape === "circle") {
        const dx = px - dims.w * 0.5;
        const dy = py - dims.h * 0.5;
        const len = Math.hypot(dx, dy);
        sdf = {
          dist: len - dims.radius,
          nx: len > 0.0001 ? dx / len : 0,
          ny: len > 0.0001 ? dy / len : 1,
        };
      } else {
        sdf = roundedRectNormal(px, py, dims.w, dims.h, dims.radius);
      }

      // Distance inside the boundary (0 at rim, grows inward)
      const distInside = Math.max(-sdf.dist, 0);
      const distNorm = distInside / minDim;

      // Exact liquid-glass-js exponential refraction falloffs
      const edgeTerm = Math.exp(-distInside * p.edgeDistance) * p.edgeIntensity;
      const rimTerm = Math.exp(-distInside * p.rimDistance) * p.rimIntensity;

      const cornerProxX = Math.min(coordX, 1 - coordX);
      const cornerProxY = Math.min(coordY, 1 - coordY);
      const cornerNorm = Math.max(cornerProxX, cornerProxY) * minDim;
      const cornerTerm = Math.exp(-cornerNorm * 0.3) * p.cornerBoost;

      const totalNormalMag = edgeTerm + rimTerm + cornerTerm;

      // Subtle tangential caustic micro-ripple along the curved rim
      const perpX = -sdf.ny;
      const perpY = sdf.nx;
      const ripple =
        Math.sin(distNorm * 24.0) * p.rippleEffect * Math.exp(-distInside * p.rimDistance);

      // Softly fade to neutral outside the SDF boundary to avoid edge seam artifacts
      const insideMask = sdf.dist <= 1.5 ? 1 : 0;

      const vx = (sdf.nx * totalNormalMag + perpX * ripple) * insideMask;
      const vy = (sdf.ny * totalNormalMag + perpY * ripple) * insideMask;

      vxArr[idx] = vx;
      vyArr[idx] = vy;

      const mag = Math.max(Math.abs(vx), Math.abs(vy));
      if (mag > maxMag) maxMag = mag;
    }
  }

  // Second pass: quantize to 8-bit centered at 128
  for (let i = 0; i < vxArr.length; i++) {
    const o = i * 4;
    const r = Math.round(128 + clamp(vxArr[i] / maxMag, -1, 1) * 124);
    const g = Math.round(128 + clamp(vyArr[i] / maxMag, -1, 1) * 124);
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = 128;
    data[o + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}

/**
 * Updates CSS custom properties (--lg-mx, --lg-my, --lg-hover) on any
 * interactive glass element so specular catchlights track pointer/touch motion.
 */
export function attachSpecularPointerHandlers(el: HTMLElement | null): () => void {
  if (!el) return () => {};
  // Skip hover catchlight tracking on touch devices to avoid layout reads during scroll/taps
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(pointer: coarse)").matches
  ) {
    return () => {};
  }

  let rafId = 0;
  let nextX = 50;
  let nextY = 0;

  const commit = () => {
    rafId = 0;
    el.style.setProperty("--lg-mx", `${nextX.toFixed(1)}%`);
    el.style.setProperty("--lg-my", `${nextY.toFixed(1)}%`);
  };

  const onPointerMove = (e: PointerEvent) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    nextX = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
    nextY = clamp(((e.clientY - rect.top) / rect.height) * 100, 0, 100);
    if (!rafId) {
      rafId = requestAnimationFrame(commit);
    }
  };

  const onPointerEnter = () => {
    el.style.setProperty("--lg-hover", "1");
  };

  const onPointerLeave = () => {
    el.style.setProperty("--lg-hover", "0");
  };

  el.addEventListener("pointermove", onPointerMove, { passive: true });
  el.addEventListener("pointerenter", onPointerEnter, { passive: true });
  el.addEventListener("pointerleave", onPointerLeave, { passive: true });

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    el.removeEventListener("pointermove", onPointerMove);
    el.removeEventListener("pointerenter", onPointerEnter);
    el.removeEventListener("pointerleave", onPointerLeave);
  };
}
