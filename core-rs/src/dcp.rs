//! Perfis de câmera DCP (DNG Camera Profile), como os da Adobe ou feitos com cartela de cor.
//!
//! O RAW sai do demosaico em RGB da câmera, já com o balanço de branco; o perfil leva essas
//! cores para XYZ (ForwardMatrix, ou ColorMatrix invertida), depois aplica as tabelas de
//! matiz/saturação (HueSatMap e LookTable) e a curva de tom do perfil em ProPhoto linear,
//! seguindo a especificação DNG. A saída é sRGB linear, como na revelação padrão.

use serde::Serialize;

type M3 = [[f64; 3]; 3];

#[derive(Debug, Clone, Default)]
struct HsTable {
  hue: usize,
  sat: usize,
  val: usize,
  data: Vec<f32>,
}

/// Perfil DCP lido do arquivo.
#[derive(Debug, Clone, Default)]
pub struct Dcp {
  pub name: String,
  pub camera: String,
  illum: [u16; 2],
  cm: [Option<M3>; 2],
  fm: [Option<M3>; 2],
  hsm: [Option<HsTable>; 2],
  hsm_srgb: bool,
  look: Option<HsTable>,
  look_srgb: bool,
  tone: Option<Vec<f32>>,
  exposure: f64,
}

/// Resumo para a interface.
#[derive(Debug, Clone, Serialize)]
pub struct DcpInfo {
  pub name: String,
  pub camera: String,
  pub has_tables: bool,
  pub has_tone_curve: bool,
}

// ---------- TIFF ----------

struct Tiff<'a> {
  b: &'a [u8],
  le: bool,
}

impl Tiff<'_> {
  fn u16(&self, o: usize) -> Option<u16> {
    let s = self.b.get(o..o + 2)?;
    Some(if self.le { u16::from_le_bytes([s[0], s[1]]) } else { u16::from_be_bytes([s[0], s[1]]) })
  }
  fn u32(&self, o: usize) -> Option<u32> {
    let s = self.b.get(o..o + 4)?;
    let a = [s[0], s[1], s[2], s[3]];
    Some(if self.le { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) })
  }
  fn value(&self, typ: u16, count: usize, o: usize) -> Vec<f64> {
    let size = match typ {
      1 | 2 | 6 | 7 => 1,
      3 | 8 => 2,
      4 | 9 | 11 => 4,
      5 | 10 | 12 => 8,
      _ => return vec![],
    };
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
      let p = o + i * size;
      let v = match typ {
        1 | 2 | 7 => self.b.get(p).map(|v| *v as f64),
        6 => self.b.get(p).map(|v| *v as i8 as f64),
        3 => self.u16(p).map(|v| v as f64),
        8 => self.u16(p).map(|v| v as i16 as f64),
        4 => self.u32(p).map(|v| v as f64),
        9 => self.u32(p).map(|v| v as i32 as f64),
        11 => self.u32(p).map(|v| f32::from_bits(v) as f64),
        5 => match (self.u32(p), self.u32(p + 4)) {
          (Some(n), Some(d)) if d != 0 => Some(n as f64 / d as f64),
          _ => Some(0.0),
        },
        10 => match (self.u32(p), self.u32(p + 4)) {
          (Some(n), Some(d)) if d != 0 => Some(n as i32 as f64 / d as i32 as f64),
          _ => Some(0.0),
        },
        12 => self.b.get(p..p + 8).map(|s| {
          let a: [u8; 8] = s.try_into().unwrap();
          if self.le { f64::from_le_bytes(a) } else { f64::from_be_bytes(a) }
        }),
        _ => None,
      };
      match v {
        Some(v) => out.push(v),
        None => break,
      }
    }
    out
  }
}

fn m3(v: &[f64]) -> Option<M3> {
  if v.len() < 9 {
    return None;
  }
  Some([[v[0], v[1], v[2]], [v[3], v[4], v[5]], [v[6], v[7], v[8]]])
}

fn text(v: &[f64]) -> String {
  let bytes: Vec<u8> = v.iter().map(|x| *x as u8).take_while(|c| *c != 0).collect();
  String::from_utf8_lossy(&bytes).trim().to_string()
}

