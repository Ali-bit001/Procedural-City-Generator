/**
 * The sky: one shader dome drawn behind everything.
 *   day   - a blue gradient to a hazy horizon, the sun with its glow, drifting sunlit clouds
 *   night - a deep blue-black, twinkling stars (brighter and denser along a faint Milky Way), the moon
 *           with its seas, a halo and a soft terminator, and dim clouds lit by the moon and the city
 * The sun and the moon sit where the scene's directional light comes from, so shadows agree with them.
 * Fog should use `horizon`, so the land fades into the sky.
 *
 * The dome is drawn last among the opaque things, at the far plane: its pixels run only where nothing
 * else was drawn.
 */
import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  p.z = p.w * 0.99999;
  gl_Position = p;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uLightDir;
uniform float uNight;
uniform float uTime;
uniform float uCloud;
varying vec3 vDir;

float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 h33(vec3 p3) { p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), u.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p, int oct) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    if (i >= oct) break;
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}

// One star per lit cell of a 3D grid laid over the sky sphere (radius K). Each star keeps at least a
// pixel's size but dims as it shrinks, so the field doesn't sparkle as the camera turns.
vec3 starLayer(vec3 d, float K, float share, float gain) {
  vec3 p = d * K;
  vec3 c = floor(p);
  vec3 h = h33(c);
  if (h.x > share) return vec3(0.0);
  vec3 sp = normalize(c + 0.25 + 0.5 * h33(c + 7.1)) * K;
  float dist = length(p - sp);
  float px = length(fwidth(p));
  float r = mix(0.035, 0.11, h.y * h.y * h.y);
  float R = max(r, px * 0.9);
  float b = (r * r) / (R * R) * smoothstep(R, R * 0.25, dist);
  float tw = 0.65 + 0.35 * sin(uTime * (1.3 + 3.0 * h.z) + h.y * 40.0);
  vec3 tint = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.86, 0.68), h.z);
  return tint * b * tw * gain * (0.5 + 2.2 * h.y * h.y * h.y * h.y);
}

