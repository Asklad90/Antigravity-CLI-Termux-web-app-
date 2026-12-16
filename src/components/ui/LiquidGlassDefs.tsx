import { useEffect, useMemo, useState } from "react";
import {
  buildGlassDisplacementDataUrl,
  DEFAULT_GLASS_OPTICS,
} from "../../lib/liquidGlass";
import { getGlassPreset, type LiquidGlassPresetId } from "../../lib/storage";

interface LiquidGlassDefsProps {
  presetId: LiquidGlassPresetId;
}

/**
 * Mounts hidden global SVG optical refraction filters (#lg-refract-pill,
 * #lg-refract-card, #lg-refract-circle) driven by dashersw/liquid-glass-js
 * SDF edge/rim refraction maps.
 *
 * Applied in Chromium / Android WebView via CSS backdrop-filter:
 *   backdrop-filter: url(#lg-refract-pill) blur(...) saturate(...)
 * for smooth 60fps real-time refraction of live scrolling content behind glass.
 */
export function LiquidGlassDefs({ presetId }: LiquidGlassDefsProps) {
  const preset = getGlassPreset(presetId);
  const [maps, setMaps] = useState<{
    pill: string;
    card: string;
    circle: string;
  } | null>(null);

  const opticsKey = `${preset.rimIntensity}:${preset.edgeIntensity}`;

  useEffect(() => {
    const isDesktopFinePointer =
      typeof window !== "undefined" &&
      window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;

    if (preset.id !== "prism" || !isDesktopFinePointer) {
      setMaps(null);
      return;
    }
    const optics = {
      ...DEFAULT_GLASS_OPTICS,
      rimIntensity: preset.rimIntensity,
      edgeIntensity: preset.edgeIntensity,
    };
    setMaps({
      pill: buildGlassDisplacementDataUrl("pill", optics),
      card: buildGlassDisplacementDataUrl("card", optics),
      circle: buildGlassDisplacementDataUrl("circle", optics),
    });
  }, [preset.id, opticsKey]);

  const filterSpecs = useMemo(() => {
    if (!maps || preset.id === "off") return [];
    const s = preset.displacementScale;
    return [
      { id: "lg-refract-pill", href: maps.pill, scale: s },
      { id: "lg-refract-card", href: maps.card, scale: Math.round(s * 0.8) },
      { id: "lg-refract-circle", href: maps.circle, scale: Math.round(s * 1.1) },
    ];
  }, [maps, preset.id, preset.displacementScale]);

  if (filterSpecs.length === 0) return null;

  return (
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      style={{
        position: "fixed",
        width: 0,
        height: 0,
        pointerEvents: "none",
        overflow: "hidden",
      }}
    >
      <defs>
        {filterSpecs.map((spec) => (
          <filter
            key={spec.id}
            id={spec.id}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            colorInterpolationFilters="sRGB"
          >
            <feImage
              href={spec.href}
              x="0"
              y="0"
              width="100%"
              height="100%"
              preserveAspectRatio="none"
              result="dispMap"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="dispMap"
              scale={spec.scale}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        ))}
      </defs>
    </svg>
  );
}
