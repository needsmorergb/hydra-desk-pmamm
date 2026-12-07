// GLSL ES 3.00 shaders for the 3D Bathymetric pm-AMM Gaussian Invariant surface.

export const SURFACE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aGrid;

uniform mat4  uViewProj;
uniform float uTime;
uniform float uYesProb;
uniform float uAmmU;
uniform float uSpotDelta;
uniform float uTauNow;
uniform vec2  uPointer;
uniform float uTradePulse;
uniform float uPulseSide;
uniform float uReducedMotion;

out vec2  vGrid;
out float vHeight;
out vec3  vNormal;
out vec3  vWorldPos;
out float vPulseRing;

float pdf(float z) {
  return 0.39894228 * exp(-0.5 * z * z);
}

float evalHeight(float u, float tau, out float ringOut) {
  float lDecay = sqrt(max(tau, 0.04));
  float sigma  = 0.72 + 0.42 * lDecay;
  float uShift = u - uAmmU * 0.35;
  float gauss  = 2.35 * lDecay * pdf(uShift / sigma);
  float skew   = 0.14 * (uYesProb - 0.5) * tanh(u * 0.85) * lDecay;
  float mot    = 1.0 - uReducedMotion;
  float swell  = mot * 0.045 * lDecay * (
    sin(u * 1.4 + uTime * 0.42) * cos(tau * 4.8 - uTime * 0.28)
    + 0.5 * sin(u * 2.7 - tau * 3.1 + uTime * 0.61)
  );
  float d = length(vec2((u - uAmmU) * 0.75, (tau - uTauNow) * 3.2));
  float rWave = (1.0 - uTradePulse) * 3.8;
  float ring = exp(-pow((d - rWave) * 4.2, 2.0)) * uTradePulse;
  float pulseDisp = mot * 0.22 * ring * sin((d - rWave) * 14.0);
  ringOut = ring;
  return gauss + skew + swell + pulseDisp;
}