void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  float up = clamp(y, 0.0, 1.0);
  float t = pow(up, 0.5);
  vec3 col = mix(uHorizon, uZenith, t);
  float sd = dot(d, uLightDir);
  float day = 1.0 - uNight;

  if (day > 0.0) {
    // Sun: a bright disc, a tight glow, a wide warm haze low down towards it.
    float s = max(sd, 0.0);
    col += day * (vec3(1.0, 0.86, 0.62) * (pow(s, 6.0) * 0.18 * (1.0 - t * 0.6) + pow(s, 200.0) * 0.6));
    col += day * vec3(7.0, 6.4, 5.4) * smoothstep(0.99955, 0.99975, sd);
  }
  if (uNight > 0.0) {
    float fade = smoothstep(0.0, 0.1, y);
    // The Milky Way: a faint cloudy band, and more stars along it.
    vec3 mwN = normalize(vec3(0.62, 0.78, -0.1));
    float band = exp(-pow(dot(d, mwN), 2.0) / 0.03);
    vec3 bt = normalize(cross(mwN, vec3(0.0, 1.0, 0.0)));
    vec2 bq = vec2(atan(dot(d, bt), dot(d, cross(mwN, bt))) * 2.2, dot(d, mwN) * 4.5);
    if (band > 0.03) {
      float dust = fbm(bq * 2.0, 3);
      col += uNight * fade * band * (0.35 + 0.65 * smoothstep(0.3, 0.75, dust)) * vec3(0.055, 0.06, 0.09);
    }
    vec3 st = starLayer(d, 70.0, 0.14, 1.0);
    // A dust of fainter stars along the Milky Way.
    if (band > 0.08) st += starLayer(d, 150.0, 0.3 * band, 0.45);
    // The moon's glow hides the faint stars round it.
    st *= 1.0 - smoothstep(0.985, 0.9995, sd) * 0.9;
    col += uNight * fade * st;
    // Moon: a lit sphere (waxing gibbous) with darker seas, earthshine on its dark side, and a halo.
    float mr = 0.024;
    vec3 right = normalize(cross(uLightDir, vec3(0.0, 1.0, 0.0)));
    vec3 mup = cross(right, uLightDir);
    vec2 q = vec2(dot(d, right), dot(d, mup)) / mr;
    float r2 = dot(q, q);
    float s = max(sd, 0.0);
    col += uNight * vec3(0.42, 0.5, 0.68) * (pow(s, 900.0) * 0.35 + pow(s, 60.0) * 0.05 + pow(s, 8.0) * 0.015);
    if (sd > 0.0 && r2 < 1.1) {
      vec3 n = vec3(q, sqrt(max(0.0, 1.0 - r2)));
      float lit = smoothstep(-0.05, 0.25, dot(n, normalize(vec3(0.5, 0.25, 0.83))));
      float seas = fbm(q * 2.6 + 3.7, 4);
      vec3 surf = vec3(0.98, 0.96, 0.9) * (0.62 + 0.45 * smoothstep(0.38, 0.62, seas));
      vec3 moon = surf * (0.05 + 1.35 * lit) * (0.85 + 0.15 * n.z);
      col = mix(col, moon, uNight * smoothstep(1.0, 0.94, r2));
    }
  }

  // Clouds: a layer overhead, seen in perspective, drifting with the wind.
  if (y > 0.0 && uCloud > 0.0) {
    vec2 uv = d.xz / (y + 0.1) * 0.9 + uTime * vec2(0.004, 0.0015);
    float cov = mix(0.74, 0.3, uCloud);
    // The two big octaves first: where even the finer ones couldn't make a cloud, stop there.
    vec2 p2 = uv * 2.03 + vec2(17.1, 9.2);
    float n = 0.5 * vnoise(uv) + 0.25 * vnoise(p2);
    float c = 0.0;
    if (n + 0.22 > cov) {
      n += 0.25 * fbm(p2 * 2.03 + vec2(17.1, 9.2), 3);
      c = smoothstep(cov, cov + 0.18, n) * smoothstep(0.0, 0.12, y);
    }
    if (c > 0.001) {
      // Thinner towards the light: brighter there, greyer underneath.
      float n2 = fbm(uv + normalize(uLightDir.xz + 1e-4) * 0.09, 2);
      float lightAmt = clamp(0.6 + (n - n2) * 4.0, 0.0, 1.0);
      vec3 dayC = mix(vec3(0.6, 0.65, 0.72), vec3(1.0, 0.99, 0.97), lightAmt);
      dayC += vec3(1.0, 0.88, 0.66) * pow(max(sd, 0.0), 10.0) * 0.6 * (1.0 - c);
      vec3 nightC = mix(vec3(0.035, 0.04, 0.06), vec3(0.13, 0.145, 0.2), lightAmt);
      nightC += vec3(0.4, 0.46, 0.58) * pow(max(sd, 0.0), 24.0) * 0.5 * lightAmt;
      // The city's glow on the undersides, strongest low down.
      nightC += vec3(0.06, 0.04, 0.03) * (1.0 - t);
      vec3 cc = mix(dayC, nightC, uNight);
      cc = mix(uHorizon, cc, smoothstep(0.0, 0.3, y));
      col = mix(col, cc, c * 0.94);
    }
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const DAY = { zenith: new THREE.Color('#4a86c4'), horizon: new THREE.Color('#c2d9e8') };
const NIGHT = { zenith: new THREE.Color('#02040b'), horizon: new THREE.Color('#151a2c') };

export class Sky {
  readonly mesh: THREE.Mesh;
  /** The colour at the horizon: use it for the fog and the clear colour. */
  readonly horizon = DAY.horizon.clone();
  private readonly mat: THREE.ShaderMaterial;

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uZenith: { value: DAY.zenith.clone() },
        uHorizon: { value: this.horizon },
        uLightDir: { value: new THREE.Vector3(0.5, 0.6, 0.5).normalize() },
        uNight: { value: 0 },
        uTime: { value: 0 },
        uCloud: { value: 0.5 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), this.mat);
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    // Last among the opaque things, so it only fills what's left.
    this.mesh.renderOrder = 1e6;
    this.mesh.raycast = () => {};
    this.mesh.onBeforeRender = () => {
      this.mat.uniforms.uTime.value = performance.now() / 1000;
    };
  }

  setNight(on: boolean): void {
    const c = on ? NIGHT : DAY;
    (this.mat.uniforms.uZenith.value as THREE.Color).copy(c.zenith);
    this.horizon.copy(c.horizon);
    this.mat.uniforms.uNight.value = on ? 1 : 0;
  }

  /** Direction towards the sun by day, the moon by night. */
  setLight(dir: THREE.Vector3): void {
    (this.mat.uniforms.uLightDir.value as THREE.Vector3).copy(dir).normalize();
  }

  /** 0 = clear sky, 1 = mostly cloudy. */
  setClouds(amount: number): void {
    this.mat.uniforms.uCloud.value = THREE.MathUtils.clamp(amount, 0, 1);
  }
}