impl Dcp {
  pub fn parse(b: &[u8]) -> Result<Dcp, String> {
    let le = match b.get(0..4) {
      Some(b"IIRC") | Some([b'I', b'I', 42, 0]) => true,
      Some(b"MMCR") | Some([b'M', b'M', 0, 42]) => false,
      _ => return Err("Este arquivo não é um perfil de câmera DCP.".into()),
    };
    let t = Tiff { b, le };
    let ifd = t.u32(4).ok_or("DCP incompleto")? as usize;
    let n = t.u16(ifd).ok_or("DCP incompleto")? as usize;
    let mut tags = std::collections::HashMap::<u16, Vec<f64>>::new();
    for i in 0..n {
      let e = ifd + 2 + i * 12;
      let (Some(tag), Some(typ), Some(count)) = (t.u16(e), t.u16(e + 2), t.u32(e + 4)) else { break };
      let size = match typ {
        1 | 2 | 6 | 7 => 1,
        3 | 8 => 2,
        4 | 9 | 11 => 4,
        _ => 8,
      } * count as usize;
      let off = if size <= 4 { e + 8 } else { t.u32(e + 8).unwrap_or(0) as usize };
      tags.insert(tag, t.value(typ, count as usize, off));
    }
    let get = |k: u16| tags.get(&k).map(|v| v.as_slice());
    let table = |dims: u16, data: u16| -> Option<HsTable> {
      let d = get(dims)?;
      let v = get(data)?;
      let (hue, sat, val) = (d.first().copied()? as usize, d.get(1).copied()? as usize, d.get(2).copied().unwrap_or(1.0).max(1.0) as usize);
      if hue == 0 || sat < 2 || v.len() < hue * sat * val * 3 {
        return None;
      }
      Some(HsTable { hue, sat, val, data: v.iter().map(|x| *x as f32).collect() })
    };
    let dcp = Dcp {
      name: get(50936).map(text).unwrap_or_default(),
      camera: get(50708).map(text).unwrap_or_default(),
      illum: [get(50778).and_then(|v| v.first()).map(|v| *v as u16).unwrap_or(21), get(50779).and_then(|v| v.first()).map(|v| *v as u16).unwrap_or(0)],
      cm: [get(50721).and_then(m3), get(50722).and_then(m3)],
      fm: [get(50964).and_then(m3), get(50965).and_then(m3)],
      hsm: [table(50937, 50938), table(50937, 50939)],
      hsm_srgb: get(51107).and_then(|v| v.first()).is_some_and(|v| *v == 1.0),
      look: table(50981, 50982),
      look_srgb: get(51108).and_then(|v| v.first()).is_some_and(|v| *v == 1.0),
      tone: get(50940).filter(|v| v.len() >= 4).map(|v| v.iter().map(|x| *x as f32).collect()),
      exposure: get(51109).and_then(|v| v.first()).copied().unwrap_or(0.0),
    };
    if dcp.cm[0].is_none() && dcp.fm[0].is_none() {
      return Err("O perfil DCP não tem matriz de cor.".into());
    }
    Ok(dcp)
  }

  pub fn info(&self) -> DcpInfo {
    DcpInfo {
      name: self.name.clone(),
      camera: self.camera.clone(),
      has_tables: self.hsm[0].is_some() || self.look.is_some(),
      has_tone_curve: self.tone.is_some(),
    }
  }

