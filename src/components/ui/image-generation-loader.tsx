import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const COMPONENT_THEME = {
  "--ease-spring": "cubic-bezier(0.175, 0.885, 0.32, 1.275)",
  "--squircle-shadow": "0 24px 48px -12px oklch(0 0 0 / 0.32)",
} as React.CSSProperties;

const halftoneGlassSquircleVariants = cva(
  "relative inline-flex shrink-0 aspect-square items-center justify-center overflow-hidden select-none transition-transform duration-300 [transition-timing-function:var(--ease-spring)]",
  {
    variants: {
      variant: {
        default: "bg-transparent [filter:drop-shadow(var(--squircle-shadow))]",
        framed:
          "rounded-3xl border border-black/[0.08] dark:border-white/[0.1] bg-white/80 dark:bg-[#111111]/80 p-4 shadow-sm",
        matte: "rounded-2xl bg-black/95",
      },
      size: {
        sm: "h-36 w-36",
        md: "h-56 w-56",
        lg: "h-80 w-80",
        xl: "h-96 w-96",
        full: "h-full w-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "lg",
    },
  }
);

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

uniform vec2 u_resolution;
uniform float u_time;
uniform float u_dotScale;
uniform float u_dispersion;
uniform float u_bevel;
uniform float u_intensity;
uniform float u_matte;
uniform vec2 u_pointer;

const float TAU = 6.28318530718;
const float INV_SQRT2 = 0.70710678118;

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  vec2 p = (uv - 0.5) * 2.0;

  if (u_resolution.x > u_resolution.y) {
    p.x *= u_resolution.x / u_resolution.y;
  } else {
    p.y *= u_resolution.y / u_resolution.x;
  }

  // Rounded-squircle SDF matching the pillowed CRT tile silhouette
  vec2 boxHalf = vec2(0.92);
  float cornerRadius = 0.27;
  vec2 q = abs(p) - boxHalf + cornerRadius;
  float d = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - cornerRadius;

  float px = 2.0 / min(u_resolution.x, u_resolution.y);
  float shapeMask = 1.0 - smoothstep(-px * 1.25, px * 1.25, d);
  float outerAlpha = u_matte > 0.5 ? 1.0 : shapeMask;

  if (outerAlpha <= 0.0001) {
    gl_FragColor = vec4(0.0);
    return;
  }

  // Smooth C-infinity continuous-curvature outward bevel normal
  vec2 gradD = normalize(sign(p) * pow(abs(p) + 0.0001, vec2(3.0)));

  float edgeDist = max(-d, 0.0);
  float vignette = smoothstep(0.0, 0.095, edgeDist) * shapeMask;
  float bevelZone = 1.0 - smoothstep(0.0, 0.30, edgeDist);
  float bevelPull = pow(bevelZone, 2.1) * 0.42 * u_bevel;

  // Seamless 5.00-second cycle: 3x horizontal sweep + 1x orbital tilt & refraction
  float tau = TAU * fract(u_time / 5.0);
  float orbitAngle = tau + 0.73;

  vec2 pSample = p - u_pointer * 0.14;
  vec2 pRefract = pSample + gradD * bevelPull;

  float kx = 1.95;
  float ky = 0.42 + 1.62 * cos(orbitAngle);

  vec2 orbitPos = vec2(cos(orbitAngle - 0.35), sin(orbitAngle + 0.45)) * 0.55;
  float distOrbit = length(pRefract - orbitPos);
  float liquidWarp = 0.28 * sin(pRefract.x * 2.1 - pRefract.y * 1.6 + tau)
                   + 0.22 * exp(-distOrbit * distOrbit * 2.2);

  float basePhi = kx * pRefract.x + ky * pRefract.y + liquidWarp - 3.0 * tau + 0.72;

  // Optical prism chromatic dispersion magnified along the curved glass rim
  float disp = (0.055 + 0.46 * pow(bevelZone, 1.5)) * u_dispersion;
  float radialDisp = dot(gradD, vec2(0.35, 0.65)) * 0.16 * bevelZone * u_dispersion;

  float phiR = basePhi + disp + radialDisp;
  float phiG = basePhi;
  float phiB = basePhi - disp - radialDisp;

  vec3 wave = 0.5 + 0.5 * cos(vec3(phiR, phiG, phiB));
  vec3 lum = pow(wave, vec3(2.35));
  vec3 spec = pow(wave, vec3(7.5)) * 0.20;
  vec3 energy = clamp((lum * 0.86 + spec) * u_intensity, 0.0, 1.15);

  // 45-degree rotated RGB phosphor halftone lattice
  vec2 g = vec2(
    (p.x - p.y) * INV_SQRT2,
    (p.x + p.y) * INV_SQRT2
  ) * u_dotScale;

  vec2 cell = fract(g) - 0.5;
  float aa = max(px * u_dotScale * 1.15, 0.045);

  float dR = length(cell - vec2(-0.105, -0.035));
  float dG = length(cell - vec2( 0.000,  0.055));
  float dB = length(cell - vec2( 0.105, -0.035));

  vec3 radii = mix(vec3(0.22), vec3(0.41), clamp(energy, 0.0, 1.0));
  vec3 dots = vec3(
    1.0 - smoothstep(radii.r - aa, radii.r + aa, dR),
    1.0 - smoothstep(radii.g - aa, radii.g + aa, dG),
    1.0 - smoothstep(radii.b - aa, radii.b + aa, dB)
  );

  vec3 interDotGlow = energy * 0.16;
  vec3 glassFloor = vec3(0.014, 0.015, 0.018) * smoothstep(0.0, 0.22, edgeDist);
  vec3 color = (dots * energy * 0.94 + interDotGlow + glassFloor) * vignette;

  color *= vec3(0.97, 0.98, 1.02);
  color = clamp(color, 0.0, 1.0);

  // Premultiplied alpha output for clean compositing on both light and dark themes
  gl_FragColor = vec4(color * outerAlpha, outerAlpha);
}
`;

export interface HalftoneGlassSquircleProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof halftoneGlassSquircleVariants> {
  /** Render the root element as a Radix Slot */
  asChild?: boolean;
  /** Playback speed multiplier (1 = exact 5.00s seamless loop) */
  speed?: number;
  /** Halftone matrix density (40 = ~52 horizontal phosphor columns) */
  dotScale?: number;
  /** RGB chromatic prism dispersion strength along the curved glass rim */
  dispersion?: number;
  /** Pillowed squircle lens refraction curvature */
  bevel?: number;
  /** Metallic phosphor highlight intensity */
  intensity?: number;
  /** Pause the shader animation */
  paused?: boolean;
  /** Subtle pointer-reactive light refraction on hover */
  interactive?: boolean;
  /** Starting time offset in seconds within the 5.00s loop */
  initialTime?: number;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

const HalftoneGlassSquircle = React.forwardRef<
  HTMLDivElement,
  HalftoneGlassSquircleProps
>(
  (
    {
      className,
      variant = "default",
      size = "lg",
      asChild = false,
      style,
      speed = 1,
      dotScale = 40,
      dispersion = 1,
      bevel = 1,
      intensity = 1,
      paused = false,
      interactive = false,
      initialTime = 0,
      children,
      onPointerMove,
      onPointerLeave,
      ...props
    },
    ref
  ) => {
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const targetPointerRef = React.useRef({ x: 0, y: 0 });
    const currentPointerRef = React.useRef({ x: 0, y: 0 });

    const paramsRef = React.useRef({
      speed,
      dotScale,
      dispersion,
      bevel,
      intensity,
      paused,
      matte: variant === "matte" ? 1 : 0,
    });

    paramsRef.current = {
      speed,
      dotScale,
      dispersion,
      bevel,
      intensity,
      paused,
      matte: variant === "matte" ? 1 : 0,
    };

    React.useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const gl = canvas.getContext("webgl", {
        alpha: true,
        antialias: true,
        premultipliedAlpha: true,
        preserveDrawingBuffer: true,
      });
      if (!gl) return;

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      if (!vs || !fs) return;

      const program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);

      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return;
      }

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );

      const posLoc = gl.getAttribLocation(program, "a_position");
      const resLoc = gl.getUniformLocation(program, "u_resolution");
      const timeLoc = gl.getUniformLocation(program, "u_time");
      const dotScaleLoc = gl.getUniformLocation(program, "u_dotScale");
      const dispLoc = gl.getUniformLocation(program, "u_dispersion");
      const bevelLoc = gl.getUniformLocation(program, "u_bevel");
      const intensityLoc = gl.getUniformLocation(program, "u_intensity");
      const matteLoc = gl.getUniformLocation(program, "u_matte");
      const pointerLoc = gl.getUniformLocation(program, "u_pointer");

      const syncSize = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rect = canvas.getBoundingClientRect();
        const width = Math.max(1, Math.round(rect.width * dpr));
        const height = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
      };

      syncSize();
      const resizeObserver = new ResizeObserver(syncSize);
      resizeObserver.observe(canvas);

      let elapsed = initialTime;
      let lastTimestamp: number | null = null;
      let rafId = 0;

      const drawFrame = (now: number) => {
        if (lastTimestamp === null) {
          lastTimestamp = now;
        }
        const dt = Math.min((now - lastTimestamp) / 1000, 0.1);
        lastTimestamp = now;

        const current = paramsRef.current;
        if (!current.paused) {
          elapsed = (elapsed + dt * current.speed) % 5.0;
          if (elapsed < 0) elapsed += 5.0;
        }

        currentPointerRef.current.x +=
          (targetPointerRef.current.x - currentPointerRef.current.x) * 0.08;
        currentPointerRef.current.y +=
          (targetPointerRef.current.y - currentPointerRef.current.y) * 0.08;

        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

        gl.uniform2f(resLoc, canvas.width, canvas.height);
        gl.uniform1f(timeLoc, elapsed);
        gl.uniform1f(dotScaleLoc, current.dotScale);
        gl.uniform1f(dispLoc, current.dispersion);
        gl.uniform1f(bevelLoc, current.bevel);
        gl.uniform1f(intensityLoc, current.intensity);
        gl.uniform1f(matteLoc, current.matte);
        gl.uniform2f(
          pointerLoc,
          currentPointerRef.current.x,
          currentPointerRef.current.y
        );

        gl.drawArrays(gl.TRIANGLES, 0, 6);
        rafId = window.requestAnimationFrame(drawFrame);
      };

      // Render initial frame synchronously so thumbnails never capture an empty buffer
      drawFrame(performance.now());

      return () => {
        window.cancelAnimationFrame(rafId);
        resizeObserver.disconnect();
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      };
    }, [initialTime]);

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (interactive) {
        const rect = e.currentTarget.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
        const ny =
          -(((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1);
        targetPointerRef.current = { x: nx, y: ny };
      }
      onPointerMove?.(e);
    };

    const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
      targetPointerRef.current = { x: 0, y: 0 };
      onPointerLeave?.(e);
    };

    const canvasElement = (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none block h-full w-full"
      />
    );

    const Comp = asChild ? Slot : "div";

    if (asChild && React.isValidElement(children)) {
      const childElement = children as React.ReactElement<{
        children?: React.ReactNode;
      }>;
      return (
        <Comp
          ref={ref}
          className={cn(
            halftoneGlassSquircleVariants({ variant, size }),
            className
          )}
          style={{ ...COMPONENT_THEME, ...style }}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          {...props}
        >
          {React.cloneElement(childElement, {
            children: (
              <>
                {canvasElement}
                {childElement.props.children ? (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    {childElement.props.children}
                  </div>
                ) : null}
              </>
            ),
          })}
        </Comp>
      );
    }

    return (
      <Comp
        ref={ref}
        className={cn(
          halftoneGlassSquircleVariants({ variant, size }),
          className
        )}
        style={{ ...COMPONENT_THEME, ...style }}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        {...props}
      >
        {canvasElement}
        {children ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {children}
          </div>
        ) : null}
      </Comp>
    );
  }
);
HalftoneGlassSquircle.displayName = "HalftoneGlassSquircle";

export { HalftoneGlassSquircle, halftoneGlassSquircleVariants };
