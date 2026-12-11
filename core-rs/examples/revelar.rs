//! Uso: cargo run --release --example revelar -- arquivo.RAW saida.png [lado_maximo]
use half::f16;
use std::time::Instant;

fn main() {
  let args: Vec<String> = std::env::args().collect();
  let bytes = std::fs::read(&args[1]).expect("ler arquivo");
  let max_side: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(0);
  let t = Instant::now();
  println!("{}", serde_json::to_string_pretty(&lys_core::info(&bytes).unwrap()).unwrap());
  println!("metadados: {:?}", t.elapsed());
  let t = Instant::now();
  let p = lys_core::preview_jpeg(&bytes, 480).unwrap();
  println!("prévia embutida: {:?} ({} bytes)", t.elapsed(), p.len());
  std::fs::write(format!("{}.preview.jpg", args[2]), p).unwrap();
  let t = Instant::now();
  let d = lys_core::develop(&bytes, max_side).unwrap();
  println!("revelação: {:?} -> {}x{}", t.elapsed(), d.width, d.height);
  let over = d.rgba_f16.chunks_exact(4).filter(|p| f16::from_bits(p[1]).to_f32() > 1.0).count();
  println!("pixels acima de 1.0: {over}");
  let rgb: Vec<u8> = d.rgba_f16.chunks_exact(4).flat_map(|p| [0, 1, 2].map(|c| (f16::from_bits(p[c]).to_f32().clamp(0.0, 1.0) * 255.0) as u8)).collect();
  image::RgbImage::from_raw(d.width as u32, d.height as u32, rgb).unwrap().save_with_format(&args[2], image::ImageFormat::Png).ok();
}
