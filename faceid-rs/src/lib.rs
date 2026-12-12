//! Identificação de rostos do NORVA Pro.
//!
//! Roda a rede SFace (MobileFaceNet, licença Apache-2.0, do OpenCV Zoo) num formato próprio e
//! compacto ("NFID"): normalizações já dobradas nas convoluções, pesos das convoluções em 8 bits
//! por canal e a camada final em 4 bits por bloco. O modelo ocupa ~7 MB na memória, nada é gravado
//! em disco e não há dependências. Entrada: rosto alinhado de 112×112 (RGBA). Saída: 128 números
//! que descrevem o rosto; rostos da mesma pessoa ficam próximos (cosseno alto).

use std::cell::RefCell;

pub const SIDE: usize = 112;
pub const DIM: usize = 128;

enum Kind {
    Full,
    Depthwise,
    Pointwise,
}

struct Conv {
    kind: Kind,
    stride: usize,
    cout: usize,
    cin: usize,
    scale: Vec<f32>,
    bias: Vec<f32>,
    prelu: Vec<f32>,
    w: Vec<i8>,
}

struct Fc {
    cout: usize,
    cin: usize,
    block: usize,
    scale: Vec<f32>,
    bias: Vec<f32>,
    /// Dois pesos de 4 bits por byte (nibble baixo primeiro), com deslocamento de +8.
    w: Vec<u8>,
}

pub struct Net {
    convs: Vec<Conv>,
    fc: Fc,
}

struct Reader<'a> {
    b: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let s = self.b.get(self.at..self.at.checked_add(n)?)?;
        self.at += n;
        Some(s)
    }
    fn u8(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }
    fn u16(&mut self) -> Option<u16> {
        Some(u16::from_le_bytes(self.take(2)?.try_into().ok()?))
    }
    fn u32(&mut self) -> Option<usize> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?) as usize)
    }
    fn f32s(&mut self, n: usize) -> Option<Vec<f32>> {
        let s = self.take(n.checked_mul(4)?)?;
        Some(s.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
    }
}

impl Net {
    /// Lê o modelo no formato NFID. Devolve `None` se o arquivo estiver corrompido.
    pub fn parse(b: &[u8]) -> Option<Net> {
        let mut r = Reader { b, at: 0 };
        if r.take(4)? != b"NFID" || r.u32()? != 1 {
            return None;
        }
        let n = r.u32()?;
        let mut convs = Vec::new();
        let mut fc = None;
        for _ in 0..n {
            let kind = r.u8()?;
            let stride = r.u8()? as usize;
            r.u16()?;
            let cout = r.u32()?;
            let cin = r.u32()?;
            if kind == 3 {
                let block = r.u32()?;
                if block == 0 || cin % block != 0 || cin % 2 != 0 {
                    return None;
                }
                let scale = r.f32s(cout * (cin / block))?;
                let bias = r.f32s(cout)?;
                let w = r.take(cout * cin / 2)?.to_vec();
                fc = Some(Fc { cout, cin, block, scale, bias, w });
            } else {
                let (kind, k) = match kind {
                    0 => (Kind::Full, 9),
                    1 => (Kind::Depthwise, 9),
                    2 => (Kind::Pointwise, 1),
                    _ => return None,
                };
                if !(1..=2).contains(&stride) {
                    return None;
                }
                let scale = r.f32s(cout)?;
                let bias = r.f32s(cout)?;
                let prelu = r.f32s(cout)?;
                let w = r.take(cout * cin * k)?.iter().map(|&v| v as i8).collect();
                convs.push(Conv { kind, stride, cout, cin, scale, bias, prelu, w });
            }
        }
        let fc = fc?;
        if fc.cout != DIM {
            return None;
        }
        Some(Net { convs, fc })
    }

