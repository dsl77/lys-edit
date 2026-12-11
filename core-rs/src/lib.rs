//! Núcleo de imagem do LYS EDIT.
//!
//! Lê e revela arquivos RAW (Canon, Sony, Nikon, Fujifilm, Panasonic, Olympus, DNG e outros
//! suportados pelo `rawler`) e entrega a imagem em ponto flutuante de 16 bits (half float),
//! codificada em sRGB, pronta para virar textura na GPU. O mesmo código roda no app desktop
//! (nativo) e no navegador (WebAssembly).

use half::f16;
use rawler::decoders::{Orientation, RawDecodeParams};
use rawler::imgop::develop::{Intermediate, ProcessingStep, RawDevelop};
use rawler::rawsource::RawSource;
use serde::Serialize;

#[cfg(feature = "wasm")]
pub mod wasm;

/// Metadados principais de um arquivo RAW.
#[derive(Debug, Clone, Serialize, Default)]
pub struct RawInfo {
  pub make: String,
  pub model: String,
  pub lens: Option<String>,
  pub iso: Option<u32>,
  pub exposure_time: Option<String>,
  pub fnumber: Option<f32>,
  pub focal_length: Option<f32>,
  pub captured_at: Option<String>,
  pub orientation: u16,
  pub width: usize,
  pub height: usize,
}

/// Imagem revelada: RGBA em half float (bits u16), sRGB, linhas de cima para baixo.
pub struct Developed {
  pub width: usize,
  pub height: usize,
  pub rgba_f16: Vec<u16>,
}

fn err<E: std::fmt::Display>(e: E) -> String {
  e.to_string()
}

fn rational(r: &Option<rawler::formats::tiff::Rational>) -> Option<f32> {
  r.as_ref().filter(|r| r.d != 0).map(|r| r.n as f32 / r.d as f32)
}

/// Lê só os metadados (rápido; não decodifica os pixels).
pub fn info(bytes: &[u8]) -> Result<RawInfo, String> {
  let src = RawSource::new_from_slice(bytes);
  let decoder = rawler::get_decoder(&src).map_err(err)?;
  let params = RawDecodeParams::default();
  let md = decoder.raw_metadata(&src, &params).map_err(err)?;
  let raw = decoder.raw_image(&src, &params, true).map_err(err)?;
  let exif = &md.exif;
  let exposure_time = exif.exposure_time.as_ref().filter(|r| r.d != 0).map(|r| {
    if r.n >= r.d { format!("{}s", r.n as f32 / r.d as f32) } else { format!("1/{}", (r.d as f32 / r.n.max(1) as f32).round()) }
  });
  let (w, h) = match raw.crop_area {
    Some(c) => (c.d.w, c.d.h),
    None => (raw.width, raw.height),
  };
  Ok(RawInfo {
    make: md.make.clone(),
    model: md.model.clone(),
    lens: md.lens.as_ref().map(|l| l.lens_name.clone()).or_else(|| exif.lens_model.clone()),
    iso: exif.iso_speed.or(exif.iso_speed_ratings.map(u32::from)),
    exposure_time,
    fnumber: rational(&exif.fnumber),
    focal_length: rational(&exif.focal_length),
    captured_at: exif.date_time_original.clone(),
    orientation: raw.orientation.to_u16(),
    width: w,
    height: h,
  })
}

#[inline]
fn srgb_encode(v: f32) -> f32 {
  // Função de transferência sRGB; acima de 1.0 continua a curva para preservar altas luzes.
  if v <= 0.0031308 { (v * 12.92).max(0.0) } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }
}