  /// Converte, no lugar, pixels RGB da câmera já balanceados (neutro = 1,1,1) em sRGB linear.
  /// `neutral` é o neutro da câmera na cena (1 / coeficientes de balanço de branco).
  pub fn apply(&self, rgb: &mut [f32], neutral: [f64; 3]) {
    let w = self.weight(neutral);
    let mix = |a: &Option<M3>, b: &Option<M3>| -> Option<M3> {
      match (a, b) {
        (Some(a), Some(b)) => Some(lerp_m(a, b, w)),
        (Some(a), None) => Some(*a),
        (None, Some(b)) => Some(*b),
        _ => None,
      }
    };
    // Câmera (balanceada) → XYZ D50.
    let cam_to_xyz = match mix(&self.fm[0], &self.fm[1]) {
      Some(fm) => fm,
      None => {
        // Sem ForwardMatrix: inverte a ColorMatrix e adapta o neutro para o branco D50.
        let cm = mix(&self.cm[0], &self.cm[1]).unwrap();
        let inv = inv3(&cm);
        let n = mul_v(&inv, &neutral);
        let src = n;
        let ad = bradford(src, D50);
        // Em balanceado, a entrada é cam / neutral: volta a multiplicar pelo neutro.
        let scale = [[neutral[0], 0.0, 0.0], [0.0, neutral[1], 0.0], [0.0, 0.0, neutral[2]]];
        let m = mul_m(&ad, &mul_m(&inv, &scale));
        let white = mul_v(&m, &[1.0, 1.0, 1.0]);
        let k = D50[1] / white[1].max(1e-9);
        m.map(|r| r.map(|v| v * k))
      }
    };
    let to_pro = mul_m(&XYZ_TO_PROPHOTO, &cam_to_xyz);
    let hsm = match (&self.hsm[0], &self.hsm[1]) {
      (Some(a), Some(b)) if a.data.len() == b.data.len() => {
        let data = a.data.iter().zip(&b.data).map(|(x, y)| (*x as f64 * w + *y as f64 * (1.0 - w)) as f32).collect();
        Some(HsTable { data, ..a.clone() })
      }
      (Some(a), _) => Some(a.clone()),
      (None, Some(b)) => Some(b.clone()),
      _ => None,
    };
    let tone = self.tone.as_ref().map(|p| tone_lut(p));
    let exp = 2f64.powf(self.exposure);
    for px in rgb.chunks_exact_mut(3) {
      let c = [px[0] as f64, px[1] as f64, px[2] as f64];
      let mut p = mul_v(&to_pro, &c).map(|v| (v * exp).max(0.0));
      if let Some(t) = &hsm {
        p = hue_sat(t, p, self.hsm_srgb);
      }
      if let Some(t) = &self.look {
        p = hue_sat(t, p, self.look_srgb);
      }
      if let Some(lut) = &tone {
        p = rgb_tone(lut, p);
      }
      let s = mul_v(&PROPHOTO_TO_SRGB, &p);
      px[0] = s[0].max(0.0) as f32;
      px[1] = s[1].max(0.0) as f32;
      px[2] = s[2].max(0.0) as f32;
    }
  }

  /// Peso da matriz 1 (entre 0 e 1) pela temperatura de cor da cena, como na especificação DNG.
  fn weight(&self, neutral: [f64; 3]) -> f64 {
    let (Some(t1), Some(t2)) = (temp_of(self.illum[0]), temp_of(self.illum[1])) else { return 1.0 };
    let (Some(c1), Some(c2)) = (self.cm[0], self.cm[1]) else { return 1.0 };
    if t1 == t2 {
      return 1.0;
    }
    let wt = |t: f64| (((1.0 / t) - (1.0 / t2)) / ((1.0 / t1) - (1.0 / t2))).clamp(0.0, 1.0);
    let mut t = 5000.0;
    for _ in 0..12 {
      let cm = lerp_m(&c1, &c2, wt(t));
      let xyz = mul_v(&inv3(&cm), &neutral);
      let s = xyz[0] + xyz[1] + xyz[2];
      if s <= 0.0 {
        break;
      }
      let (x, y) = (xyz[0] / s, xyz[1] / s);
      let n = (x - 0.3320) / (0.1858 - y);
      let next = (449.0 * n.powi(3) + 3525.0 * n.powi(2) + 6823.3 * n + 5520.33).clamp(2000.0, 50000.0);
      if (next - t).abs() < 1.0 {
        t = next;
        break;
      }
      t = next;
    }
    wt(t)
  }
}

const D50: [f64; 3] = [0.9642, 1.0, 0.8249];

const XYZ_TO_PROPHOTO: M3 = [[1.3459433, -0.2556075, -0.0511118], [-0.5445989, 1.5081673, 0.0205351], [0.0, 0.0, 1.2118128]];
const PROPHOTO_TO_SRGB: M3 = [[2.0341926, -0.7274198, -0.3067728], [-0.2288108, 1.2317265, -0.0029157], [-0.0085560, -0.1532900, 1.1618460]];

fn temp_of(code: u16) -> Option<f64> {
  Some(match code {
    1 | 4 | 9 => 5500.0,
    2 | 14 => 4150.0,
    3 => 2850.0,
    10 => 6500.0,
    11 => 7500.0,
    12 => 6430.0,
    13 => 5000.0,
    15 => 3525.0,
    16 => 2925.0,
    17 => 2856.0,
    18 => 4874.0,
    19 => 6774.0,
    20 => 5503.0,
    21 => 6504.0,
    22 => 7504.0,
    23 => 5003.0,
    24 => 3200.0,
    _ => return None,
  })
}

fn lerp_m(a: &M3, b: &M3, w: f64) -> M3 {
  let mut m = [[0.0; 3]; 3];
  for i in 0..3 {
    for j in 0..3 {
      m[i][j] = a[i][j] * w + b[i][j] * (1.0 - w);
    }
  }
  m
}

