import { useEffect, useRef } from "react";

/**
 * Ambient background: light through glass.
 *
 * The same optical-caustics model as the HyperLynx website, rendered ONCE as a
 * still frame behind the app and redrawn only when the window changes size or
 * the theme tokens change. No animation loop, so it costs nothing while you
 * work. Colours come from CSS tokens (--ambient-shade, --ambient-light,
 * --ambient-strength), which is what lets a dark theme restyle it later.
 *
 * Without WebGL it falls back to plain CSS gradients with the same composition.
 */

const VERTEX = /* glsl */ `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

/*
 * A smooth height field stands in for a glass surface. Light bent through it
 * arrives with density 1 / |det(Id + k·H)| (H = Hessian of the height). Where
 * the determinant nears zero rays fold over and form thin bright curves; where
 * it is large, light spreads and the surface sits in soft shade.
 */
const FRAGMENT = /* glsl */ `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;
uniform float uTime;
uniform float uScale;
uniform float uSoft;
uniform float uContrast;
uniform float uAmount;
uniform vec2 uFocus;
uniform vec3 uShade;
uniform vec3 uLight;

float height(vec2 p, float t) {
  vec2 q = p + 0.32 * vec2(sin(p.y * 0.83 + t * 0.61), sin(p.x * 0.71 - t * 0.53));
  float s = 0.0;
  s += 0.50 * sin(dot(q, vec2( 0.96,  0.28)) * 1.70 + t * 0.90);
  s += 0.42 * sin(dot(q, vec2(-0.41,  0.91)) * 2.13 - t * 0.70 + 1.3);
  s += 0.31 * sin(dot(q, vec2( 0.79, -0.61)) * 2.87 + t * 1.07 + 2.1);
  s += 0.24 * sin(dot(q, vec2(-0.94, -0.34)) * 3.71 - t * 0.47 + 0.7);
  s += 0.16 * sin(dot(q, vec2( 0.13,  0.99)) * 4.93 + t * 1.29 + 4.0);
  return s;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  uv.y = 1.0 - uv.y;
  float aspect = uRes.x / uRes.y;

  // One concentrated region, a softer one toward the bottom, clear elsewhere.
  vec2 d1 = (uv - uFocus) * vec2(aspect, 1.0);
  vec2 d2 = (uv - vec2(uFocus.x - 0.18, 1.0)) * vec2(aspect, 1.0);
  float region = exp(-dot(d1, d1) / 0.30) + 0.6 * exp(-dot(d2, d2) / 0.16);
  region = clamp(region, 0.0, 1.0);
  if (region * uAmount < 0.004) { gl_FragColor = vec4(0.0); return; }

  vec2 p = vec2(uv.x * aspect, uv.y) * (2.6 / uScale);
  float t = uTime;
  float e = 0.018;

  float c   = height(p, t);
  float hx1 = height(p + vec2(e, 0.0), t);
  float hx0 = height(p - vec2(e, 0.0), t);
  float hy1 = height(p + vec2(0.0, e), t);
  float hy0 = height(p - vec2(0.0, e), t);
  float hxx = (hx1 - 2.0 * c + hx0) / (e * e);
  float hyy = (hy1 - 2.0 * c + hy0) / (e * e);
  float hxy = (height(p + vec2(e, e), t) - height(p + vec2(e, -e), t)
             - height(p + vec2(-e, e), t) + height(p + vec2(-e, -e), t)) / (4.0 * e * e);

  float k = mix(0.175, 0.13, uSoft);
  float det = (1.0 + k * hxx) * (1.0 + k * hyy) - k * k * hxy * hxy;
  float density = 1.0 / max(abs(det), mix(0.035, 0.16, uSoft));

  float light = clamp((density - 1.5) * 0.28 * uContrast, 0.0, 1.0);
  light = pow(light, mix(0.6, 1.2, uSoft));
  float spread = clamp((1.0 - density) * 2.0, 0.0, 1.0);

  float shadow = (0.13 + 0.09 * spread) * uContrast * region * uAmount;
  float aShade = shadow * (1.0 - light);
  float aLight = 0.9 * light * region * uAmount;

  float a = aShade + aLight - aShade * aLight;
  vec3 premult = uShade * aShade * (1.0 - aLight) + uLight * aLight;
  gl_FragColor = vec4(premult, a);
}
`;

/** Art direction. A still frame, so `time` simply picks which frame. */
const LOOK = {
  time: 14.5,
  scale: 1.15,
  softness: 0.2,
  contrast: 0.4 + 0.8 * 1.6,
  focus: [0.8, 0.28] as const,
  /** Drawn small and upscaled: the browser's smoothing is part of the softness. */
  renderScale: { desktop: 0.5, mobile: 0.33 },
};

function readTriplet(style: CSSStyleDeclaration, name: string, fallback: [number, number, number]) {
  const parts = style.getPropertyValue(name).trim().split(/\s+/).map(Number);
  return parts.length === 3 && parts.every((n) => Number.isFinite(n))
    ? (parts as [number, number, number])
    : fallback;
}

export function Ambient() {
  const root = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = root.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    const setFallback = (on: boolean) => {
      host.dataset.fallback = on ? "true" : "false";
    };

    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    });
    if (!gl) {
      setFallback(true);
      return;
    }

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    if (!vs || !fs || !program) {
      setFallback(true);
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setFallback(true);
      return;
    }
    gl.useProgram(program);

    // One triangle that covers the whole surface.
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const small = window.matchMedia("(max-width: 767.98px)");

    const draw = () => {
      const style = getComputedStyle(host);
      const strength = Number(style.getPropertyValue("--ambient-strength")) || 0;
      const scale = small.matches ? LOOK.renderScale.mobile : LOOK.renderScale.desktop;
      const w = Math.max(1, Math.round(host.clientWidth * scale));
      const h = Math.max(1, Math.round(host.clientHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (strength <= 0) return;

      gl.uniform2f(uniform("uRes"), w, h);
      gl.uniform1f(uniform("uTime"), LOOK.time);
      gl.uniform1f(uniform("uScale"), LOOK.scale);
      gl.uniform1f(uniform("uSoft"), LOOK.softness);
      gl.uniform1f(uniform("uContrast"), LOOK.contrast);
      gl.uniform1f(uniform("uAmount"), Math.min(1, strength));
      gl.uniform2f(uniform("uFocus"), LOOK.focus[0], LOOK.focus[1]);
      gl.uniform3f(uniform("uShade"), ...readTriplet(style, "--ambient-shade", [0.52, 0.52, 0.5]));
      gl.uniform3f(uniform("uLight"), ...readTriplet(style, "--ambient-light", [1, 0.997, 0.99]));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    setFallback(false);
    draw();

    // Redraw only when something that affects the picture changes.
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(host);
    const themeObserver = new MutationObserver(schedule);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class", "style"],
    });
    const onLost = (e: Event) => {
      e.preventDefault();
      setFallback(true);
    };
    canvas.addEventListener("webglcontextlost", onLost);

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      themeObserver.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
    };
  }, []);

  return (
    <div ref={root} className="ambient" aria-hidden="true" data-fallback="false">
      <canvas ref={canvasRef} className="ambient__canvas" />
      <div className="ambient__fallback" />
    </div>
  );
}
