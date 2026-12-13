import { computeScope, type HistogramData, type ScopeData, type ScopeKind } from './scopes'
import { hueToRgb } from './adjustments'
import type { FaceMask } from './faceMask'
import type { Spot } from './types'
import type { Adjustments } from './types'
import { buildToneLut, hasTone, toHalf } from './curves'
import { frameSize } from './geometry'
import { buildWarp, liquifyKey } from './liquify'

/** Matriz da calibração (primárias com matiz e saturação próprias), em coluna, preservando o branco. */
export function calibrationMatrix(a: Partial<Adjustments>): number[] | undefined {
  const sets: [number, number, number][] = [
    [0, a.calRedHue ?? 0, a.calRedSat ?? 0],
    [120, a.calGreenHue ?? 0, a.calGreenSat ?? 0],
    [240, a.calBlueHue ?? 0, a.calBlueSat ?? 0],
  ]
  if (sets.every(([, h, s]) => !h && !s)) return undefined
  const cols = sets.map(([base, h, s]) => {
    const c = hueToRgb(base + (h / 100) * 30)
    const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    const k = 1 + (s / 100) * 0.6
    return c.map((v) => l + (v - l) * k)
  })
  // Linhas = canais de saída; cada linha soma 1 para o cinza continuar cinza.
  const m = [0, 1, 2].map((row) => cols.map((col) => col[row]))
  for (const row of m) {
    const sum = row[0] + row[1] + row[2]
    for (let i = 0; i < 3; i++) row[i] /= sum || 1
  }
  // WebGL lê a matriz por coluna.
  const out: number[] = []
  for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) out.push(m[row][col])
  return out
}

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_out;
void main() {
  v_out = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

// Passo de retoque de manchas: gera uma cópia da imagem com os pontos corrigidos, que o passo
// principal usa no lugar do original (assim pele, nitidez e desfoque já veem a foto limpa).
const HEAL_VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

const HEAL_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_img;
uniform int u_n;
uniform vec4 u_spot[32]; // x, y, raio (largura), suavidade 0..1
uniform vec3 u_src[32];  // deslocamento da origem (uv) e modo (1 = corrigir)
uniform float u_aspect;  // altura / largura
uniform float u_maxLod;
uniform float u_width;
uniform sampler2D u_fill; // preenchimento de remover objeto/tatuagem (alfa negativo = tatuagem)
uniform vec4 u_fillRect;
uniform int u_hasFill;

vec3 ring(vec2 c, float r, float lod) {
  vec3 a = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = float(i) * 0.523599;
    a += textureLod(u_img, c + vec2(cos(t), sin(t) / u_aspect) * r * 1.2, lod).rgb;
  }
  return a / 12.0;
}

void main() {
  vec3 c = textureLod(u_img, v_uv, 0.0).rgb;
  for (int i = 0; i < 32; i++) {
    if (i >= u_n) break;
    vec4 s = u_spot[i];
    vec2 d = v_uv - s.xy;
    d.y *= u_aspect;
    float w = 1.0 - smoothstep(s.z * (1.0 - s.w * 0.9), s.z, length(d));
    if (w <= 0.0) continue;
    vec2 off = u_src[i].xy;
    vec3 col = textureLod(u_img, v_uv + off, 0.0).rgb;
    if (u_src[i].z > 0.5) {
      // Corrigir: textura da origem com a luz e a cor do entorno do destino.
      float lod = clamp(log2(max(1.0, s.z * u_width * 0.6)), 0.0, u_maxLod);
      col += ring(s.xy, s.z, lod) - ring(s.xy + off, s.z, lod);
    }
    c = mix(c, col, w);
  }
  if (u_hasFill == 1) {
    vec2 f = (v_uv - u_fillRect.xy) / u_fillRect.zw;
    if (f.x >= 0.0 && f.y >= 0.0 && f.x <= 1.0 && f.y <= 1.0) {
      vec4 t = texture(u_fill, f);
      float w = clamp(abs(t.a), 0.0, 1.0);
      if (w > 0.0) {
        vec3 col = t.rgb;
        // Tatuagem: devolve a textura fina da pele (poros), sem os traços de tinta.
        if (t.a < 0.0) {
          vec3 o0 = textureLod(u_img, v_uv, 0.0).rgb;
          vec3 o1 = textureLod(u_img, v_uv, min(u_maxLod, 1.5)).rgb;
          col += vec3(clamp(dot(o0 - o1, vec3(0.2126, 0.7152, 0.0722)), -0.025, 0.025));
        }
        c = mix(c, col, w);
      }
    }
  }
  o = vec4(max(c, 0.0), 1.0);
}`

// Pipeline: retoque de pele e nitidez (sRGB) → linear → balanço de branco → exposição
// → tom (gama 2.2) → saturação/vibração → HSL por faixa → separação de tons → vinheta.
const FRAG = `#version 300 es
precision highp float;
in vec2 v_out; // posição na foto final (já cortada)
out vec4 o;
vec2 v_uv; // posição na foto original, calculada pelo corte, rotação e lente
uniform int u_geo;
uniform vec4 u_crop;
uniform float u_angle;
uniform int u_rot;
uniform vec2 u_flip;
uniform vec2 u_srcSize;
uniform float u_dist, u_ca, u_lensVig;
uniform float u_clarity, u_texture, u_dehaze, u_nrLuma, u_nrColor;
uniform sampler2D u_tone; // tabela de níveis e curvas (R, G, B)
uniform int u_toneOn;
uniform int u_calOn;
uniform mat3 u_cal;
uniform float u_shadowTint;
uniform vec3 u_gradeMid, u_gradeGlobal;
uniform float u_gradeMidAmt, u_gradeGlobalAmt, u_gradeBlend;
uniform sampler2D u_swap0, u_swap1, u_swap2, u_swap3; // olhos trocados (fotografia de família)
uniform vec4 u_swapRect[4];
uniform int u_nSwap;
uniform sampler2D u_warp; // editor de corpo: deslocamento (RG) em coordenadas da foto
uniform int u_hasWarp;
uniform sampler2D u_area; // R remover, G tatuagem, B roupa, A dissolver/recuperar
uniform int u_hasArea;
uniform float u_redEye, u_glare, u_deblur, u_restore;
uniform sampler2D u_img;
uniform sampler2D u_face; // máscaras da IA de rostos: R pele, G olhos, B dentes, A detalhes
uniform int u_hasFace;
uniform float u_eyes, u_teeth;
uniform sampler2D u_extra; // R olheiras, G pessoa (1) x fundo (0)
uniform int u_hasExtra;
uniform float u_undereye, u_blemish, u_bgBlur, u_maxLod;
uniform int u_bgMode; // 0 nenhum, 1 cor, 2 estúdio, 3 imagem
uniform vec3 u_bgC1, u_bgC2;
uniform sampler2D u_bg;
uniform float u_bgAspect, u_photoAspect, u_bgImgBlur, u_bgEdge, u_bgDefringe;
uniform sampler2D u_local; // um canal por ajuste local
uniform int u_nLocal;
uniform vec4 u_lExp, u_lCon, u_lTemp, u_lTint, u_lSat, u_lSharp;
uniform vec2 u_texel;
uniform float u_exposure, u_contrast, u_highlights, u_shadows, u_whites, u_blacks;
uniform float u_temp, u_tint, u_vibrance, u_saturation, u_sharpen, u_skin, u_vignette;
uniform float u_hslHue[8];
uniform float u_hslSat[8];
uniform float u_hslLum[8];
uniform vec3 u_splitShadow, u_splitHigh;
uniform float u_splitShadowAmt, u_splitHighAmt, u_splitBalance;
uniform int u_showMask;
uniform int u_maskFocus; // ao ajustar uma máscara à mão: 1 pele, 2 olhos, 3 dentes, 4 pessoa
uniform int u_clip;
uniform int u_proof; // 0 desligado, 1 prova de impressão, 2 prova + aviso de cores fora do papel
uniform vec3 u_paper;
uniform float u_ink;
uniform float u_paperSat;
uniform highp sampler3D u_proofLut; // tabela 3D do perfil ICC (RGB = como sai no papel, A = fora do papel)
uniform int u_proofLutOn;
uniform float u_proofLutSize;
uniform int u_p3; // saída em Display P3: converte o resultado sem cortar as cores fora do sRGB
uniform float u_scale; // tamanho relativo a uma prévia de 2048 px, para o retoque parecer igual em qualquer resolução

vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float skinMask(vec3 s) {
  float y = 0.299 * s.r + 0.587 * s.g + 0.114 * s.b;
  float cb = 128.0 - 37.797 * s.r - 74.203 * s.g + 112.0 * s.b;
  float cr = 128.0 + 112.0 * s.r - 93.786 * s.g - 18.214 * s.b;
  float m = smoothstep(77.0, 85.0, cb) * (1.0 - smoothstep(127.0, 135.0, cb))
          * smoothstep(133.0, 141.0, cr) * (1.0 - smoothstep(173.0, 181.0, cr));
  return m * smoothstep(0.12, 0.25, y);
}

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  if (d < 1e-5) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
  float h;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}
float hue2rgb(float p, float q, float t) {
  t = fract(t);
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 hsl2rgb(vec3 h) {
  if (h.y < 1e-5) return vec3(h.z);
  float q = h.z < 0.5 ? h.z * (1.0 + h.y) : h.z + h.y - h.z * h.y;
  float p = 2.0 * h.z - q;
  return vec3(hue2rgb(p, q, h.x + 1.0 / 3.0), hue2rgb(p, q, h.x), hue2rgb(p, q, h.x - 1.0 / 3.0));
}

const float CENTERS[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 275.0, 315.0);

// Da foto final para a original: desfaz o corte, o espelhamento, o endireitar, os quartos
// de volta e a distorção da lente. Assim máscaras, manchas e ajustes locais continuam alinhados.
vec2 geo(vec2 uv) {
  if (u_geo == 0) return uv;
  vec2 fs = (u_rot == 1 || u_rot == 3) ? u_srcSize.yx : u_srcSize;
  vec2 p = (u_crop.xy + uv * u_crop.zw - 0.5) * fs;
  p *= u_flip;
  float c = cos(u_angle), s = sin(u_angle);
  vec2 q = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
  for (int i = 0; i < 3; i++) {
    if (i >= u_rot) break;
    q = vec2(q.y, -q.x);
  }
  vec2 n = q / u_srcSize + 0.5;
  if (u_dist != 0.0) {
    vec2 d = q / (0.5 * length(u_srcSize));
    float r2 = dot(d, d);
    n = 0.5 + (n - 0.5) * (1.0 - u_dist * r2) / max(1.0, 1.0 - u_dist);
  }
  return n;
}

// Desfoque leve em volta (5 amostras num nível reduzido), base do detalhe e da redução de ruído.
vec3 blurAt(vec2 uv, float lod) {
  vec2 r = u_texel * exp2(lod) * 0.75;
  return (textureLod(u_img, uv, lod).rgb * 2.0 + textureLod(u_img, uv + vec2(r.x, r.y), lod).rgb + textureLod(u_img, uv + vec2(-r.x, r.y), lod).rgb
        + textureLod(u_img, uv + vec2(r.x, -r.y), lod).rgb + textureLod(u_img, uv + vec2(-r.x, -r.y), lod).rgb) / 6.0;
}

void main() {
  v_uv = geo(v_out);
  if (u_hasWarp == 1) v_uv += texture(u_warp, v_uv).rg;
  if (v_uv.x < -0.002 || v_uv.y < -0.002 || v_uv.x > 1.002 || v_uv.y > 1.002) {
    o = vec4(0.07, 0.09, 0.1, 1.0);
    return;
  }
  vec3 src = texture(u_img, v_uv).rgb;
  if (u_nSwap > 0) {
    vec4 sw;
    vec2 q;
    q = (v_uv - u_swapRect[0].xy) / u_swapRect[0].zw;
    if (all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0)))) { sw = texture(u_swap0, q); src = mix(src, sw.rgb, sw.a); }
    if (u_nSwap > 1) {
      q = (v_uv - u_swapRect[1].xy) / u_swapRect[1].zw;
      if (all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0)))) { sw = texture(u_swap1, q); src = mix(src, sw.rgb, sw.a); }
    }
    if (u_nSwap > 2) {
      q = (v_uv - u_swapRect[2].xy) / u_swapRect[2].zw;
      if (all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0)))) { sw = texture(u_swap2, q); src = mix(src, sw.rgb, sw.a); }
    }
    if (u_nSwap > 3) {
      q = (v_uv - u_swapRect[3].xy) / u_swapRect[3].zw;
      if (all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0)))) { sw = texture(u_swap3, q); src = mix(src, sw.rgb, sw.a); }
    }
  }
  // Aberração cromática lateral: vermelho e azul voltam a coincidir com o verde nas bordas.
  if (u_ca != 0.0) {
    src.r = texture(u_img, 0.5 + (v_uv - 0.5) * (1.0 + u_ca * 0.004)).r;
    src.b = texture(u_img, 0.5 + (v_uv - 0.5) * (1.0 - u_ca * 0.004)).b;
  }
  // Redução de ruído: luminância preserva bordas; cor troca a cor fina pela média da região.
  if ((u_nrLuma > 0.0 || u_nrColor > 0.0) && u_maxLod > 0.0) {
    if (u_nrLuma > 0.0) {
      vec3 b = blurAt(v_uv, min(u_maxLod, 0.6 + u_nrLuma * 1.2 + log2(u_scale) * 0.5));
      float dl = luma(b) - luma(src);
      float w = exp(-dl * dl / (0.0004 + 0.006 * u_nrLuma));
      src += vec3(dl) * u_nrLuma * w;
    }
    if (u_nrColor > 0.0) {
      vec3 b = blurAt(v_uv, min(u_maxLod, 1.5 + u_nrColor * 2.0 + log2(u_scale)));
      float ls = luma(src);
      src = vec3(ls) + mix(src - vec3(ls), b - vec3(luma(b)), u_nrColor);
    }
  }
  vec4 extra = u_hasExtra == 1 ? texture(u_extra, v_uv) : vec4(0.0, 1.0, 0.0, 1.0);
  float person = extra.g;
  // Direção para dentro da pessoa (derivadas na tela), usada para limpar o halo da borda.
  vec2 personDir = vec2(dFdx(person), dFdy(person));

  // Restauração de foto antiga: poeira e riscos (pontos muito diferentes do entorno) somem.
  if (u_restore > 0.0 && u_maxLod > 0.0) {
    vec3 b = blurAt(v_uv, min(u_maxLod, 1.0 + log2(u_scale)));
    float d = abs(luma(src) - luma(b));
    src = mix(src, b, smoothstep(0.06, 0.16, d) * u_restore);
  }
  // Foto desfocada: realce em duas escalas, com limite para não criar halos.
  if (u_deblur > 0.0 && u_maxLod > 0.0) {
    vec3 b1 = blurAt(v_uv, min(u_maxLod, 0.4 + log2(u_scale) * 0.5));
    vec3 b2 = blurAt(v_uv, min(u_maxLod, 1.6 + log2(u_scale)));
    src += clamp((src - b1) * 1.8 + (b1 - b2) * 0.9, -0.12, 0.12) * u_deblur;
  }
  vec4 area = u_hasArea == 1 ? texture(u_area, v_uv) : vec4(0.0);
  // Desamassar roupa: tira as dobras (sombras médias) e mantém o tecido fino.
  if (area.b > 0.0 && u_maxLod > 0.0) {
    vec3 fine = blurAt(v_uv, min(u_maxLod, 0.8 + log2(u_scale) * 0.5));
    vec3 big = blurAt(v_uv, min(u_maxLod, 4.0 + log2(u_scale)));
    src = mix(src, big + (src - fine), area.b);
  }

  // Desfoque de fundo: amostra um disco nos níveis reduzidos (mipmaps) da imagem e
  // mistura pela máscara de pessoa. Barato mesmo em fotos grandes.
  if (u_bgBlur > 0.0 && person < 0.999) {
    float lod = min(u_maxLod, u_bgBlur * 4.0 + log2(u_scale));
    vec2 rad = u_texel * exp2(lod) * 1.5;
    vec3 acc = textureLod(u_img, v_uv, lod).rgb;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      acc += textureLod(u_img, v_uv + vec2(cos(a), sin(a)) * rad, lod).rgb;
    }
    src = mix(acc / 9.0, src, smoothstep(0.15, 0.85, person));
  }
  // Troca de fundo: o novo fundo entra antes dos ajustes, para receber a mesma luz e cor da foto.
  if (u_bgMode > 0 && person < 0.999) {
    vec3 bg;
    if (u_bgMode == 1) bg = u_bgC1;
    else if (u_bgMode == 2) {
      vec2 d = (v_uv - vec2(0.5, 0.4)) * vec2(u_photoAspect, 1.0);
      bg = mix(u_bgC1, u_bgC2, smoothstep(0.05, 0.95, length(d) / max(1.0, u_photoAspect) * 1.3));
    } else {
      vec2 uv = v_uv - 0.5;
      float ra = u_photoAspect / u_bgAspect;
      if (ra > 1.0) uv.y /= ra; else uv.x *= ra;
      bg = textureLod(u_bg, uv + 0.5, u_bgImgBlur * 6.0).rgb;
    }
    float c = 0.5 - u_bgEdge * 0.35;
    // Halo: na faixa da borda, a cor do fundo antigo vaza no contorno. Troca a cor desse
    // pixel pela cor de um pouco mais para dentro da pessoa, mantendo o brilho dele.
    if (u_bgDefringe > 0.0 && person > 0.02 && person < 0.98 && dot(personDir, personDir) > 1e-10) {
      vec2 dir = normalize(personDir);
      vec3 inner = textureLod(u_img, v_uv + dir * u_texel * 6.0 * u_scale, 1.0).rgb;
      vec3 clean = inner * (luma(src) / max(luma(inner), 0.002));
      src = mix(src, clamp(clean, 0.0, 1.0), u_bgDefringe * (1.0 - person));
    }
    src = mix(bg, src, smoothstep(c - 0.18, c + 0.18, person));
  }
  vec3 orig = src;
  // Pesos dos ajustes locais neste pixel, já combinados.
  vec4 lw = u_nLocal > 0 ? texture(u_local, v_uv) : vec4(0.0);
  float dExp = dot(lw, u_lExp), dCon = dot(lw, u_lCon), dTemp = dot(lw, u_lTemp);
  float dTint = dot(lw, u_lTint), dSat = dot(lw, u_lSat), dSharp = dot(lw, u_lSharp);
  vec3 s = src;
  float colorSkin = skinMask(src);
  vec4 face = u_hasFace == 1 ? texture(u_face, v_uv) : vec4(0.0);
  // Com rosto detectado, a pele do rosto vem da IA (sem vazar no fundo) e a cor
  // da pele só completa o resto do corpo, sempre preservando olhos, sobrancelhas e lábios.
  float mask = u_hasFace == 1
    ? max(face.r * (0.35 + 0.65 * colorSkin), colorSkin * 0.5) * (1.0 - face.a)
    : colorSkin;

  // Olhos vermelhos: dentro dos olhos detectados, o vermelho do flash vira pupila escura.
  if (u_redEye > 0.0 && face.g > 0.01) {
    float gb = (s.g + s.b) * 0.5;
    float red = smoothstep(0.05, 0.25, s.r - gb * 1.3) * face.g;
    s = mix(s, vec3(gb * 0.85, s.g * 0.85, s.b * 0.9), red * u_redEye);
  }
  // Reflexo nos óculos: manchas claras e sem cor em volta dos olhos voltam ao tom do entorno.
  if (u_glare > 0.0 && u_hasFace == 1 && u_maxLod > 0.0) {
    float near = smoothstep(0.01, 0.08, textureLod(u_face, v_uv, 3.5).g);
    if (near > 0.0) {
      vec3 ring = blurAt(v_uv, min(u_maxLod, 2.6 + log2(u_scale)));
      float mx = max(s.r, max(s.g, s.b));
      float sat = mx > 0.0 ? (mx - min(s.r, min(s.g, s.b))) / mx : 0.0;
      float g = smoothstep(0.04, 0.14, luma(s) - luma(ring)) * (1.0 - smoothstep(0.15, 0.4, sat));
      s = mix(s, ring + (s - blurAt(v_uv, 0.6)) * 0.4, g * near * u_glare);
    }
  }

  // Suavização de pele: filtro bilateral só na região de pele.
  if (u_skin > 0.0 && mask > 0.01) {
    vec3 acc = vec3(0.0);
    float wsum = 0.0;
    float radius = (1.0 + 2.5 * u_skin) * u_scale;
    for (int y = -4; y <= 4; y++) {
      for (int x = -4; x <= 4; x++) {
        vec2 off = vec2(float(x), float(y)) * u_texel * radius;
        vec3 c = texture(u_img, v_uv + off).rgb;
        float dc = distance(c, src);
        float w = exp(-dc * dc / 0.012) * exp(-float(x * x + y * y) / 18.0);
        acc += c * w;
        wsum += w;
      }
    }
    vec3 smooth_ = acc / wsum;
    // Mantém parte da textura fina para não parecer plástico.
    vec3 detail = src - smooth_;
    s = mix(src, smooth_ + detail * 0.25, mask * u_skin);
  }

  // Imperfeições: manchinhas mais escuras ou mais vermelhas que o anel de pele em volta
  // são trocadas pela média do anel. Pintas grandes e sardas espalhadas ficam (raio pequeno).
  if (u_blemish > 0.0 && mask > 0.01) {
    float r = 6.0 * u_scale;
    vec3 ring = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      ring += texture(u_img, v_uv + vec2(cos(a), sin(a)) * u_texel * r).rgb;
    }
    ring /= 8.0;
    float dark = smoothstep(0.012, 0.05, luma(ring) - luma(src));
    float red = smoothstep(0.015, 0.05, (src.r - src.g) - (ring.r - ring.g));
    s = mix(s, ring, max(dark, red * 0.8) * mask * u_blemish);
  }

  // Nitidez (máscara de nitidez com 4 vizinhos), menos intensa na pele.
  float eyeAmt = face.g * u_eyes;
  float sharpAmt = u_sharpen + dSharp;
  if (sharpAmt != 0.0 || eyeAmt > 0.0) {
    vec3 n = texture(u_img, v_uv + vec2(u_texel.x, 0.0)).rgb + texture(u_img, v_uv - vec2(u_texel.x, 0.0)).rgb
           + texture(u_img, v_uv + vec2(0.0, u_texel.y)).rgb + texture(u_img, v_uv - vec2(0.0, u_texel.y)).rgb;
    vec3 detail = src - n * 0.25;
    s += detail * sharpAmt * 1.6 * (1.0 - 0.6 * mask * step(0.01, u_skin)) * mix(1.0, person, step(0.001, u_bgBlur));
    s += detail * eyeAmt * 2.0; // olhos mais definidos
  }

  // Textura (detalhes médios) e clareza (contraste local nos meios-tons), pelos níveis reduzidos.
  if ((u_texture != 0.0 || u_clarity != 0.0) && u_maxLod > 0.0) {
    float Ls = luma(s);
    if (u_texture != 0.0) {
      vec3 b = blurAt(v_uv, min(u_maxLod, 1.2 + log2(u_scale)));
      vec3 d = src - b;
      s += u_texture > 0.0 ? d * u_texture * 1.2 * (1.0 - 0.5 * mask) : d * u_texture * 0.9;
    }
    if (u_clarity != 0.0) {
      float lod = clamp(log2(max(u_srcSize.x, u_srcSize.y) / 60.0), 0.0, u_maxLod);
      float d = Ls - luma(blurAt(v_uv, lod));
      float mid = 1.0 - pow(abs(2.0 * Ls - 1.0), 2.0);
      s += vec3(d * u_clarity * 0.9 * mid);
    }
  }

  // Dissolver / recuperar: devolve a foto sem os retoques (pele, nitidez, detalhe) onde foi pintado.
  if (area.a > 0.0) s = mix(s, orig, area.a);
  vec3 lin = toLin(max(s, 0.0)); // sem teto: RAW em ponto flutuante guarda altas luzes acima de 1.0
  float temp = u_temp + dTemp, tint = u_tint + dTint;
  lin *= max(vec3(1.0 + temp * 0.25, 1.0 - tint * 0.2, 1.0 - temp * 0.25), 0.0);
  if (u_calOn == 1) lin = max(u_cal * lin, 0.0);
  // Restauração: tira o amarelado ou desbotado (a média da foto inteira volta a ser neutra).
  if (u_restore > 0.0 && u_maxLod > 0.0) {
    vec3 avg = toLin(textureLod(u_img, vec2(0.5), u_maxLod).rgb);
    float la = luma(avg);
    lin *= mix(vec3(1.0), vec3(la) / max(avg, vec3(1e-3)), u_restore * 0.85);
  }
  lin *= exp2(u_exposure + dExp);
  // Vinheta da lente: clareia (ou escurece) os cantos medidos na foto original.
  if (u_lensVig != 0.0) {
    vec2 d = (v_uv - 0.5) * u_srcSize / (0.5 * length(u_srcSize));
    float r2 = dot(d, d);
    lin *= max(0.0, 1.0 + u_lensVig * (0.9 * r2 + 0.6 * r2 * r2));
  }
  // Desembaçar: tira o véu claro (névoa) estimado pela cor mais escura da região; negativo põe névoa.
  if (u_dehaze != 0.0 && u_maxLod > 0.0) {
    vec3 b = toLin(blurAt(v_uv, clamp(log2(max(u_srcSize.x, u_srcSize.y) / 40.0), 0.0, u_maxLod)));
    float haze = clamp(min(b.r, min(b.g, b.b)) * exp2(u_exposure), 0.0, 1.0);
    if (u_dehaze > 0.0) {
      float t = max(0.25, 1.0 - u_dehaze * 0.85 * haze);
      lin = max((lin - vec3(1.0 - t) * 0.9) / t, 0.0);
    } else {
      lin = mix(lin, vec3(0.75), -u_dehaze * 0.45);
    }
  }

  vec3 p = pow(max(lin, 0.0), vec3(1.0 / 2.2));
  float L = luma(p);
  float nL = L;
  nL += u_shadows * 0.28 * (1.0 - smoothstep(0.0, 0.55, L)) * smoothstep(0.0, 0.08, L + 0.02);
  nL += u_highlights * 0.28 * smoothstep(0.45, 1.0, L);
  nL += u_whites * 0.18 * smoothstep(0.7, 1.0, L);
  nL += u_blacks * 0.18 * (1.0 - smoothstep(0.0, 0.3, L));
  float c = clamp(u_contrast + dCon, -1.0, 1.0);
  float sc = nL + c * 0.6 * (smoothstep(0.0, 1.0, nL) - nL) * 2.0;
  nL = mix(nL, sc, step(0.0, c));
  nL = mix(nL, 0.5 + (nL - 0.5) * (1.0 + c * 0.6), 1.0 - step(0.0, c));
  p *= max(nL, 0.0) / max(L, 1e-4);

  // Níveis e curvas (tabela montada no JS), mantendo o que passa de 1.0.
  if (u_toneOn == 1) {
    vec3 cl = clamp(p, 0.0, 1.0);
    vec3 over = p - cl;
    float k = 1023.0 / 1024.0, h = 0.5 / 1024.0;
    p = vec3(texture(u_tone, vec2(cl.r * k + h, 0.5)).r, texture(u_tone, vec2(cl.g * k + h, 0.5)).g, texture(u_tone, vec2(cl.b * k + h, 0.5)).b) + over;
  }
  // Calibração: matiz das sombras (verde ↔ magenta).
  if (u_shadowTint != 0.0) p += vec3(1.0, -1.0, 1.0) * u_shadowTint * 0.05 * (1.0 - smoothstep(0.0, 0.45, luma(p)));

  vec3 hsl = rgb2hsl(clamp(p, 0.0, 1.0));
  float overflow = max(0.0, max(p.r, max(p.g, p.b)) - 1.0);
  hsl.y *= max(0.0, 1.0 + u_saturation + dSat);
  hsl.y *= 1.0 + u_vibrance * (1.0 - hsl.y) * (1.0 - 0.5 * mask);
  float hueDeg = hsl.x * 360.0;
  float dh = 0.0, ds = 0.0, dl = 0.0;
  for (int i = 0; i < 8; i++) {
    float d = abs(hueDeg - CENTERS[i]);
    d = min(d, 360.0 - d);
    float w = 1.0 - smoothstep(0.0, 40.0, d);
    dh += w * u_hslHue[i];
    ds += w * u_hslSat[i];
    dl += w * u_hslLum[i];
  }
  hsl.x = fract(hsl.x + dh * 30.0 / 360.0);
  hsl.y = clamp(hsl.y * (1.0 + ds), 0.0, 1.0);
  hsl.z = clamp(hsl.z + dl * 0.25 * hsl.y, 0.0, 1.0);
  p = hsl2rgb(hsl) + overflow;

  // Olhos: mais brilho e cor na íris. Dentes: menos amarelo e um pouco mais claros.
  if (eyeAmt > 0.0) {
    float le = luma(p);
    vec3 bright = pow(max(p, 0.0), vec3(0.82));
    bright = mix(vec3(luma(bright)), bright, 1.1);
    p = mix(p, bright, eyeAmt * 0.8 * smoothstep(0.03, 0.2, le));
  }
  // Olheiras: clareia e tira o tom arroxeado só na meia-lua abaixo dos olhos.
  float under = extra.r * u_undereye * (u_hasExtra == 1 ? 1.0 : 0.0);
  if (under > 0.0) {
    float lu = luma(p);
    vec3 lifted = p + (1.0 - p) * 0.22 * (1.0 - smoothstep(0.35, 0.8, lu));
    lifted = mix(vec3(luma(lifted)), lifted, 0.85);
    p = mix(p, lifted, under);
  }
  float teethAmt = face.b * u_teeth * smoothstep(0.22, 0.45, luma(p));
  if (teethAmt > 0.0) {
    vec3 white = mix(p, vec3(luma(p)), 0.75) * 1.1;
    p = mix(p, white, teethAmt);
  }

  float L2 = luma(p);
  float pivot = 0.5 + u_splitBalance * 0.3;
  float bl = 0.5 + u_gradeBlend;
  float wS = 1.0 - smoothstep(0.0, min(1.0, pivot * bl), L2);
  float wH = smoothstep(max(0.0, 1.0 - (1.0 - pivot) * bl), 1.0, L2);
  float wM = clamp(1.0 - abs(L2 - pivot) / max(0.15, 0.5 * bl), 0.0, 1.0);
  p += (u_splitShadow - 0.5) * u_splitShadowAmt * 0.35 * wS;
  p += (u_splitHigh - 0.5) * u_splitHighAmt * 0.35 * wH;
  p += (u_gradeMid - 0.5) * u_gradeMidAmt * 0.3 * wM;
  p += (u_gradeGlobal - 0.5) * u_gradeGlobalAmt * 0.22;

  vec2 dv = v_out - 0.5;
  float dist = length(dv * vec2(1.0, 1.0)) * 1.4142;
  p *= 1.0 + u_vignette * 0.7 * smoothstep(0.35, 1.05, dist);

  if (u_showMask == 1 && u_maskFocus > 0) {
    // Só a máscara em ajuste, bem visível: o que está dentro fica colorido, o resto escurece.
    float m = u_maskFocus == 1 ? max(mask, face.r * (1.0 - face.a)) : u_maskFocus == 2 ? face.g : u_maskFocus == 3 ? face.b : person;
    vec3 tint = u_maskFocus == 1 ? vec3(1.0, 0.25, 0.35) : u_maskFocus == 2 ? vec3(0.2, 0.8, 1.0) : u_maskFocus == 3 ? vec3(1.0, 0.85, 0.2) : vec3(0.66, 0.94, 0.82);
    p = mix(p * 0.35, mix(p, tint, 0.45), m);
  } else if (u_showMask == 1) {
    p = mix(p, vec3(1.0, 0.25, 0.35), mask * 0.6);
    p = mix(p, vec3(0.2, 0.8, 1.0), face.g * 0.6);
    p = mix(p, vec3(1.0, 0.85, 0.2), face.b * 0.6);
    p = mix(p, vec3(0.7, 0.4, 1.0), extra.r * 0.6);
    p = mix(p, p * 0.35, (1.0 - person) * max(step(0.001, u_bgBlur), step(0.5, float(u_bgMode))));
  } else if (u_showMask == 2) {
    // Máscara dos ajustes locais em vermelho, como um papel vegetal sobre a foto.
    p = mix(p, vec3(1.0, 0.3, 0.2), max(max(lw.r, lw.g), max(lw.b, lw.a)) * 0.55);
  }
  if (u_proof > 0) {
    vec3 c = clamp(p, 0.0, 1.0);
    bool outside;
    if (u_proofLutOn == 1) {
      // Perfil ICC real: a tabela já traz a cor no papel e o aviso de cor fora do papel.
      vec4 t = texture(u_proofLut, c * ((u_proofLutSize - 1.0) / u_proofLutSize) + 0.5 / u_proofLutSize);
      p = t.rgb;
      outside = t.a > 0.5;
    } else {
      // Simulação aproximada: cores além do que o papel alcança (mais nas luzes e sombras
      // extremas) são trazidas para dentro; depois o branco vira o do papel e o preto, o da tinta.
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float lgt = (mx + mn) * 0.5;
      float d = abs(2.0 * lgt - 1.0);
      float lim = u_paperSat * (1.0 - 0.65 * d * d);
      float sat = mx > 0.001 ? (mx - mn) / mx : 0.0;
      outside = sat > lim + 0.02;
      if (sat > lim) c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, lim / sat);
      vec3 l = pow(c, vec3(2.2));
      l = vec3(u_ink) + l * (u_paper - vec3(u_ink));
      p = pow(l, vec3(1.0 / 2.2));
    }
    if (u_proof == 2 && outside) p = mix(p, vec3(0.55, 0.55, 0.6), 0.85);
  }
  if (u_p3 == 1) {
    // Cores mais saturadas que o sRGB (valores negativos aqui) cabem no gamut maior do P3.
    vec3 l = sign(p) * pow(abs(p), vec3(2.2));
    l = mat3(0.8225, 0.0332, 0.0171, 0.1774, 0.9669, 0.0724, 0.0, 0.0, 0.9108) * l;
    p = sign(l) * pow(abs(l), vec3(1.0 / 2.2));
  }
  if (u_clip == 1) {
    // Aviso de recorte: vermelho onde algum canal estoura, azul onde tudo vira preto.
    vec3 c = clamp(p, 0.0, 1.0);
    if (max(c.r, max(c.g, c.b)) >= 0.998) p = vec3(1.0, 0.15, 0.2);
    else if (max(c.r, max(c.g, c.b)) <= 0.004) p = vec3(0.15, 0.45, 1.0);
  }
  o = vec4(clamp(p, 0.0, 1.0), 1.0);
}`

export interface RenderOptions {
  showMask?: boolean
  /** Ao ajustar uma máscara à mão, mostra só ela (1 pele, 2 olhos, 3 dentes, 4 pessoa). */
  maskFocus?: number
  /** Mostra só a máscara dos ajustes locais. */
  showLocal?: boolean
  /** Pinta altas luzes estouradas (vermelho) e sombras empastadas (azul). */
  clip?: boolean
  /** Prova de impressão: condição do papel e se marca as cores que ficam fora dele. */
  proof?: { white: [number, number, number]; black: number; sat: number; warn: boolean; /** usa a tabela do perfil ICC carregada com setProofLut */ icc?: boolean }
  /**
   * Geometria: 'on' corta e gira (padrão); 'tool' gira sem cortar (ferramenta de corte);
   * 'off' mostra a foto original inteira (pincéis, manchas e ajustes locais desenham nela).
   */
  geometry?: 'on' | 'tool' | 'off'
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  const v = m ? parseInt(m[1], 16) : 0x808080
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}

export class Renderer {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private texture: WebGLTexture | null = null
  private faceTex: WebGLTexture | null = null
  private extraTex: WebGLTexture | null = null
  private localTex: WebGLTexture | null = null
  private localCount = 0
  private half = false
  private healProgram: WebGLProgram | null = null
  private healTex: WebGLTexture | null = null
  private healFbo: WebGLFramebuffer | null = null
  private healKey = ''
  private healUniforms = new Map<string, WebGLUniformLocation | null>()
  private bgTex: WebGLTexture | null = null
  private bgAspect = 1
  private lutTex: WebGLTexture | null = null
  private lutSize = 0
  /** Imagem de fundo carregada agora (para não decodificar de novo). */
  bgImageId: string | undefined
  private maxLod = 0
  private uniforms = new Map<string, WebGLUniformLocation | null>()
  /** Tamanho da foto original carregada (texturas, máscaras). */
  width = 0
  height = 0
  /** Tamanho da última renderização (foto final, já cortada). */
  outW = 0
  outH = 0
  private toneTex: WebGLTexture | null = null
  private toneKey = ''
  private fillTex: WebGLTexture | null = null
  private fillRect = [0, 0, 1, 1]
  private fillVer = 0
  /** Pinceladas já preenchidas (o cálculo só refaz quando elas mudam). */
  fillKey = ''
  private areaTex: WebGLTexture | null = null
  private warpTex: WebGLTexture | null = null
  private swapTex: (WebGLTexture | null)[] = []
  private swapRects: number[] = []
  /** Chave dos olhos trocados carregados (fotografia de família). */
  swapKey = ''
  private warpKey = ''

  /** Espaço de cor da saída: sRGB ou Display P3 (gamut maior, telas e celulares modernos). */
  readonly p3: boolean

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: { p3?: boolean } = {}) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: false }) as WebGL2RenderingContext | null
    if (!gl) throw new Error('WebGL2 não está disponível neste navegador.')
    this.gl = gl
    const g = gl as WebGL2RenderingContext & { drawingBufferColorSpace?: string }
    this.p3 = !!opts.p3 && 'drawingBufferColorSpace' in g
    if (this.p3) g.drawingBufferColorSpace = 'display-p3'
    this.program = this.link(VERT, FRAG)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const loc = gl.getAttribLocation(this.program, 'a_pos')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  }

  private link(vs: string, fs: string): WebGLProgram {
    const gl = this.gl
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader')
      return sh
    }
    const p = gl.createProgram()!
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs))
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs))
    gl.bindAttribLocation(p, 0, 'a_pos')
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'program')
    return p
  }

  private u(name: string) {
    if (!this.uniforms.has(name)) this.uniforms.set(name, this.gl.getUniformLocation(this.program, name))
    return this.uniforms.get(name) ?? null
  }

  /** Carrega a imagem de origem; `maxSize` limita a textura (prévia) para manter a resposta rápida. */
  setImage(source: ImageBitmap | HTMLCanvasElement | OffscreenCanvas, maxSize = Infinity) {
    const gl = this.gl
    const limit = Math.min(maxSize, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number)
    const scale = Math.min(1, limit / Math.max(source.width, source.height))
    const w = Math.round(source.width * scale)
    const h = Math.round(source.height * scale)
    let upload: TexImageSource = source as TexImageSource
    if (scale < 1) {
      const c = new OffscreenCanvas(w, h)
      const ctx = c.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(source as CanvasImageSource, 0, 0, w, h)
      upload = c as unknown as TexImageSource
    }
    if (this.texture) gl.deleteTexture(this.texture)
    this.clearHeal()
    this.dropFill()
    this.half = false
    this.texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, upload)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.width = w
    this.height = h
    this.mipmaps(false)
    this.width = w
    this.height = h
    this.canvas.width = w
    this.canvas.height = h
    this.outW = w
    this.outH = h
  }

  /** Máscaras da IA de rostos para a imagem atual (ou nenhuma). */
  setFaceMask(mask: FaceMask | undefined) {
    const gl = this.gl
    if (this.faceTex) gl.deleteTexture(this.faceTex)
    this.faceTex = null
    if (!mask) return
    this.faceTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.faceTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mask.width, mask.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask.data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // Níveis reduzidos: o reflexo nos óculos procura em volta dos olhos.
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  }

  /** Olheiras e recorte de pessoa. */
  setExtraMask(mask: FaceMask | undefined) {
    const gl = this.gl
    if (this.extraTex) gl.deleteTexture(this.extraTex)
    this.extraTex = null
    if (!mask) return
    this.extraTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.extraTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mask.width, mask.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask.data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  /** Máscaras dos ajustes locais (uma por canal). */
  setLocalMask(mask: { data: Uint8Array; width: number; height: number } | undefined, count: number) {
    const gl = this.gl
    this.localCount = mask ? count : 0
    if (!mask) {
      if (this.localTex) gl.deleteTexture(this.localTex)
      this.localTex = null
      return
    }
    if (!this.localTex) this.localTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.localTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mask.width, mask.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask.data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  /** Imagem da troca de fundo (com níveis reduzidos para o desfoque). */
  setBgImage(img: ImageBitmap | undefined, id?: string) {
    const gl = this.gl
    if (this.bgTex) gl.deleteTexture(this.bgTex)
    this.bgTex = null
    this.bgImageId = undefined
    if (!img) return
    // Limita o tamanho: o fundo nunca precisa de mais resolução que a própria foto.
    const max = Math.max(1024, Math.max(this.width, this.height))
    const k = Math.min(1, max / Math.max(img.width, img.height))
    let src: TexImageSource = img
    if (k < 1) {
      const c = new OffscreenCanvas(Math.round(img.width * k), Math.round(img.height * k))
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      src = c as unknown as TexImageSource
    }
    this.bgTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    this.bgAspect = img.width / img.height
    this.bgImageId = id
  }

  get hasPersonMask() {
    return !!this.extraTex
  }

  /** Níveis reduzidos da imagem para o desfoque de fundo (se a GPU permitir no formato atual). */
  private mipmaps(half: boolean) {
    const gl = this.gl
    this.maxLod = 0
    if (half && !gl.getExtension('EXT_color_buffer_float')) return
    gl.generateMipmap(gl.TEXTURE_2D)
    if (gl.getError() !== gl.NO_ERROR) return
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    this.maxLod = Math.floor(Math.log2(Math.max(this.width, this.height)))
  }

  get hasFaceMask() {
    return !!this.faceTex
  }

  get maxTextureSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number
  }

  /** Carrega pixels RGBA em half float (16 bits por canal), vindos do núcleo RAW. */
  /** Tabela 3D da prova com perfil ICC (RGBA 8 bits, size³); sem dados, volta à simulação aproximada. */
  setProofLut(data: Uint8Array | undefined, size = 33) {
    const gl = this.gl
    if (this.lutTex) gl.deleteTexture(this.lutTex)
    this.lutTex = null
    this.lutSize = 0
    if (!data) return
    this.lutTex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE5)
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE)
    gl.activeTexture(gl.TEXTURE0)
    this.lutSize = size
  }

  setImageHalf(data: Uint16Array, w: number, h: number) {
    const gl = this.gl
    if (this.texture) gl.deleteTexture(this.texture)
    this.clearHeal()
    this.dropFill()
    this.half = true
    this.texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.width = w
    this.height = h
    this.mipmaps(true)
    this.width = w
    this.height = h
    this.canvas.width = w
    this.canvas.height = h
    this.outW = w
    this.outH = h
  }

  private dropFill() {
    if (this.fillTex) this.gl.deleteTexture(this.fillTex)
    this.fillTex = null
    this.fillKey = ''
    this.fillVer++
    // Os olhos trocados também dependem da foto carregada.
    for (const t of this.swapTex) if (t) this.gl.deleteTexture(t)
    this.swapTex = []
    this.swapRects = []
    this.swapKey = ''
  }

  private clearHeal() {
    const gl = this.gl
    if (this.healTex) gl.deleteTexture(this.healTex)
    if (this.healFbo) gl.deleteFramebuffer(this.healFbo)
    this.healTex = null
    this.healFbo = null
    this.healKey = ''
  }

  /** Lê uma região da foto original (RGBA 0..1), para o preenchimento de áreas. */
  readSource(x: number, y: number, w: number, h: number, level = 0): Float32Array | undefined {
    const gl = this.gl
    if (!this.texture) return undefined
    const fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    // level > 0 lê de um nível reduzido (mipmap): x, y, w, h já vêm nessa escala.
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, level)
    let out: Float32Array | undefined
    if (this.half && gl.getExtension('EXT_color_buffer_float') && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      out = new Float32Array(w * h * 4)
      gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, out)
    } else if (!this.half && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      const b = new Uint8Array(w * h * 4)
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b)
      out = new Float32Array(w * h * 4)
      for (let i = 0; i < b.length; i++) out[i] = b[i] / 255
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(fbo)
    return out
  }

  /** Preenchimento calculado (região em pixels da original). Sem dados, desliga. */
  setFill(fill: { x: number; y: number; w: number; h: number; data: Float32Array } | undefined, key: string) {
    const gl = this.gl
    if (this.fillTex) gl.deleteTexture(this.fillTex)
    this.fillTex = null
    this.fillKey = key
    this.fillVer++
    if (!fill) return
    this.fillTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.fillTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, fill.w, fill.h, 0, gl.RGBA, gl.FLOAT, fill.data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.fillRect = [fill.x / this.width, fill.y / this.height, fill.w / this.width, fill.h / this.height]
  }

  /** Máscara das áreas pintadas (R remover, G tatuagem, B roupa, A dissolver/recuperar). */
  /** Remendos dos olhos trocados (até 4), em pixels da foto carregada. */
  setSwaps(list: { x: number; y: number; w: number; h: number; data: Float32Array }[], key: string) {
    const gl = this.gl
    for (const t of this.swapTex) if (t) gl.deleteTexture(t)
    this.swapTex = []
    this.swapRects = []
    this.swapKey = key
    for (const p of list.slice(0, 4)) {
      const half = new Uint16Array(p.data.length)
      for (let i = 0; i < p.data.length; i++) half[i] = toHalf(p.data[i])
      const t = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, p.w, p.h, 0, gl.RGBA, gl.HALF_FLOAT, half)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      this.swapTex.push(t)
      this.swapRects.push(p.x / this.width, p.y / this.height, p.w / this.width, p.h / this.height)
    }
  }

  /** Campo do editor de corpo: só refaz quando as pinceladas ou o tamanho da foto mudam. */
  private setWarp(a: Adjustments) {
    const gl = this.gl
    const key = liquifyKey(a.liquify)
    const full = key && `${key}|${this.width}x${this.height}`
    if (full === this.warpKey) return
    this.warpKey = full
    if (this.warpTex) gl.deleteTexture(this.warpTex)
    this.warpTex = null
    const f = key ? buildWarp(a.liquify, this.width, this.height) : undefined
    if (!f) return
    const half = new Uint16Array(f.data.length)
    for (let i = 0; i < f.data.length; i++) half[i] = toHalf(f.data[i])
    this.warpTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.warpTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, f.width, f.height, 0, gl.RG, gl.HALF_FLOAT, half)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  setAreaMask(mask: { data: Uint8Array; width: number; height: number } | undefined) {
    const gl = this.gl
    if (this.areaTex) gl.deleteTexture(this.areaTex)
    this.areaTex = null
    if (!mask) return
    this.areaTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.areaTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mask.width, mask.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask.data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  /**
   * Pontos de retoque da foto atual. Só recalcula quando os pontos mudam; sem pontos,
   * a cópia é liberada e o passo principal volta a ler o original.
   */
  setSpots(spots: Spot[] | undefined) {
    const list = (spots ?? []).slice(0, 32)
    const key = list.length || this.fillTex ? JSON.stringify([this.fillVer, list.map((p) => [p.x, p.y, p.r, p.dx, p.dy, p.mode, p.feather])]) : ''
    if (key === this.healKey && (key === '' || this.healTex)) return
    if ((!list.length && !this.fillTex) || !this.texture) {
      this.clearHeal()
      return
    }
    const gl = this.gl
    if (!this.healProgram) this.healProgram = this.link(HEAL_VERT, HEAL_FRAG)
    const hu = (n: string) => {
      if (!this.healUniforms.has(n)) this.healUniforms.set(n, gl.getUniformLocation(this.healProgram!, n))
      return this.healUniforms.get(n) ?? null
    }
    if (!this.healTex) {
      const float = this.half && !!gl.getExtension('EXT_color_buffer_float')
      this.healTex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, this.healTex)
      gl.texImage2D(gl.TEXTURE_2D, 0, float ? gl.RGBA16F : gl.RGBA8, this.width, this.height, 0, gl.RGBA, float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      this.healFbo = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.healFbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.healTex, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        this.clearHeal()
        return
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.healFbo)
    gl.viewport(0, 0, this.width, this.height)
    gl.useProgram(this.healProgram)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.uniform1i(hu('u_img'), 0)
    gl.uniform1i(hu('u_n'), list.length)
    gl.uniform4fv(hu('u_spot'), list.flatMap((p) => [p.x, p.y, p.r, p.feather / 100]))
    gl.uniform3fv(hu('u_src'), list.flatMap((p) => [p.dx, p.dy, p.mode === 'heal' ? 1 : 0]))
    gl.uniform1f(hu('u_aspect'), this.height / this.width)
    gl.uniform1f(hu('u_maxLod'), this.maxLod)
    gl.uniform1f(hu('u_width'), this.width)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.fillTex)
    gl.uniform1i(hu('u_fill'), 1)
    gl.uniform1i(hu('u_hasFill'), this.fillTex ? 1 : 0)
    gl.uniform4fv(hu('u_fillRect'), this.fillRect)
    gl.activeTexture(gl.TEXTURE0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindTexture(gl.TEXTURE_2D, this.healTex)
    if (this.maxLod > 0) {
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    }
    this.healKey = key
  }

  /** Tabela de níveis e curvas: só refaz quando eles mudam. */
  private setTone(a: Adjustments): boolean {
    const gl = this.gl
    if (!hasTone(a)) return false
    const key = JSON.stringify([a.curve, a.curveR, a.curveG, a.curveB, a.levelsInBlack, a.levelsInWhite, a.levelsGamma, a.levelsOutBlack, a.levelsOutWhite])
    if (key === this.toneKey && this.toneTex) return true
    const lut = buildToneLut(a, 1024)
    const half = new Uint16Array(lut.length)
    for (let i = 0; i < lut.length; i++) half[i] = toHalf(lut[i])
    if (!this.toneTex) this.toneTex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, this.toneTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1024, 1, 0, gl.RGBA, gl.HALF_FLOAT, half)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.activeTexture(gl.TEXTURE0)
    this.toneKey = key
    return true
  }

  render(a: Adjustments, opts: RenderOptions = {}) {
    const gl = this.gl
    if (!this.texture) return
    this.setSpots(a.spots)
    // Geometria: tamanho final e mapeamento para a foto original.
    const mode = opts.geometry ?? 'on'
    const rot = (((a.rot90 ?? 0) % 4) + 4) % 4
    const fr = frameSize(this.width, this.height, mode === 'off' ? 0 : rot)
    const crop = mode === 'on' ? [a.cropX ?? 0, a.cropY ?? 0, a.cropW ?? 1, a.cropH ?? 1] : [0, 0, 1, 1]
    const ow = Math.max(1, Math.round(fr.w * crop[2]))
    const oh = Math.max(1, Math.round(fr.h * crop[3]))
    if (this.canvas.width !== ow || this.canvas.height !== oh) {
      this.canvas.width = ow
      this.canvas.height = oh
    }
    this.outW = ow
    this.outH = oh
    const geoOn = mode !== 'off' && (rot !== 0 || crop.some((v, i) => v !== (i < 2 ? 0 : 1)) || !!a.angle || !!a.flipH || !!a.flipV || !!a.lensDistortion)
    gl.useProgram(this.program)
    gl.uniform1i(this.u('u_geo'), geoOn ? 1 : 0)
    gl.uniform4fv(this.u('u_crop'), crop)
    gl.uniform1f(this.u('u_angle'), mode === 'off' ? 0 : ((a.angle ?? 0) * Math.PI) / 180)
    gl.uniform1i(this.u('u_rot'), mode === 'off' ? 0 : rot)
    gl.uniform2f(this.u('u_flip'), mode !== 'off' && a.flipH ? -1 : 1, mode !== 'off' && a.flipV ? -1 : 1)
    gl.uniform2f(this.u('u_srcSize'), this.width, this.height)
    gl.uniform1f(this.u('u_dist'), mode === 'off' ? 0 : ((a.lensDistortion ?? 0) / 100) * 0.15)
    gl.uniform1f(this.u('u_ca'), (a.lensCA ?? 0) / 100)
    gl.uniform1f(this.u('u_lensVig'), (a.lensVignette ?? 0) / 100)
    gl.uniform1f(this.u('u_clarity'), (a.clarity ?? 0) / 100)
    gl.uniform1f(this.u('u_texture'), (a.texture ?? 0) / 100)
    gl.uniform1f(this.u('u_dehaze'), (a.dehaze ?? 0) / 100)
    gl.uniform1f(this.u('u_nrLuma'), (a.noiseLuma ?? 0) / 100)
    gl.uniform1f(this.u('u_nrColor'), (a.noiseColor ?? 0) / 100)
    const cal = calibrationMatrix(a)
    gl.uniform1i(this.u('u_calOn'), cal ? 1 : 0)
    if (cal) gl.uniformMatrix3fv(this.u('u_cal'), false, cal)
    gl.uniform1f(this.u('u_shadowTint'), (a.calShadowTint ?? 0) / 100)
    gl.uniform3fv(this.u('u_gradeMid'), hueToRgb(a.gradeMidHue ?? 30))
    gl.uniform3fv(this.u('u_gradeGlobal'), hueToRgb(a.gradeGlobalHue ?? 30))
    gl.uniform1f(this.u('u_gradeMidAmt'), (a.gradeMidSat ?? 0) / 100)
    gl.uniform1f(this.u('u_gradeGlobalAmt'), (a.gradeGlobalSat ?? 0) / 100)
    gl.uniform1f(this.u('u_gradeBlend'), (a.gradeBlend ?? 50) / 100)
    gl.uniform1f(this.u('u_redEye'), (a.redEye ?? 0) / 100)
    gl.uniform1f(this.u('u_glare'), (a.glassesGlare ?? 0) / 100)
    gl.uniform1f(this.u('u_deblur'), (a.deblur ?? 0) / 100)
    gl.uniform1f(this.u('u_restore'), (a.restoreOld ?? 0) / 100)
    this.setWarp(a)
    const nSwap = this.swapTex.length
    for (let k = 0; k < 4; k++) {
      gl.activeTexture(gl.TEXTURE9 + k)
      gl.bindTexture(gl.TEXTURE_2D, this.swapTex[k] ?? null)
      gl.uniform1i(this.u(`u_swap${k}`), 9 + k)
    }
    if (nSwap) gl.uniform4fv(this.u('u_swapRect'), new Float32Array([...this.swapRects, ...new Array(16 - this.swapRects.length).fill(0)]))
    gl.uniform1i(this.u('u_nSwap'), nSwap)
    gl.activeTexture(gl.TEXTURE8)
    gl.bindTexture(gl.TEXTURE_2D, this.warpTex)
    gl.uniform1i(this.u('u_warp'), 8)
    gl.uniform1i(this.u('u_hasWarp'), this.warpTex ? 1 : 0)
    gl.activeTexture(gl.TEXTURE7)
    gl.bindTexture(gl.TEXTURE_2D, this.areaTex)
    gl.uniform1i(this.u('u_area'), 7)
    gl.uniform1i(this.u('u_hasArea'), this.areaTex ? 1 : 0)
    gl.activeTexture(gl.TEXTURE0)
    const tone = this.setTone(a)
    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, tone ? this.toneTex : null)
    gl.uniform1i(this.u('u_tone'), 6)
    gl.uniform1i(this.u('u_toneOn'), tone ? 1 : 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.viewport(0, 0, ow, oh)
    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.healTex ?? this.texture)
    gl.uniform1i(this.u('u_img'), 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.faceTex)
    gl.uniform1i(this.u('u_face'), 1)
    gl.uniform1i(this.u('u_hasFace'), this.faceTex ? 1 : 0)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.extraTex)
    gl.uniform1i(this.u('u_extra'), 2)
    gl.uniform1i(this.u('u_hasExtra'), this.extraTex ? 1 : 0)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.localTex)
    gl.uniform1i(this.u('u_local'), 3)
    gl.uniform1i(this.u('u_nLocal'), this.localTex ? this.localCount : 0)
    const locals = (a.locals ?? []).slice(0, 4)
    const vec = (fn: (l: (typeof locals)[number]) => number) => [0, 1, 2, 3].map((i) => (locals[i] ? fn(locals[i]) : 0))
    gl.uniform4fv(this.u('u_lExp'), vec((l) => l.exposure))
    gl.uniform4fv(this.u('u_lCon'), vec((l) => l.contrast / 100))
    gl.uniform4fv(this.u('u_lTemp'), vec((l) => l.temperature / 100))
    gl.uniform4fv(this.u('u_lTint'), vec((l) => l.tint / 100))
    gl.uniform4fv(this.u('u_lSat'), vec((l) => l.saturation / 100))
    gl.uniform4fv(this.u('u_lSharp'), vec((l) => l.sharpen / 100))
    gl.activeTexture(gl.TEXTURE4)
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex)
    gl.uniform1i(this.u('u_bg'), 4)
    const bgMode = { none: 0, cor: 1, estudio: 2, imagem: 3 }[a.bgMode ?? 'none'] ?? 0
    gl.uniform1i(this.u('u_bgMode'), this.extraTex && (bgMode !== 3 || this.bgTex) ? bgMode : 0)
    gl.uniform3fv(this.u('u_bgC1'), hexToRgb(a.bgColor ?? '#e8e2d8'))
    gl.uniform3fv(this.u('u_bgC2'), hexToRgb(a.bgColor2 ?? '#5f574e'))
    gl.uniform1f(this.u('u_bgAspect'), this.bgAspect)
    gl.uniform1f(this.u('u_photoAspect'), this.width / this.height)
    gl.uniform1f(this.u('u_bgImgBlur'), (a.bgImageBlur ?? 0) / 100)
    gl.uniform1f(this.u('u_bgEdge'), (a.bgEdge ?? 0) / 100)
    gl.uniform1f(this.u('u_bgDefringe'), (a.bgDefringe ?? 50) / 100)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform2f(this.u('u_texel'), 1 / this.width, 1 / this.height)
    const f = (n: string, v: number) => gl.uniform1f(this.u(n), v)
    f('u_exposure', a.exposure)
    f('u_contrast', a.contrast / 100)
    f('u_highlights', a.highlights / 100)
    f('u_shadows', a.shadows / 100)
    f('u_whites', a.whites / 100)
    f('u_blacks', a.blacks / 100)
    f('u_temp', a.temperature / 100)
    f('u_tint', a.tint / 100)
    f('u_vibrance', a.vibrance / 100)
    f('u_saturation', a.saturation / 100)
    f('u_sharpen', a.sharpen / 100)
    f('u_skin', a.skinSmooth / 100)
    f('u_eyes', (a.eyes ?? 0) / 100)
    f('u_teeth', (a.teeth ?? 0) / 100)
    f('u_undereye', (a.undereye ?? 0) / 100)
    f('u_blemish', (a.blemish ?? 0) / 100)
    f('u_bgBlur', this.extraTex ? (a.bgBlur ?? 0) / 100 : 0)
    f('u_maxLod', this.maxLod)
    f('u_vignette', a.vignette / 100)
    gl.uniform1fv(this.u('u_hslHue'), a.hslHue.map((v) => v / 100))
    gl.uniform1fv(this.u('u_hslSat'), a.hslSat.map((v) => v / 100))
    gl.uniform1fv(this.u('u_hslLum'), a.hslLum.map((v) => v / 100))
    gl.uniform3fv(this.u('u_splitShadow'), hueToRgb(a.splitShadowHue))
    gl.uniform3fv(this.u('u_splitHigh'), hueToRgb(a.splitHighlightHue))
    f('u_splitShadowAmt', a.splitShadowSat / 100)
    f('u_splitHighAmt', a.splitHighlightSat / 100)
    f('u_splitBalance', a.splitBalance / 100)
    gl.uniform1i(this.u('u_showMask'), opts.showMask || opts.maskFocus ? 1 : opts.showLocal ? 2 : 0)
    gl.uniform1i(this.u('u_maskFocus'), opts.maskFocus ?? 0)
    gl.uniform1i(this.u('u_clip'), opts.clip ? 1 : 0)
    gl.uniform1i(this.u('u_proof'), opts.proof ? (opts.proof.warn ? 2 : 1) : 0)
    gl.activeTexture(gl.TEXTURE5)
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex)
    gl.uniform1i(this.u('u_proofLut'), 5)
    gl.uniform1i(this.u('u_proofLutOn'), opts.proof?.icc && this.lutTex ? 1 : 0)
    gl.uniform1f(this.u('u_proofLutSize'), this.lutSize || 1)
    gl.activeTexture(gl.TEXTURE0)
    if (opts.proof) {
      gl.uniform3fv(this.u('u_paper'), opts.proof.white)
      f('u_ink', opts.proof.black)
      f('u_paperSat', opts.proof.sat)
    }
    gl.uniform1i(this.u('u_p3'), this.p3 ? 1 : 0)
    f('u_scale', Math.max(0.5, Math.max(this.width, this.height) / 2048))
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /** Pixels RGBA da última renderização (linhas de baixo para cima, como o WebGL devolve). */
  pixels() {
    const gl = this.gl
    const data = new Uint8Array(this.outW * this.outH * 4)
    gl.readPixels(0, 0, this.outW, this.outH, gl.RGBA, gl.UNSIGNED_BYTE, data)
    return { data, width: this.outW, height: this.outH }
  }

  /** Leitura da última renderização num buffer reaproveitado: sem alocar dezenas de MB a cada atualização. */
  private readBuf?: Uint8Array

  /** Pixels da última renderização num buffer compartilhado (não guarde: muda na próxima leitura). */
  readback() {
    const gl = this.gl
    const need = this.outW * this.outH * 4
    if (!this.readBuf || this.readBuf.length !== need) this.readBuf = new Uint8Array(need)
    gl.readPixels(0, 0, this.outW, this.outH, gl.RGBA, gl.UNSIGNED_BYTE, this.readBuf)
    return this.readBuf
  }

  /** Histograma RGB + luminância (256 posições) da última renderização, por amostragem. */
  histogram(step = 4) {
    return computeScope('histograma', this.readback(), this.outW, this.outH, step) as HistogramData
  }

  /** Escopo pedido (histograma, forma de onda, parade ou vetorscópio) da última renderização. */
  scope(kind: ScopeKind, step = 8): ScopeData {
    return computeScope(kind, this.readback(), this.outW, this.outH, step)
  }

  dispose() {
    const gl = this.gl
    if (this.texture) gl.deleteTexture(this.texture)
    if (this.faceTex) gl.deleteTexture(this.faceTex)
    if (this.extraTex) gl.deleteTexture(this.extraTex)
    if (this.localTex) gl.deleteTexture(this.localTex)
    if (this.bgTex) gl.deleteTexture(this.bgTex)
    if (this.lutTex) gl.deleteTexture(this.lutTex)
    if (this.toneTex) gl.deleteTexture(this.toneTex)
    if (this.areaTex) gl.deleteTexture(this.areaTex)
    if (this.warpTex) gl.deleteTexture(this.warpTex)
    this.dropFill()
    this.clearHeal()
    if (this.healProgram) gl.deleteProgram(this.healProgram)
    gl.deleteProgram(this.program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
