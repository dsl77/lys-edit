//! Galeria do cliente servida pelo próprio computador do fotógrafo.
//!
//! Um servidor HTTP pequeno (tiny_http, uma thread) que só liga quando o fotógrafo pede.
//! Serve as pastas de galerias já exportadas (index.html + fotos), cada uma num endereço
//! com um código aleatório: http://IP:PORTA/g/CODIGO/. O cliente pode devolver a seleção
//! direto para o programa (POST .../selecao). Nada é gravado em disco: as fotos são lidas
//! da pasta da galeria na hora em que o cliente pede.

use std::collections::HashMap;
use std::io::Read;
use std::net::UdpSocket;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use serde::Serialize;
use tiny_http::{Header, Method, Response, Server, StatusCode};

#[derive(Default)]
pub struct GalleryServer {
  inner: Mutex<Option<Running>>,
  galleries: Arc<Mutex<HashMap<String, PathBuf>>>,
}

struct Running {
  server: Arc<Server>,
  thread: Option<JoinHandle<()>>,
  port: u16,
}

#[derive(Serialize, Clone)]
pub struct ServeInfo {
  pub port: u16,
  /// Endereços para abrir no celular ou no computador do cliente (rede local primeiro).
  pub hosts: Vec<String>,
}

#[derive(Serialize, Clone)]
pub struct SelectionEvent {
  pub token: String,
  pub body: String,
}

const MAX_BODY: usize = 256 * 1024;

/// IP da máquina na rede local (sem enviar nenhum pacote: só pergunta a rota ao sistema).
pub fn local_ip() -> Option<String> {
  let s = UdpSocket::bind("0.0.0.0:0").ok()?;
  s.connect("192.0.2.1:80").ok()?;
  let ip = s.local_addr().ok()?.ip();
  if ip.is_unspecified() || ip.is_loopback() { None } else { Some(ip.to_string()) }
}

fn content_type(name: &str) -> &'static str {
  let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
  match ext.as_str() {
    "html" | "htm" => "text/html; charset=utf-8",
    "jpg" | "jpeg" => "image/jpeg",
    "png" => "image/png",
    "webp" => "image/webp",
    "avif" => "image/avif",
    "tif" | "tiff" => "image/tiff",
    _ => "application/octet-stream",
  }
}

/// Só nomes simples de arquivo, dentro da pasta da galeria (nada de "..", barras ou ocultos).
pub fn safe_file(dir: &Path, name: &str) -> Option<PathBuf> {
  if name.is_empty() || name.starts_with('.') || name.contains('/') || name.contains('\\') || name.contains('\0') || name.contains("..") {
    return None;
  }
  let p = dir.join(name);
  if p.parent()? != dir { return None; }
  Some(p)
}

fn header(k: &str, v: &str) -> Header {
  Header::from_bytes(k.as_bytes(), v.as_bytes()).expect("cabeçalho válido")
}

fn respond(req: tiny_http::Request, status: u16, ctype: &str, body: Vec<u8>) {
  let resp = Response::from_data(body)
    .with_status_code(StatusCode(status))
    .with_header(header("Content-Type", ctype))
    .with_header(header("X-Content-Type-Options", "nosniff"))
    .with_header(header("Referrer-Policy", "no-referrer"))
    .with_header(header("Cache-Control", "no-store"))
    .with_header(header("X-Robots-Tag", "noindex"));
  let _ = req.respond(resp);
}