fn mul_m(a: &M3, b: &M3) -> M3 {
  let mut m = [[0.0; 3]; 3];
  for i in 0..3 {
    for j in 0..3 {
      m[i][j] = (0..3).map(|k| a[i][k] * b[k][j]).sum();
    }
  }
  m
}

fn mul_v(a: &M3, v: &[f64; 3]) -> [f64; 3] {
  [0, 1, 2].map(|i| a[i][0] * v[0] + a[i][1] * v[1] + a[i][2] * v[2])
}

fn inv3(m: &M3) -> M3 {
  let [[a, b, c], [d, e, f], [g, h, i]] = *m;
  let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  let k = if det.abs() < 1e-12 { 0.0 } else { 1.0 / det };
  [
    [(e * i - f * h) * k, (c * h - b * i) * k, (b * f - c * e) * k],
    [(f * g - d * i) * k, (a * i - c * g) * k, (c * d - a * f) * k],
    [(d * h - e * g) * k, (b * g - a * h) * k, (a * e - b * d) * k],
  ]
}

/// Adaptação cromática de Bradford entre dois brancos (XYZ).
fn bradford(src: [f64; 3], dst: [f64; 3]) -> M3 {
  const B: M3 = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
  let s = mul_v(&B, &src);
  let d = mul_v(&B, &dst);
  let scale = [[d[0] / s[0], 0.0, 0.0], [0.0, d[1] / s[1], 0.0], [0.0, 0.0, d[2] / s[2]]];
  mul_m(&inv3(&B), &mul_m(&scale, &B))
}

fn srgb_enc(v: f64) -> f64 {
  if v <= 0.0031308 { 12.92 * v } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }
}
fn srgb_dec(v: f64) -> f64 {
  if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
}

/// Tabela de matiz/saturação/valor da especificação DNG (interpolação trilinear, matiz circular).
fn hue_sat(t: &HsTable, rgb: [f64; 3], srgb: bool) -> [f64; 3] {
  let [r, g, b] = rgb;
  let max = r.max(g).max(b);
  let min = r.min(g).min(b);
  let gap = max - min;
  if max <= 0.0 {
    return rgb;
  }
  let mut h = if gap > 0.0 {
    if r == max {
      let h = (g - b) / gap;
      if h < 0.0 { h + 6.0 } else { h }
    } else if g == max {
      2.0 + (b - r) / gap
    } else {
      4.0 + (r - g) / gap
    }
  } else {
    0.0
  };
  let mut s = if gap > 0.0 { gap / max } else { 0.0 };
  let mut v = max;
  let vin = if srgb { srgb_enc(v.min(1.0)) } else { v.min(1.0) };

  let hf = h * t.hue as f64 / 6.0;
  let sf = s * (t.sat - 1) as f64;
  let vf = vin * (t.val.max(1) - 1) as f64;
  let h0 = hf.floor() as isize;
  let s0 = (sf.floor() as usize).min(t.sat - 2);
  let v0 = if t.val > 1 { (vf.floor() as usize).min(t.val - 2) } else { 0 };
  let (fh, fs, fv) = (hf - h0 as f64, sf - s0 as f64, if t.val > 1 { vf - v0 as f64 } else { 0.0 });
  let at = |vi: usize, hi: isize, si: usize| -> [f64; 3] {
    let hi = hi.rem_euclid(t.hue as isize) as usize;
    let k = ((vi * t.hue + hi) * t.sat + si) * 3;
    [t.data[k] as f64, t.data[k + 1] as f64, t.data[k + 2] as f64]
  };
  let mut acc = [0.0; 3];
  for (dv, wv) in [(0usize, 1.0 - fv), (1, fv)] {
    if wv == 0.0 || (dv == 1 && t.val < 2) {
      continue;
    }
    for (dh, wh) in [(0isize, 1.0 - fh), (1, fh)] {
      for (ds, ws) in [(0usize, 1.0 - fs), (1, fs)] {
        let w = wv * wh * ws;
        if w == 0.0 {
          continue;
        }
        let e = at(v0 + dv, h0 + dh, s0 + ds);
        // A mudança de matiz é interpolada em graus; escalas, linearmente.
        acc[0] += w * e[0];
        acc[1] += w * e[1];
        acc[2] += w * e[2];
      }
    }
  }
  h += acc[0] * 6.0 / 360.0;
  h = h.rem_euclid(6.0);
  s = (s * acc[1]).clamp(0.0, 1.0);
  if srgb {
    v = srgb_dec((vin * acc[2]).min(1.0)) + (v - v.min(1.0));
  } else {
    v *= acc[2];
  }
  let i = h.floor();
  let f = h - i;
  let p = v * (1.0 - s);
  let q = v * (1.0 - s * f);
  let tt = v * (1.0 - s * (1.0 - f));
  match i as i32 {
    0 => [v, tt, p],
    1 => [q, v, p],
    2 => [p, v, tt],
    3 => [p, q, v],
    4 => [tt, p, v],
    _ => [v, p, q],
  }
}

