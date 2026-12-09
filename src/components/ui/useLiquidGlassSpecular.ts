import { useEffect, useRef } from "react";
import { attachSpecularPointerHandlers } from "../../lib/liquidGlass";

/**
 * Lightweight hook that attaches pointer-tracking specular catchlight
 * coordinates (--lg-mx, --lg-my, --lg-hover) to any Liquid Glass element.
 */
export function useLiquidGlassSpecular<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    return attachSpecularPointerHandlers(ref.current);
  }, []);

  return ref;
}