/// Reduz por um fator inteiro com média de blocos (rápido e sem serrilhado).
fn box_downscale(rgb: &[f32], w: usize, h: usize, factor: usize) -> (Vec<f32>, usize, usize) {
  if factor <= 1 {
    return (rgb.to_vec(), w, h);
  }
  let nw = w / factor;
  let nh = h / factor;
  let mut out = vec![0f32; nw * nh * 3];
  let inv = 1.0 / (factor * factor) as f32;
  for y in 0..nh {
    for x in 0..nw {
      let mut acc = [0f32; 3];
      for dy in 0..factor {
        let row = (y * factor + dy) * w;
        for dx in 0..factor {
          let i = (row + x * factor + dx) * 3;
          acc[0] += rgb[i];
          acc[1] += rgb[i + 1];
          acc[2] += rgb[i + 2];
        }
      }
      let o = (y * nw + x) * 3;
      out[o] = acc[0] * inv;
      out[o + 1] = acc[1] * inv;
      out[o + 2] = acc[2] * inv;
    }
  }
  (out, nw, nh)
}

/// Aplica a orientação EXIF a um buffer de `n` canais. Devolve (buffer, largura, altura).
pub fn orient<T: Copy + Default>(data: &[T], w: usize, h: usize, n: usize, o: Orientation) -> (Vec<T>, usize, usize) {
  let (nw, nh, map): (usize, usize, Box<dyn Fn(usize, usize) -> (usize, usize)>) = match o {
    Orientation::HorizontalFlip => (w, h, Box::new(move |x, y| (w - 1 - x, y))),
    Orientation::Rotate180 => (w, h, Box::new(move |x, y| (w - 1 - x, h - 1 - y))),
    Orientation::VerticalFlip => (w, h, Box::new(move |x, y| (x, h - 1 - y))),
    Orientation::Transpose => (h, w, Box::new(move |x, y| (y, x))),
    Orientation::Rotate90 => (h, w, Box::new(move |x, y| (y, h - 1 - x))),
    Orientation::Transverse => (h, w, Box::new(move |x, y| (w - 1 - y, h - 1 - x))),
    Orientation::Rotate270 => (h, w, Box::new(move |x, y| (w - 1 - y, x))),
    _ => return (data.to_vec(), w, h),
  };
  let mut out = vec![T::default(); nw * nh * n];
  for y in 0..nh {
    for x in 0..nw {
      let (sx, sy) = map(x, y);
      let s = (sy * w + sx) * n;
      let d = (y * nw + x) * n;
      out[d..d + n].copy_from_slice(&data[s..s + n]);
    }
  }
  (out, nw, nh)
}

/// Revela o RAW: demosaico, balanço de branco da câmera, matriz de cor da câmera para sRGB
/// linear, recorte padrão; depois reduz (se `max_side` > 0), codifica em sRGB e orienta.
pub fn develop(bytes: &[u8], max_side: usize) -> Result<Developed, String> {
  let src = RawSource::new_from_slice(bytes);
  let decoder = rawler::get_decoder(&src).map_err(err)?;
  let raw = decoder.raw_image(&src, &RawDecodeParams::default(), false).map_err(err)?;
  let orientation = raw.orientation;
  let dev = RawDevelop::new_with(&[
    ProcessingStep::Rescale,
    ProcessingStep::Demosaic,
    ProcessingStep::FujiRotate,
    ProcessingStep::CropActiveArea,
    ProcessingStep::WhiteBalance,
    ProcessingStep::Calibrate,
    ProcessingStep::CropDefault,
  ]);
  let (rgb, w, h) = match dev.develop_intermediate(&raw).map_err(err)? {
    Intermediate::ThreeColor(p) => {
      let d = p.dim();
      (p.flatten(), d.w, d.h)
    }
    Intermediate::Monochrome(p) => {
      let d = p.dim();
      (p.data.iter().flat_map(|v| [*v, *v, *v]).collect(), d.w, d.h)
    }
    Intermediate::FourColor(p) => {
      let d = p.dim();
      (p.data.iter().flat_map(|v| [v[0], v[1], v[2]]).collect(), d.w, d.h)
    }
  };
  let factor = if max_side > 0 { w.max(h).div_ceil(max_side).max(1) } else { 1 };
  let (rgb, w, h) = box_downscale(&rgb, w, h, factor);
  let mut rgba = vec![0u16; w * h * 4];
  let one = f16::from_f32(1.0).to_bits();
  for (i, px) in rgb.chunks_exact(3).enumerate() {
    let o = i * 4;
    rgba[o] = f16::from_f32(srgb_encode(px[0])).to_bits();
    rgba[o + 1] = f16::from_f32(srgb_encode(px[1])).to_bits();
    rgba[o + 2] = f16::from_f32(srgb_encode(px[2])).to_bits();
    rgba[o + 3] = one;
  }
  let (rgba, w, h) = orient(&rgba, w, h, 4, orientation);
  Ok(Developed { width: w, height: h, rgba_f16: rgba })
}