void main() {
  float u = aGrid.x;
  float tau = aGrid.y;
  float ring = 0.0;
  float h = evalHeight(u, tau, ring);

  float du = 0.04, dt = 0.015, dummy;
  float hx = evalHeight(u + du, tau, dummy) - evalHeight(u - du, tau, dummy);
  float hz = evalHeight(u, tau + dt, dummy) - evalHeight(u, tau - dt, dummy);
  vec3 n = normalize(vec3(-hx / (2.0 * du * 1.15), 1.0, -hz / (2.0 * dt * 5.2)));

  vec3 worldPos = vec3(u * 1.15, h - 0.35, (tau - 0.5) * -5.2);
  vGrid = aGrid;
  vHeight = h;
  vNormal = n;
  vWorldPos = worldPos;
  vPulseRing = ring;

  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const SURFACE_FRAG = `#version 300 es
precision highp float;

uniform float uTime;
uniform float uYesProb;
uniform float uAmmU;
uniform float uSpotDelta;
uniform float uTauNow;
uniform vec2  uPointer;
uniform float uTradePulse;
uniform float uPulseSide;
uniform float uReducedMotion;
uniform vec3  uCamPos;

in vec2  vGrid;
in float vHeight;
in vec3  vNormal;
in vec3  vWorldPos;
in float vPulseRing;

out vec4 fragColor;

const vec3 COL_ABYSS  = vec3(0.004, 0.027, 0.059);
const vec3 COL_TRENCH = vec3(0.035, 0.086, 0.173);
const vec3 COL_DEEP   = vec3(0.098, 0.341, 0.616);
const vec3 COL_ACCENT = vec3(0.294, 0.631, 0.894);
const vec3 COL_ICE    = vec3(0.651, 0.824, 0.976);
const vec3 COL_POS    = vec3(0.000, 1.000, 0.616);
const vec3 COL_NEG    = vec3(1.000, 0.165, 0.373);

void main() {
  float u = vGrid.x;
  float tau = vGrid.y;
  float hNorm = clamp(vHeight / 1.05, 0.0, 1.0);

  vec3 V = normalize(uCamPos - vWorldPos);
  float fresnel = pow(1.0 - max(dot(normalize(vNormal), V), 0.0), 3.0);
  vec3 col = mix(COL_ABYSS, COL_TRENCH, hNorm * 0.85);
  col += COL_DEEP * (0.28 * hNorm + 0.35 * fresnel);

  float isoVal = vHeight * 14.0;
  float isoFw  = max(fwidth(isoVal), 1e-4);
  float iso    = 1.0 - smoothstep(0.0, 1.35, abs(fract(isoVal - 0.5) - 0.5) / isoFw);
  col += mix(COL_DEEP, COL_ACCENT, hNorm) * iso * (0.22 + 0.45 * hNorm);

  vec2 gc = vec2(u * 2.0, tau * 8.0);
  vec2 g  = abs(fract(gc - 0.5) - 0.5) / max(fwidth(gc), vec2(1e-4));
  float grid = 1.0 - smoothstep(0.0, 1.25, min(g.x, g.y));
  col += COL_ACCENT * grid * 0.085;

  float dAmm = abs(u - uAmmU);
  float ammCore = exp(-pow(dAmm / 0.028, 2.0));
  float ammHalo = exp(-pow(dAmm / 0.18, 2.0));
  col += COL_ACCENT * ammHalo * 0.28 + COL_ICE * ammCore * 0.72;

  float dNode = length(vec2((u - uAmmU) * 1.6, (tau - uTauNow) * 5.0));
  float beacon = exp(-dNode * dNode * 6.0);
  col += COL_ICE * beacon * 0.65;

  float uSpotU = uSpotDelta * 2.5;
  float dSpot = abs(u - uSpotU);
  float dash = smoothstep(0.35, 0.55, fract(tau * 18.0 - uTime * 0.35 * (1.0 - uReducedMotion)));
  float spotLine = exp(-pow(dSpot / 0.024, 2.0)) * (0.35 + 0.65 * dash);
  vec3 edgeCol = (uSpotU >= uAmmU) ? COL_POS : COL_NEG;
  col += mix(COL_ICE, edgeCol, 0.55) * spotLine * 0.55;

  float gap = abs(uSpotU - uAmmU);
  if (gap > 0.08) {
    float lo = min(uAmmU, uSpotU), hi = max(uAmmU, uSpotU);
    float inBand = smoothstep(lo - 0.04, lo + 0.04, u) * (1.0 - smoothstep(hi - 0.04, hi + 0.04, u));
    col += edgeCol * inBand * clamp(gap * 0.35, 0.0, 0.16);
  }

  if (uTradePulse > 0.002 && abs(uPulseSide) > 0.1) {
    vec3 pCol = (uPulseSide > 0.0) ? COL_POS : COL_NEG;
    col += pCol * vPulseRing * (0.32 + 0.65 * iso);
  }

  float edgeU   = 1.0 - smoothstep(2.15, 3.18, abs(u));
  float edgeTau = smoothstep(0.06, 0.18, tau) * (1.0 - smoothstep(0.72, 1.0, tau));
  float alpha   = clamp(edgeU * edgeTau * (0.48 + 0.52 * hNorm + 0.35 * ammHalo + 0.35 * vPulseRing), 0.0, 0.92);

  col = min(col, vec3(0.78));
  fragColor = vec4(col * alpha, alpha);
}
`;

export const NODES_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aSeed; // x = u, y = tau, z = phase

uniform mat4  uViewProj;
uniform float uTime;
uniform float uAmmU;
uniform float uReducedMotion;

out float vGlow;

float pdf(float z) { return 0.39894228 * exp(-0.5 * z * z); }

void main() {
  float mot = 1.0 - uReducedMotion;
  float u = aSeed.x + mot * 0.12 * sin(uTime * 0.28 + aSeed.z);
  float tau = aSeed.y;
  float lDecay = sqrt(max(tau, 0.04));
  float sigma = 0.72 + 0.42 * lDecay;
  float h = 2.35 * lDecay * pdf((u - uAmmU * 0.35) / sigma) + 0.12 + 0.08 * sin(uTime * 0.65 + aSeed.z * 2.0) * mot;
  vec3 pos = vec3(u * 1.15, h - 0.35, (tau - 0.5) * -5.2);
  gl_Position = uViewProj * vec4(pos, 1.0);
  gl_PointSize = clamp(18.0 / max(gl_Position.w, 1.0), 2.0, 5.5);
  float nearAmm = exp(-pow((u - uAmmU) / 0.9, 2.0));
  vGlow = (0.28 + 0.72 * nearAmm) * (0.65 + 0.35 * sin(uTime * 1.1 + aSeed.z));
}
`;

export const NODES_FRAG = `#version 300 es
precision highp float;
in float vGlow;
out vec4 fragColor;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.0, d) * vGlow * 0.48;
  vec3 c = mix(vec3(0.294, 0.631, 0.894), vec3(0.651, 0.824, 0.976), smoothstep(0.4, 0.0, d));
  fragColor = vec4(c * a, a);
}
`;