fn handle(mut req: tiny_http::Request, galleries: &Mutex<HashMap<String, PathBuf>>, on_selection: &dyn Fn(SelectionEvent)) {
  let url = req.url().split('?').next().unwrap_or("").to_string();
  let parts: Vec<&str> = url.trim_start_matches('/').splitn(3, '/').collect();
  if parts.len() < 2 || parts[0] != "g" {
    return respond(req, 404, "text/plain; charset=utf-8", b"Galeria nao encontrada".to_vec());
  }
  let token = parts[1].to_string();
  let dir = match galleries.lock().ok().and_then(|g| g.get(&token).cloned()) {
    Some(d) => d,
    None => return respond(req, 404, "text/plain; charset=utf-8", b"Galeria fora do ar".to_vec()),
  };
  // /g/CODIGO sem barra: manda para /g/CODIGO/ (as fotos usam caminhos relativos).
  if parts.len() == 2 {
    let resp = Response::empty(StatusCode(301)).with_header(header("Location", &format!("/g/{token}/")));
    let _ = req.respond(resp);
    return;
  }
  let rest = super::percent_decode(parts[2]);
  match (req.method(), rest.as_str()) {
    (Method::Post, "selecao") => {
      let mut body = Vec::new();
      let ok = req.as_reader().take(MAX_BODY as u64 + 1).read_to_end(&mut body).is_ok() && body.len() <= MAX_BODY;
      match (ok, String::from_utf8(body)) {
        (true, Ok(text)) if text.contains("NORVA-SELECAO:") => {
          on_selection(SelectionEvent { token, body: text });
          respond(req, 200, "application/json", br#"{"ok":true}"#.to_vec())
        }
        _ => respond(req, 400, "application/json", br#"{"ok":false}"#.to_vec()),
      }
    }
    (Method::Get | Method::Head, name) => {
      let name = if name.is_empty() { "index.html" } else { name };
      match safe_file(&dir, name).and_then(|p| std::fs::read(p).ok()) {
        Some(data) => respond(req, 200, content_type(name), data),
        None => respond(req, 404, "text/plain; charset=utf-8", b"Arquivo nao encontrado".to_vec()),
      }
    }
    _ => respond(req, 405, "text/plain; charset=utf-8", Vec::new()),
  }
}

impl GalleryServer {
  pub fn publish(&self, token: &str, dir: &str) -> Result<(), String> {
    if token.len() < 8 || !token.chars().all(|c| c.is_ascii_alphanumeric()) {
      return Err("código de galeria inválido".into());
    }
    let d = PathBuf::from(dir);
    if !d.join("index.html").is_file() {
      return Err("essa pasta não tem uma galeria (falta o index.html)".into());
    }
    self.galleries.lock().map_err(|e| e.to_string())?.insert(token.into(), d);
    Ok(())
  }

  pub fn unpublish(&self, token: &str) {
    if let Ok(mut g) = self.galleries.lock() {
      g.remove(token);
    }
  }

  pub fn start(&self, port: u16, on_selection: impl Fn(SelectionEvent) + Send + Sync + 'static) -> Result<ServeInfo, String> {
    let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
    if let Some(r) = inner.as_ref() {
      if r.port == port {
        return Ok(info(port));
      }
    }
    if let Some(mut old) = inner.take() {
      old.server.unblock();
      if let Some(t) = old.thread.take() { let _ = t.join(); }
    }
    let server = Arc::new(Server::http(("0.0.0.0", port)).map_err(|e| format!("não foi possível abrir a porta {port}: {e}"))?);
    let s2 = server.clone();
    let galleries = self.galleries.clone();
    let thread = std::thread::Builder::new()
      .name("norva-galeria".into())
      .spawn(move || {
        // Uma requisição por vez: leve, e suficiente para uma galeria de cliente.
        for req in s2.incoming_requests() {
          handle(req, &galleries, &on_selection);
        }
      })
      .map_err(|e| e.to_string())?;
    *inner = Some(Running { server, thread: Some(thread), port });
    Ok(info(port))
  }

  pub fn stop(&self) {
    if let Ok(mut inner) = self.inner.lock() {
      if let Some(mut r) = inner.take() {
        r.server.unblock();
        if let Some(t) = r.thread.take() { let _ = t.join(); }
      }
    }
  }
}

fn info(port: u16) -> ServeInfo {
  let mut hosts = Vec::new();
  if let Some(ip) = local_ip() { hosts.push(ip); }
  hosts.push("localhost".into());
  ServeInfo { port, hosts }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::io::Write;
  use std::net::TcpStream;

  fn get(port: u16, path: &str, method: &str, body: &str) -> (String, Vec<u8>) {
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    write!(s, "{method} {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
    let mut out = Vec::new();
    s.read_to_end(&mut out).unwrap();
    let split = out.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    (String::from_utf8_lossy(&out[..split]).into_owned(), out[split + 4..].to_vec())
  }

  #[test]
  fn serve_galeria_e_recebe_selecao() {
    let dir = std::env::temp_dir().join(format!("norva-galeria-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.html"), b"<h1>ok</h1>").unwrap();
    std::fs::write(dir.join("Foto 1.jpg"), b"jpeg").unwrap();
    let srv = GalleryServer::default();
    srv.publish("abcdEFGH1234", dir.to_str().unwrap()).unwrap();
    let got = Arc::new(Mutex::new(Vec::new()));
    let g2 = got.clone();
    let port = 38000 + (std::process::id() % 1000) as u16;
    srv.start(port, move |e| g2.lock().unwrap().push(e.body)).unwrap();
    let (h, b) = get(port, "/g/abcdEFGH1234/", "GET", "");
    assert!(h.starts_with("HTTP/1.1 200") && b == b"<h1>ok</h1>", "{h}");
    let (h, b) = get(port, "/g/abcdEFGH1234/Foto%201.jpg", "GET", "");
    assert!(h.contains("image/jpeg") && b == b"jpeg");
    assert!(get(port, "/g/abcdEFGH1234", "GET", "").0.starts_with("HTTP/1.1 301"));
    assert!(get(port, "/g/outra/", "GET", "").0.starts_with("HTTP/1.1 404"));
    assert!(get(port, "/g/abcdEFGH1234/selecao", "POST", "lixo").0.starts_with("HTTP/1.1 400"));
    assert!(get(port, "/g/abcdEFGH1234/selecao", "POST", "NORVA-SELECAO:e30=").0.starts_with("HTTP/1.1 200"));
    assert_eq!(got.lock().unwrap().len(), 1);
    srv.unpublish("abcdEFGH1234");
    assert!(get(port, "/g/abcdEFGH1234/", "GET", "").0.starts_with("HTTP/1.1 404"));
    srv.stop();
    std::fs::remove_dir_all(dir).unwrap();
  }
}