    /// Calcula a assinatura (128 números, norma 1) de um rosto alinhado de 112×112 em RGBA.
    pub fn embed(&self, rgba: &[u8], out: &mut [f32]) -> bool {
        if rgba.len() < SIDE * SIDE * 4 || out.len() < DIM {
            return false;
        }
        let plane = SIDE * SIDE;
        let mut x = vec![0f32; 3 * plane];
        for i in 0..plane {
            for c in 0..3 {
                x[c * plane + i] = (rgba[i * 4 + c] as f32 - 127.5) / 128.0;
            }
        }
        let (mut c, mut h, mut w) = (3usize, SIDE, SIDE);
        let mut y = Vec::new();
        let mut pad = Vec::new();
        for l in &self.convs {
            if l.cin != if matches!(l.kind, Kind::Depthwise) { 1 } else { c } {
                return false;
            }
            let (ho, wo) = ((h - 1) / l.stride + 1, (w - 1) / l.stride + 1);
            y.clear();
            y.resize(l.cout * ho * wo, 0.0);
            match l.kind {
                Kind::Pointwise => pointwise(l, &x, &mut y, h * w),
                Kind::Depthwise => {
                    for ch in 0..c {
                        padded(&x[ch * h * w..(ch + 1) * h * w], h, w, &mut pad);
                        let k = &l.w[ch * 9..ch * 9 + 9];
                        conv3(&pad, w + 2, k, 1.0, &mut y[ch * ho * wo..(ch + 1) * ho * wo], ho, wo, l.stride);
                    }
                }
                Kind::Full => {
                    for ci in 0..c {
                        padded(&x[ci * h * w..(ci + 1) * h * w], h, w, &mut pad);
                        for o in 0..l.cout {
                            let k = &l.w[(o * c + ci) * 9..(o * c + ci) * 9 + 9];
                            conv3(&pad, w + 2, k, 1.0, &mut y[o * ho * wo..(o + 1) * ho * wo], ho, wo, l.stride);
                        }
                    }
                }
            }
            // Escala do canal, viés (normalização dobrada) e PReLU.
            let n = ho * wo;
            for o in 0..l.cout {
                let (s, b, a) = (l.scale[o], l.bias[o], l.prelu[o]);
                for v in &mut y[o * n..(o + 1) * n] {
                    let t = *v * s + b;
                    *v = if t > 0.0 { t } else { a * t };
                }
            }
            std::mem::swap(&mut x, &mut y);
            (c, h, w) = (l.cout, ho, wo);
        }
        let f = &self.fc;
        if c * h * w != f.cin {
            return false;
        }
        let nb = f.cin / f.block;
        let mut norm = 0f32;
        for o in 0..f.cout {
            let mut total = 0f32;
            for b in 0..nb {
                let base = (o * f.cin + b * f.block) / 2;
                let xs = &x[b * f.block..(b + 1) * f.block];
                let mut acc = [0f32; 4];
                for (j, pair) in f.w[base..base + f.block / 2].chunks_exact(2).enumerate() {
                    let i = j * 4;
                    acc[0] += ((pair[0] & 15) as f32 - 8.0) * xs[i];
                    acc[1] += ((pair[0] >> 4) as f32 - 8.0) * xs[i + 1];
                    acc[2] += ((pair[1] & 15) as f32 - 8.0) * xs[i + 2];
                    acc[3] += ((pair[1] >> 4) as f32 - 8.0) * xs[i + 3];
                }
                total += (acc[0] + acc[1] + acc[2] + acc[3]) * f.scale[o * nb + b];
            }
            let v = total + f.bias[o];
            out[o] = v;
            norm += v * v;
        }
        let inv = 1.0 / norm.sqrt().max(1e-12);
        for v in &mut out[..DIM] {
            *v *= inv;
        }
        true
    }
}

/// Copia um canal para um buffer com borda de zeros de 1 pixel.
fn padded(src: &[f32], h: usize, w: usize, pad: &mut Vec<f32>) {
    pad.clear();
    pad.resize((h + 2) * (w + 2), 0.0);
    for r in 0..h {
        pad[(r + 1) * (w + 2) + 1..(r + 1) * (w + 2) + 1 + w].copy_from_slice(&src[r * w..(r + 1) * w]);
    }
}

/// Convolução 3×3 de um canal já com borda, somando no destino.
#[allow(clippy::too_many_arguments)]
fn conv3(pad: &[f32], pw: usize, k: &[i8], mul: f32, out: &mut [f32], ho: usize, wo: usize, stride: usize) {
    let k: [f32; 9] = std::array::from_fn(|i| k[i] as f32 * mul);
    for oy in 0..ho {
        let row = &mut out[oy * wo..(oy + 1) * wo];
        for dy in 0..3 {
            let base = (oy * stride + dy) * pw;
            for dx in 0..3 {
                let kv = k[dy * 3 + dx];
                if stride == 1 {
                    let src = &pad[base + dx..base + dx + wo];
                    for (o, s) in row.iter_mut().zip(src) {
                        *o += kv * s;
                    }
                } else {
                    for (ox, o) in row.iter_mut().enumerate() {
                        *o += kv * pad[base + ox * stride + dx];
                    }
                }
            }
        }
    }
}