const TONE_N: usize = 4096;

/// Curva de tom do perfil (pares x,y) numa tabela, com interpolação cúbica monotônica.
fn tone_lut(pts: &[f32]) -> Vec<f32> {
  let xs: Vec<f64> = pts.chunks_exact(2).map(|p| p[0] as f64).collect();
  let ys: Vec<f64> = pts.chunks_exact(2).map(|p| p[1] as f64).collect();
  let n = xs.len();
  let mut d = vec![0.0; n];
  let sl: Vec<f64> = (0..n - 1).map(|i| (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]).max(1e-9)).collect();
  d[0] = sl[0];
  d[n - 1] = sl[n - 2];
  for i in 1..n - 1 {
    d[i] = if sl[i - 1] * sl[i] <= 0.0 { 0.0 } else { (sl[i - 1] + sl[i]) / 2.0 };
  }
  for i in 0..n - 1 {
    if sl[i] == 0.0 {
      d[i] = 0.0;
      d[i + 1] = 0.0;
      continue;
    }
    let a = d[i] / sl[i];
    let b = d[i + 1] / sl[i];
    let h = a * a + b * b;
    if h > 9.0 {
      let t = 3.0 / h.sqrt();
      d[i] = t * a * sl[i];
      d[i + 1] = t * b * sl[i];
    }
  }
  (0..TONE_N)
    .map(|k| {
      let x = k as f64 / (TONE_N - 1) as f64;
      let i = (0..n - 1).find(|&i| x <= xs[i + 1]).unwrap_or(n - 2);
      let hlen = (xs[i + 1] - xs[i]).max(1e-9);
      let t = ((x - xs[i]) / hlen).clamp(0.0, 1.0);
      let (t2, t3) = (t * t, t * t * t);
      (ys[i] * (2.0 * t3 - 3.0 * t2 + 1.0) + d[i] * hlen * (t3 - 2.0 * t2 + t) + ys[i + 1] * (-2.0 * t3 + 3.0 * t2) + d[i + 1] * hlen * (t3 - t2)) as f32
    })
    .collect()
}

fn curve(lut: &[f32], x: f64) -> f64 {
  let p = x.clamp(0.0, 1.0) * (TONE_N - 1) as f64;
  let i = (p.floor() as usize).min(TONE_N - 2);
  let f = p - i as f64;
  lut[i] as f64 * (1.0 - f) + lut[i + 1] as f64 * f
}

/// Curva de tom que preserva o matiz (RefBaselineRGBTone da especificação DNG).
fn rgb_tone(lut: &[f32], c: [f64; 3]) -> [f64; 3] {
  let mut idx = [0usize, 1, 2];
  idx.sort_by(|a, b| c[*b].partial_cmp(&c[*a]).unwrap_or(std::cmp::Ordering::Equal));
  let (hi, mid, lo) = (c[idx[0]].clamp(0.0, 1.0), c[idx[1]].clamp(0.0, 1.0), c[idx[2]].clamp(0.0, 1.0));
  let (h2, l2) = (curve(lut, hi), curve(lut, lo));
  let m2 = if hi > lo { l2 + (h2 - l2) * (mid - lo) / (hi - lo) } else { h2 };
  let mut out = [0.0; 3];
  out[idx[0]] = h2;
  out[idx[1]] = m2;
  out[idx[2]] = l2;
  out
}

#[cfg(test)]
pub(crate) mod tests {
  use super::*;