/// Prévia rápida em JPEG: usa a prévia embutida no RAW (sem revelar), orientada e reduzida.
/// Se o arquivo não tiver prévia embutida, revela em tamanho reduzido.
pub fn preview_jpeg(bytes: &[u8], max_side: u32) -> Result<Vec<u8>, String> {
  let src = RawSource::new_from_slice(bytes);
  let decoder = rawler::get_decoder(&src).map_err(err)?;
  let params = RawDecodeParams::default();
  let embedded = decoder.preview_image(&src, &params).ok().flatten().or_else(|| decoder.thumbnail_image(&src, &params).ok().flatten());
  let img = match embedded {
    Some(img) => {
      let o = decoder.raw_image(&src, &params, true).map(|r| r.orientation).unwrap_or(Orientation::Normal);
      let rgb = img.to_rgb8();
      let (w, h) = (rgb.width() as usize, rgb.height() as usize);
      let (data, w, h) = orient(rgb.as_raw(), w, h, 3, o);
      image::RgbImage::from_raw(w as u32, h as u32, data).ok_or("prévia inválida")?
    }
    None => {
      let d = develop(bytes, max_side as usize)?;
      let data: Vec<u8> = d
        .rgba_f16
        .chunks_exact(4)
        .flat_map(|p| [0, 1, 2].map(|c| (f16::from_bits(p[c]).to_f32().clamp(0.0, 1.0) * 255.0).round() as u8))
        .collect();
      image::RgbImage::from_raw(d.width as u32, d.height as u32, data).ok_or("prévia inválida")?
    }
  };
  let img = if img.width().max(img.height()) > max_side && max_side > 0 {
    image::DynamicImage::ImageRgb8(img).resize(max_side, max_side, image::imageops::FilterType::Triangle).to_rgb8()
  } else {
    img
  };
  let mut out = Vec::new();
  image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 85).encode_image(&img).map_err(err)?;
  Ok(out)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn orientacao_rotaciona_90() {
    // 2x1: [a b] → rotacionado 90° horário vira 1x2: [a; b]
    let (out, w, h) = orient(&[1u8, 2], 2, 1, 1, Orientation::Rotate90);
    assert_eq!((w, h), (1, 2));
    assert_eq!(out, vec![1, 2]);
    let (out, w, h) = orient(&[1u8, 2], 2, 1, 1, Orientation::Rotate270);
    assert_eq!((w, h), (1, 2));
    assert_eq!(out, vec![2, 1]);
  }

  #[test]
  fn reducao_por_blocos_faz_media() {
    let rgb = vec![0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0];
    let (out, w, h) = box_downscale(&rgb, 2, 2, 2);
    assert_eq!((w, h), (1, 1));
    assert!((out[0] - 0.5).abs() < 1e-6);
  }

  #[test]
  fn srgb_preserva_altas_luzes() {
    assert!((srgb_encode(1.0) - 1.0).abs() < 1e-4);
    assert!(srgb_encode(2.0) > 1.0);
    assert_eq!(srgb_encode(-1.0), 0.0);
  }

  #[test]
  fn arquivo_invalido_vira_erro() {
    assert!(develop(b"nao sou um raw", 0).is_err());
    assert!(info(b"").is_err());
  }
}