/// Convolução 1×1: produto de matrizes com blocos de 4 saídas × 8 pixels mantidos em registradores.
fn pointwise(l: &Conv, x: &[f32], y: &mut [f32], n: usize) {
    let cin = l.cin;
    let mut o = 0;
    while o < l.cout {
        let rows = (l.cout - o).min(4);
        // Pesos do bloco intercalados (c, r) e já em f32: leitura sequencial no laço interno.
        let mut wb = vec![0f32; cin * 4];
        for c in 0..cin {
            for r in 0..rows {
                wb[c * 4 + r] = l.w[(o + r) * cin + c] as f32;
            }
        }
        let mut p = 0;
        while p < n {
            let len = (n - p).min(8);
            let mut acc = [[0f32; 8]; 4];
            if len == 8 {
                for (c, w4) in wb.chunks_exact(4).enumerate() {
                    let xs: &[f32; 8] = x[c * n + p..c * n + p + 8].try_into().unwrap();
                    for r in 0..4 {
                        let wv = w4[r];
                        for j in 0..8 {
                            acc[r][j] += wv * xs[j];
                        }
                    }
                }
            } else {
                for (c, w4) in wb.chunks_exact(4).enumerate() {
                    for r in 0..4 {
                        for j in 0..len {
                            acc[r][j] += w4[r] * x[c * n + p + j];
                        }
                    }
                }
            }
            for (r, a) in acc.iter().enumerate().take(rows) {
                y[(o + r) * n + p..(o + r) * n + p + len].copy_from_slice(&a[..len]);
            }
            p += len;
        }
        o += rows;
    }
}

// ---- Interface para WebAssembly (sem wasm-bindgen) ----

thread_local! {
    static NET: RefCell<Option<Net>> = const { RefCell::new(None) };
    static OUT: RefCell<[f32; DIM]> = const { RefCell::new([0.0; DIM]) };
}

/// Reserva memória dentro do módulo para o JavaScript escrever (modelo ou rosto).
#[unsafe(no_mangle)]
pub extern "C" fn nfid_alloc(n: usize) -> *mut u8 {
    let mut v = vec![0u8; n];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// Libera memória reservada com `nfid_alloc`.
///
/// # Safety
/// `p` e `n` precisam vir de uma chamada a `nfid_alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nfid_free(p: *mut u8, n: usize) {
    unsafe { drop(Vec::from_raw_parts(p, n, n)) };
}

/// Carrega o modelo; devolve 1 se deu certo.
///
/// # Safety
/// `p` precisa apontar para `n` bytes válidos.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nfid_load(p: *const u8, n: usize) -> i32 {
    let bytes = unsafe { std::slice::from_raw_parts(p, n) };
    let net = Net::parse(bytes);
    let ok = net.is_some() as i32;
    NET.with(|c| *c.borrow_mut() = net);
    ok
}

/// Calcula a assinatura de um rosto 112×112 RGBA; devolve o endereço dos 128 números ou 0.
///
/// # Safety
/// `p` precisa apontar para 112×112×4 bytes válidos.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nfid_embed(p: *const u8) -> *const f32 {
    let rgba = unsafe { std::slice::from_raw_parts(p, SIDE * SIDE * 4) };
    NET.with(|n| {
        let n = n.borrow();
        let Some(net) = n.as_ref() else { return std::ptr::null() };
        OUT.with(|o| {
            let mut o = o.borrow_mut();
            if net.embed(rgba, &mut o[..]) { o.as_ptr() } else { std::ptr::null() }
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Compara com a referência do ONNX Runtime (rede original em 32 bits), quando os arquivos de
    /// conferência existem na máquina (gerados pelo script de conversão).
    #[test]
    fn confere_com_a_rede_original() {
        let (Ok(model), Ok(faces), Ok(refs)) = (
            std::fs::read("/tmp/fid/sface-norva.bin"),
            std::fs::read("/tmp/fid/rostos.rgba"),
            std::fs::read("/tmp/fid/rostos.ref"),
        ) else {
            eprintln!("arquivos de conferência ausentes; teste pulado");
            return;
        };
        let net = Net::parse(&model).expect("modelo");
        let n = faces.len() / (SIDE * SIDE * 4);
        let refs: Vec<f32> = refs.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
        let mut out = [0f32; DIM];
        let t = std::time::Instant::now();
        let mut worst = 1f32;
        for i in 0..n {
            assert!(net.embed(&faces[i * SIDE * SIDE * 4..], &mut out));
            let r = &refs[i * DIM..(i + 1) * DIM];
            let rn = r.iter().map(|v| v * v).sum::<f32>().sqrt();
            let cos = out.iter().zip(r).map(|(a, b)| a * b).sum::<f32>() / rn;
            worst = worst.min(cos);
        }
        eprintln!("{n} rostos, {:?} por rosto, pior cosseno {worst}", t.elapsed() / n as u32);
        assert!(worst > 0.98, "pior cosseno {worst}");
    }

    #[test]
    fn recusa_arquivo_invalido() {
        assert!(Net::parse(b"NFID\x01\0\0\0").is_none());
        assert!(Net::parse(b"xxxx").is_none());
    }
}