  /// Monta um DCP mínimo (little endian) para os testes.
  pub fn build(fm: Option<[f64; 9]>, cm: [f64; 9], hsm: Option<(u32, u32, Vec<f32>)>, tone: Option<Vec<f32>>) -> Vec<u8> {
    let mut entries: Vec<(u16, u16, u32, Vec<u8>)> = vec![];
    let srat = |v: &[f64]| v.iter().flat_map(|x| [((x * 10000.0).round() as i32).to_le_bytes(), 10000i32.to_le_bytes()].concat()).collect::<Vec<u8>>();
    let ascii = |s: &str| [s.as_bytes(), &[0]].concat();
    entries.push((50708, 2, 6, ascii("Teste")));
    entries.push((50721, 10, 9, srat(&cm)));
    entries.push((50778, 3, 1, vec![21, 0]));
    entries.push((50936, 2, 10, ascii("Perfil 01")));
    if let Some((h, s, data)) = &hsm {
      let dims = [*h, *s, 1].iter().flat_map(|v| v.to_le_bytes()).collect();
      entries.push((50937, 4, 3, dims));
      entries.push((50938, 11, data.len() as u32, data.iter().flat_map(|v| v.to_le_bytes()).collect()));
    }
    if let Some(t) = &tone {
      entries.push((50940, 11, t.len() as u32, t.iter().flat_map(|v| v.to_le_bytes()).collect()));
    }
    if let Some(f) = fm {
      entries.push((50964, 10, 9, srat(&f)));
    }
    entries.sort_by_key(|e| e.0);
    let mut out = b"IIRC".to_vec();
    out.extend_from_slice(&8u32.to_le_bytes());
    let n = entries.len();
    out.extend_from_slice(&(n as u16).to_le_bytes());
    let mut data_off = 8 + 2 + n * 12 + 4;
    let mut blob = vec![];
    for (tag, typ, count, bytes) in &entries {
      out.extend_from_slice(&tag.to_le_bytes());
      out.extend_from_slice(&typ.to_le_bytes());
      out.extend_from_slice(&count.to_le_bytes());
      if bytes.len() <= 4 {
        let mut b = bytes.clone();
        b.resize(4, 0);
        out.extend_from_slice(&b);
      } else {
        out.extend_from_slice(&(data_off as u32).to_le_bytes());
        blob.extend_from_slice(bytes);
        data_off += bytes.len();
      }
    }
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&blob);
    out
  }

  // ProPhoto → XYZ D50: uma "câmera" que já vê em ProPhoto linear.
  const PRO_TO_XYZ: [f64; 9] = [0.7976749, 0.1351917, 0.0313534, 0.2880402, 0.7118741, 0.0000857, 0.0, 0.0, 0.8252100];

  #[test]
  fn le_nome_camera_e_tabelas() {
    let d = Dcp::parse(&build(Some(PRO_TO_XYZ), PRO_TO_XYZ, None, None)).unwrap();
    assert_eq!(d.name, "Perfil 01");
    assert_eq!(d.camera, "Teste");
    assert!(!d.info().has_tables);
  }

  #[test]
  fn neutro_continua_neutro() {
    let d = Dcp::parse(&build(Some(PRO_TO_XYZ), PRO_TO_XYZ, None, None)).unwrap();
    let mut px = [0.5f32, 0.5, 0.5];
    d.apply(&mut px, [1.0, 1.0, 1.0]);
    assert!((px[0] - px[1]).abs() < 0.01 && (px[1] - px[2]).abs() < 0.01, "{px:?}");
    assert!((px[1] - 0.5).abs() < 0.02, "{px:?}");
  }

  #[test]
  fn tabela_de_matiz_gira_a_cor() {
    // 6 matizes x 2 saturações: gira tudo +60° (vermelho vira amarelo).
    let mut data = vec![];
    for _h in 0..6 {
      for _s in 0..2 {
        data.extend_from_slice(&[60.0f32, 1.0, 1.0]);
      }
    }
    let d = Dcp::parse(&build(Some(PRO_TO_XYZ), PRO_TO_XYZ, Some((6, 2, data)), None)).unwrap();
    let mut px = [0.6f32, 0.1, 0.1];
    d.apply(&mut px, [1.0, 1.0, 1.0]);
    assert!(px[1] > px[2] * 2.0 && px[0] > px[2] * 2.0, "esperava amarelado: {px:?}");
  }

  #[test]
  fn curva_de_tom_clareia_os_medios() {
    let tone = vec![0.0, 0.0, 0.25, 0.4, 1.0, 1.0];
    let d = Dcp::parse(&build(Some(PRO_TO_XYZ), PRO_TO_XYZ, None, Some(tone))).unwrap();
    let mut px = [0.25f32, 0.25, 0.25];
    d.apply(&mut px, [1.0, 1.0, 1.0]);
    assert!(px[1] > 0.3, "{px:?}");
  }

  #[test]
  fn arquivo_errado_vira_erro() {
    assert!(Dcp::parse(b"nada disso").is_err());
  }
}
