//! App desktop do LYS EDIT: a mesma interface do navegador, com o núcleo Rust rodando nativo
//! (mais rápido que o WebAssembly e sem limite de memória do navegador).

use tauri::ipc::{InvokeBody, Request, Response};

fn body<'a>(req: &'a Request<'_>) -> Result<&'a [u8], String> {
  match req.body() {
    InvokeBody::Raw(b) => Ok(b),
    _ => Err("corpo binário esperado".into()),
  }
}

fn max_side(req: &Request<'_>) -> usize {
  req.headers().get("x-max-side").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0)
}

#[tauri::command]
async fn raw_info(req: Request<'_>) -> Result<String, String> {
  let info = lys_core::info(body(&req)?)?;
  serde_json::to_string(&info).map_err(|e| e.to_string())
}

#[tauri::command]
async fn raw_preview(req: Request<'_>) -> Result<Response, String> {
  Ok(Response::new(lys_core::preview_jpeg(body(&req)?, max_side(&req) as u32)?))
}

/// Resposta: 4 bytes de largura + 4 de altura (little endian) + pixels RGBA half float.
#[tauri::command]
async fn raw_develop(req: Request<'_>) -> Result<Response, String> {
  let d = lys_core::develop(body(&req)?, max_side(&req))?;
  let mut out = Vec::with_capacity(8 + d.rgba_f16.len() * 2);
  out.extend_from_slice(&(d.width as u32).to_le_bytes());
  out.extend_from_slice(&(d.height as u32).to_le_bytes());
  for v in d.rgba_f16 {
    out.extend_from_slice(&v.to_le_bytes());
  }
  Ok(Response::new(out))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![raw_info, raw_preview, raw_develop])
    .run(tauri::generate_context!())
    .expect("erro ao iniciar o LYS EDIT");
}
