//! App desktop do LYS EDIT: a mesma interface do navegador, com o núcleo Rust rodando nativo
//! (mais rápido que o WebAssembly e sem limite de memória do navegador).

use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;

use notify_debouncer_mini::{new_debouncer, notify::RecursiveMode, DebouncedEventBatch, DebouncedEventKind, Debouncer};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, State};

/// Formatos que o catálogo aceita ao varrer pastas (RAW e imagens comuns).
const EXTENSIONS: &[&str] = &[
  "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "raf", "dng", "orf", "rw2", "pef", "iiq", "3fr", "fff", "erf", "kdc", "mef",
  "mos", "mrw", "nksc", "raw", "rwl", "srw", "x3f", "jpg", "jpeg", "png", "webp", "avif", "gif", "bmp",
];

fn accepted(p: &Path) -> bool {
  p.extension().and_then(|e| e.to_str()).map(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

#[derive(Serialize)]
struct FileEntry {
  path: String,
  name: String,
  size: u64,
  modified: u64,
}

fn entry(p: &Path) -> Option<FileEntry> {
  let meta = std::fs::metadata(p).ok()?;
  let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
  Some(FileEntry { path: p.to_string_lossy().into_owned(), name: p.file_name()?.to_string_lossy().into_owned(), size: meta.len(), modified })
}

fn walk(dir: &Path, out: &mut Vec<FileEntry>, depth: usize) {
  if depth > 16 {
    return;
  }
  let Ok(rd) = std::fs::read_dir(dir) else { return };
  let mut items: Vec<PathBuf> = rd.filter_map(|e| e.ok().map(|e| e.path())).collect();
  items.sort();
  for p in items {
    // Ignora pastas e arquivos ocultos (.DS_Store, .thumbnails, etc.).
    if p.file_name().and_then(|n| n.to_str()).map(|n| n.starts_with('.')).unwrap_or(true) {
      continue;
    }
    if p.is_dir() {
      walk(&p, out, depth + 1);
    } else if accepted(&p) {
      out.extend(entry(&p));
    }
  }
}

/// Expande arquivos e pastas (com subpastas) na lista de fotos aceitas, sem ler o conteúdo.
#[tauri::command]
async fn scan_paths(paths: Vec<String>) -> Vec<FileEntry> {
  let mut out = Vec::new();
  for p in paths {
    let p = PathBuf::from(p);
    if p.is_dir() {
      walk(&p, &mut out, 0);
    } else if accepted(&p) {
      out.extend(entry(&p));
    }
  }
  out
}

/// Lê uma foto do disco. Só aceita formatos de imagem: o catálogo nunca lê outros arquivos.
#[tauri::command]
async fn read_photo(path: String) -> Result<Response, String> {
  let p = PathBuf::from(&path);
  if !accepted(&p) {
    return Err("formato não aceito".into());
  }
  std::fs::read(&p).map(Response::new).map_err(|e| format!("não foi possível ler {path}: {e}"))
}

/// Quais caminhos ainda existem (fotos movidas, HD externo desconectado...).
#[tauri::command]
async fn paths_exist(paths: Vec<String>) -> Vec<bool> {
  paths.iter().map(|p| Path::new(p).is_file()).collect()
}

#[derive(Serialize)]
struct Copied {
  path: String,
  sha256: String,
}

fn sha256_file(p: &Path) -> Result<String, String> {
  use sha2::{Digest, Sha256};
  use std::io::Read;
  let mut f = std::fs::File::open(p).map_err(|e| e.to_string())?;
  let mut h = Sha256::new();
  let mut buf = vec![0u8; 1 << 20];
  loop {
    let n = f.read(&mut buf).map_err(|e| e.to_string())?;
    if n == 0 {
      break;
    }
    h.update(&buf[..n]);
  }
  Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Copia uma foto (do cartão, por exemplo) para `dir/subdir`, confere o SHA-256 da cópia
/// contra o esperado e nunca sobrescreve: se já existir um arquivo igual, reaproveita.
#[tauri::command]
async fn copy_verified(src: String, dir: String, subdir: String, sha256: String) -> Result<Copied, String> {
  let srcp = PathBuf::from(&src);
  if !accepted(&srcp) {
    return Err("formato não aceito".into());
  }
  let name = srcp.file_name().ok_or("nome inválido")?.to_owned();
  let mut folder = PathBuf::from(&dir);
  for part in subdir.split(['/', '\\']).filter(|p| !p.is_empty() && *p != "." && *p != "..") {
    folder.push(part);
  }
  std::fs::create_dir_all(&folder).map_err(|e| format!("não foi possível criar {}: {e}", folder.display()))?;
  let mut target = folder.join(&name);
  let stem = target.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let ext = target.extension().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let mut n = 2;
  while target.exists() {
    if sha256_file(&target)? == sha256 {
      return Ok(Copied { path: target.to_string_lossy().into_owned(), sha256 });
    }
    target.set_file_name(format!("{stem}-{n}.{ext}"));
    n += 1;
  }
  std::fs::copy(&srcp, &target).map_err(|e| format!("falha ao copiar para {}: {e}", folder.display()))?;
  let got = sha256_file(&target)?;
  if got != sha256 {
    let _ = std::fs::remove_file(&target);
    return Err(format!("a cópia em {} não confere com o original", folder.display()));
  }
  Ok(Copied { path: target.to_string_lossy().into_owned(), sha256: got })
}

/// Observador de pastas: usa os avisos do próprio sistema operacional (sem varrer o disco
/// de tempos em tempos), então não gasta CPU nem disco enquanto nada muda.
#[derive(Default)]
struct Watcher(Mutex<Option<Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>>>);

#[tauri::command]
fn watch_folders(app: AppHandle, state: State<'_, Watcher>, paths: Vec<String>) -> Result<usize, String> {
  let mut slot = state.0.lock().map_err(|e| e.to_string())?;
  *slot = None; // derruba o observador anterior
  let dirs: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).filter(|p| p.is_dir()).collect();
  if dirs.is_empty() {
    return Ok(0);
  }
  // Espera 2 s sem mudanças no arquivo: a câmera/software pode ainda estar gravando.
  let mut deb = new_debouncer(Duration::from_secs(2), move |res: notify_debouncer_mini::DebounceEventResult| {
    let events = match res {
      Ok(DebouncedEventBatch::Events(ev)) => ev,
      // O sistema perdeu avisos (muitas mudanças de uma vez): pede uma única revisão das pastas.
      Ok(DebouncedEventBatch::Rescan) => {
        let _ = app.emit("lys://rever-pastas", ());
        return;
      }
      _ => return,
    };
    let mut found: Vec<String> = events
      .into_iter()
      .filter(|e| e.kind == DebouncedEventKind::Any && e.path.is_file() && accepted(&e.path))
      .filter(|e| !e.path.file_name().and_then(|n| n.to_str()).map(|n| n.starts_with('.')).unwrap_or(true))
      .map(|e| e.path.to_string_lossy().into_owned())
      .collect();
    found.sort();
    found.dedup();
    if !found.is_empty() {
      let _ = app.emit("lys://novas-fotos", found);
    }
  })
  .map_err(|e| e.to_string())?;
  let mut n = 0;
  for d in &dirs {
    if deb.watcher().watch(d, RecursiveMode::Recursive).is_ok() {
      n += 1;
    }
  }
  *slot = Some(deb);
  Ok(n)
}

// ---- Tethering: câmera Canon/Sony ligada por USB ----

#[derive(Default)]
struct Camera(Mutex<Option<norva_tether::Tether>>);

#[derive(Serialize)]
struct CameraItem {
  id: String,
  name: String,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum CameraEvent {
  Conectada { model: String, brand: String },
  Foto { path: String, name: String },
  Aviso { message: String },
  Fim { error: Option<String> },
}

/// Câmeras PTP ligadas agora (só consulta quando o usuário abre ou atualiza a lista).
#[tauri::command]
async fn camera_list() -> Vec<CameraItem> {
  tauri::async_runtime::spawn_blocking(norva_tether::list)
    .await
    .unwrap_or_default()
    .into_iter()
    .map(|c| CameraItem { id: c.id, name: c.name })
    .collect()
}

/// Nome livre na pasta: nunca sobrescreve uma foto que já está lá.
fn free_name(dir: &Path, name: &str) -> PathBuf {
  let clean: String = name.chars().map(|c| if c.is_alphanumeric() || "._- ".contains(c) { c } else { '_' }).collect();
  let clean = clean.trim_start_matches(['.', ' ']).to_string();
  let clean = if clean.trim().is_empty() { "FOTO.JPG".to_string() } else { clean };
  let mut target = dir.join(&clean);
  let stem = target.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let ext = target.extension().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let mut n = 2;
  while target.exists() {
    target.set_file_name(format!("{stem}-{n}.{ext}"));
    n += 1;
  }
  target
}

/// Conecta na câmera; cada foto feita é gravada em `dir` e avisada ao app.
#[tauri::command]
async fn camera_start(app: AppHandle, state: State<'_, Camera>, id: String, dir: String, pc_only: bool) -> Result<(), String> {
  let folder = PathBuf::from(&dir);
  std::fs::create_dir_all(&folder).map_err(|e| format!("não foi possível usar a pasta {}: {e}", folder.display()))?;
  if let Some(old) = state.0.lock().map_err(|e| e.to_string())?.take() {
    old.stop();
  }
  let id2 = id.clone();
  let transport = tauri::async_runtime::spawn_blocking(move || norva_tether::open(&id2)).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
  let tether = norva_tether::Tether::start(transport, norva_tether::Options { pc_only }, move |ev| {
    let out = match ev {
      norva_tether::Event::Connected { model, brand } => CameraEvent::Conectada { model, brand: format!("{brand:?}") },
      norva_tether::Event::Photo { name, data } => {
        let target = free_name(&folder, &name);
        match std::fs::write(&target, &data) {
          Ok(()) => CameraEvent::Foto { path: target.to_string_lossy().into_owned(), name },
          Err(e) => CameraEvent::Aviso { message: format!("não foi possível gravar {name}: {e}") },
        }
      }
      norva_tether::Event::Warning(message) => CameraEvent::Aviso { message },
      norva_tether::Event::Ended(error) => CameraEvent::Fim { error },
    };
    let _ = app.emit("lys://camera", out);
  });
  *state.0.lock().map_err(|e| e.to_string())? = Some(tether);
  Ok(())
}

#[tauri::command]
fn camera_shoot(state: State<'_, Camera>) -> Result<(), String> {
  match state.0.lock().map_err(|e| e.to_string())?.as_ref() {
    Some(t) if t.is_running() => {
      t.shoot();
      Ok(())
    }
    _ => Err("nenhuma câmera conectada".into()),
  }
}

#[tauri::command]
async fn camera_stop(state: State<'_, Camera>) -> Result<(), String> {
  let t = state.0.lock().map_err(|e| e.to_string())?.take();
  if let Some(t) = t {
    tauri::async_runtime::spawn_blocking(move || t.stop()).await.map_err(|e| e.to_string())?;
  }
  Ok(())
}

/// Grava um arquivo exportado numa pasta escolhida pelo usuário, sem sobrescrever originais.
#[tauri::command]
async fn write_export(req: Request<'_>) -> Result<String, String> {
  let dir = req.headers().get("x-dir").and_then(|v| v.to_str().ok()).map(percent_decode).ok_or("pasta não informada")?;
  let name = req.headers().get("x-name").and_then(|v| v.to_str().ok()).map(percent_decode).ok_or("nome não informado")?;
  let name = Path::new(&name).file_name().ok_or("nome inválido")?.to_owned();
  let mut target = PathBuf::from(dir).join(&name);
  // Nunca sobrescreve: acrescenta -2, -3... se já existir.
  let stem = target.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let ext = target.extension().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let mut n = 2;
  while target.exists() {
    target.set_file_name(format!("{stem}-{n}.{ext}"));
    n += 1;
  }
  std::fs::write(&target, body(&req)?).map_err(|e| e.to_string())?;
  Ok(target.to_string_lossy().into_owned())
}

/// Manda fotos para a Lixeira do sistema (dá para recuperar de lá). Só arquivos de foto.
/// Devolve quantos foram para a lixeira.
#[tauri::command]
async fn trash_photos(paths: Vec<String>) -> Result<usize, String> {
  let list: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).filter(|p| accepted(p) && p.is_file()).collect();
  if list.is_empty() {
    return Ok(0);
  }
  let n = list.len();
  tauri::async_runtime::spawn_blocking(move || trash::delete_all(&list)).await.map_err(|e| e.to_string())?.map_err(|e| format!("não foi possível mandar para a Lixeira: {e}"))?;
  Ok(n)
}

/// Abre uma pasta no gerenciador de arquivos do sistema (Explorer, Finder ou o do Linux).
/// Só pastas que existem; nunca executa arquivos.
#[tauri::command]
async fn open_folder(path: String) -> Result<(), String> {
  let p = PathBuf::from(&path);
  if !p.is_dir() {
    return Err("pasta não encontrada".into());
  }
  #[cfg(target_os = "windows")]
  let mut cmd = std::process::Command::new("explorer");
  #[cfg(target_os = "macos")]
  let mut cmd = std::process::Command::new("open");
  #[cfg(all(unix, not(target_os = "macos")))]
  let mut cmd = std::process::Command::new("xdg-open");
  cmd.arg(&p).spawn().map(|_| ()).map_err(|e| format!("não foi possível abrir a pasta: {e}"))
}

mod lrcat;

/// Lê um catálogo do Lightroom Classic (.lrcat): fotos, estrelas, marcações, revelação e coleções.
#[tauri::command]
async fn lrcat_read(path: String) -> Result<lrcat::LrCatalog, String> {
  if !path.to_ascii_lowercase().ends_with(".lrcat") {
    return Err("escolha um arquivo .lrcat".into());
  }
  tauri::async_runtime::spawn_blocking(move || lrcat::read(&path)).await.map_err(|e| e.to_string())?
}

/// Pastas onde o Adobe Camera Raw / Lightroom instala os perfis de câmera.
fn adobe_profile_dirs() -> Vec<PathBuf> {
  #[allow(unused_mut)]
  let mut v = Vec::new();
  #[cfg(target_os = "windows")]
  {
    let pd = std::env::var("ProgramData").unwrap_or_else(|_| "C:\\ProgramData".into());
    v.push(PathBuf::from(pd).join("Adobe").join("CameraRaw").join("CameraProfiles"));
    if let Ok(a) = std::env::var("APPDATA") {
      v.push(PathBuf::from(a).join("Adobe").join("CameraRaw").join("CameraProfiles"));
    }
  }
  #[cfg(target_os = "macos")]
  {
    v.push(PathBuf::from("/Library/Application Support/Adobe/CameraRaw/CameraProfiles"));
    if let Ok(h) = std::env::var("HOME") {
      v.push(PathBuf::from(h).join("Library/Application Support/Adobe/CameraRaw/CameraProfiles"));
    }
  }
  v
}

fn norm_name(s: &str) -> String {
  s.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase()
}

/// Procura o perfil "Adobe Standard" da câmera nas pastas da Adobe (o arquivo é da Adobe e
/// não pode vir junto com o NORVA Pro). Devolve o conteúdo do .dcp; vazio quando não acha.
#[tauri::command]
async fn find_adobe_profile(make: String, model: String) -> Result<Response, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let model_n = norm_name(&model);
    let full_n = norm_name(&format!("{make} {model}"));
    if model_n.is_empty() {
      return Vec::new();
    }
    let mut best: Option<(usize, PathBuf)> = None;
    for root in adobe_profile_dirs() {
      let mut stack = vec![(root, 0usize)];
      while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
          let p = e.path();
          if p.is_dir() {
            if depth < 3 {
              stack.push((p, depth + 1));
            }
            continue;
          }
          let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
          if !name.to_ascii_lowercase().ends_with(".dcp") {
            continue;
          }
          let n = norm_name(name.trim_end_matches(".dcp").trim_end_matches(".DCP"));
          if !n.contains("adobestandard") {
            continue;
          }
          let cam = n.replace("adobestandard", "");
          // Nome exato da câmera vale mais que um nome que só contém o modelo.
          let score = if cam == full_n || cam == model_n {
            3
          } else if cam.ends_with(&model_n) {
            2
          } else {
            0
          };
          if score > 0 && best.as_ref().map_or(true, |(s, _)| score > *s) {
            best = Some((score, p));
          }
        }
      }
    }
    best.and_then(|(_, p)| std::fs::read(p).ok()).unwrap_or_default()
  })
  .await
  .map(Response::new)
  .map_err(|e| e.to_string())
}

/// Cabeçalhos HTTP só levam ASCII: nomes com acento chegam codificados (encodeURIComponent).
mod galeria;

/// Liga o servidor da galeria (só quando o fotógrafo pede) e devolve os endereços.
#[tauri::command]
fn gallery_serve(app: AppHandle, state: State<'_, galeria::GalleryServer>, port: u16) -> Result<galeria::ServeInfo, String> {
  state.start(port, move |ev| {
    let _ = app.emit("lys://galeria-selecao", ev);
  })
}

#[tauri::command]
fn gallery_stop(state: State<'_, galeria::GalleryServer>) {
  state.stop();
}

#[tauri::command]
fn gallery_publish(state: State<'_, galeria::GalleryServer>, token: String, dir: String) -> Result<(), String> {
  state.publish(&token, &dir)
}

#[tauri::command]
fn gallery_unpublish(state: State<'_, galeria::GalleryServer>, token: String) {
  state.unpublish(&token);
}

pub(crate) fn percent_decode(s: &str) -> String {
  let b = s.as_bytes();
  let mut out = Vec::with_capacity(b.len());
  let mut i = 0;
  while i < b.len() {
    if b[i] == b'%' && i + 2 < b.len() {
      if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
        out.push(v);
        i += 3;
        continue;
      }
    }
    out.push(b[i]);
    i += 1;
  }
  String::from_utf8_lossy(&out).into_owned()
}

/// Caminho mandado no cabeçalho `x-path` (percent-encoding, para acentos passarem).
fn header_path(req: &Request<'_>) -> Result<Option<PathBuf>, String> {
  let Some(v) = req.headers().get("x-path").and_then(|v| v.to_str().ok()) else { return Ok(None) };
  let p = PathBuf::from(percent_decode(v));
  if !accepted(&p) {
    return Err("formato não aceito".into());
  }
  Ok(Some(p))
}

fn read_file(p: &Path) -> Result<Vec<u8>, String> {
  std::fs::read(p).map_err(|e| format!("não foi possível ler {}: {e}", p.display()))
}

/// Bytes da foto: lidos direto do disco quando vem `x-path` (evita mandar o RAW pela ponte
/// duas vezes, ida e volta), ou o corpo binário enviado.
fn body<'a>(req: &'a Request<'_>) -> Result<Cow<'a, [u8]>, String> {
  if let Some(p) = header_path(req)? {
    return read_file(&p).map(Cow::Owned);
  }
  raw_body(req).map(Cow::Borrowed)
}

fn raw_body<'a>(req: &'a Request<'_>) -> Result<&'a [u8], String> {
  match req.body() {
    InvokeBody::Raw(b) => Ok(b),
    _ => Err("corpo binário esperado".into()),
  }
}

fn max_side(req: &Request<'_>) -> usize {
  req.headers().get("x-max-side").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0)
}

/// Importação rápida: lê o arquivo uma vez só e devolve o SHA-256, os metadados do RAW e a
/// prévia embutida reduzida. Resposta: 4 bytes com o tamanho do JSON, o JSON e o JPEG.
#[tauri::command]
async fn import_probe(path: String, max: u32) -> Result<Response, String> {
  tauri::async_runtime::spawn_blocking(move || probe(Path::new(&path), max)).await.map_err(|e| e.to_string())?.map(Response::new)
}

fn probe(p: &Path, max: u32) -> Result<Vec<u8>, String> {
  use sha2::{Digest, Sha256};
  if !accepted(p) {
    return Err("formato não aceito".into());
  }
  let bytes = read_file(p)?;
  let sha256: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
  let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
  let common = ["jpg", "jpeg", "png", "webp", "avif", "gif", "bmp"].contains(&ext.as_str());
  let (info, preview) = if common {
    (None, Vec::new())
  } else {
    let info = lys_core::info(&bytes)?;
    (Some(info), lys_core::preview_jpeg(&bytes, max)?)
  };
  let json = serde_json::to_vec(&serde_json::json!({ "sha256": sha256, "info": info })).map_err(|e| e.to_string())?;
  let mut out = Vec::with_capacity(4 + json.len() + preview.len());
  out.extend_from_slice(&(json.len() as u32).to_le_bytes());
  out.extend_from_slice(&json);
  out.extend_from_slice(&preview);
  Ok(out)
}

#[tauri::command]
async fn raw_info(req: Request<'_>) -> Result<String, String> {
  let info = lys_core::info(&body(&req)?)?;
  serde_json::to_string(&info).map_err(|e| e.to_string())
}

#[tauri::command]
async fn raw_preview(req: Request<'_>) -> Result<Response, String> {
  Ok(Response::new(lys_core::preview_jpeg(&body(&req)?, max_side(&req) as u32)?))
}

/// Resposta: 4 bytes de largura + 4 de altura (little endian) + pixels RGBA half float.
#[tauri::command]
async fn raw_develop(req: Request<'_>) -> Result<Response, String> {
  // Com perfil DCP, o corpo traz primeiro o perfil (x-dcp-len bytes) e depois o RAW;
  // com `x-path`, o corpo é só o perfil e o RAW vem do disco.
  let dcp_len: usize = req.headers().get("x-dcp-len").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0);
  let sent = raw_body(&req).unwrap_or(&[]);
  let (dcp, raw): (&[u8], Cow<[u8]>) = match header_path(&req)? {
    Some(p) => (&sent[..dcp_len.min(sent.len())], Cow::Owned(read_file(&p)?)),
    None if dcp_len > 0 && dcp_len < sent.len() => (&sent[..dcp_len], Cow::Borrowed(&sent[dcp_len..])),
    None => (&[], Cow::Borrowed(sent)),
  };
  let d = if dcp.is_empty() {
    lys_core::develop(&raw, max_side(&req))?
  } else {
    let p = lys_core::dcp::Dcp::parse(dcp)?;
    lys_core::develop_with(&raw, max_side(&req), Some(&p))?
  };
  let mut out = Vec::with_capacity(8 + d.rgba_f16.len() * 2);
  out.extend_from_slice(&(d.width as u32).to_le_bytes());
  out.extend_from_slice(&(d.height as u32).to_le_bytes());
  for v in d.rgba_f16 {
    out.extend_from_slice(&v.to_le_bytes());
  }
  Ok(Response::new(out))
}

#[tauri::command]
async fn dcp_info(req: Request<'_>) -> Result<String, String> {
  let p = lys_core::dcp::Dcp::parse(raw_body(&req)?)?;
  serde_json::to_string(&p.info()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .manage(Watcher::default())
    .manage(Camera::default())
    .manage(galeria::GalleryServer::default())
    .invoke_handler(tauri::generate_handler![lrcat_read, find_adobe_profile, trash_photos, open_folder, import_probe, raw_info, raw_preview, raw_develop, dcp_info, scan_paths, read_photo, paths_exist, write_export, copy_verified, watch_folders, camera_list, camera_start, camera_shoot, camera_stop, gallery_serve, gallery_stop, gallery_publish, gallery_unpublish])
    .run(tauri::generate_context!())
    .expect("erro ao iniciar o LYS EDIT");
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn copia_com_verificacao_sem_sobrescrever() {
    let base = std::env::temp_dir().join(format!("lys-copy-{}", std::process::id()));
    std::fs::create_dir_all(&base).unwrap();
    let src = base.join("IMG_1.jpg");
    std::fs::write(&src, b"foto").unwrap();
    let sha = sha256_file(&src).unwrap();
    let rt = tauri::async_runtime::block_on(async {
      let a = copy_verified(src.to_string_lossy().into(), base.join("dest").to_string_lossy().into(), "2026-12-11/../ensaio".into(), sha.clone()).await.unwrap();
      // mesma foto de novo: reaproveita, não duplica
      let b = copy_verified(src.to_string_lossy().into(), base.join("dest").to_string_lossy().into(), "2026-12-11/../ensaio".into(), sha.clone()).await.unwrap();
      // hash errado: recusa e não deixa lixo
      let c = copy_verified(src.to_string_lossy().into(), base.join("dest2").to_string_lossy().into(), "".into(), "00".into()).await;
      (a, b, c)
    });
    assert!(rt.0.path.ends_with("IMG_1.jpg") && rt.0.path.contains("2026-12-11") && rt.0.path.contains("ensaio"));
    assert_eq!(rt.0.path, rt.1.path);
    assert!(rt.2.is_err());
    assert!(!base.join("dest2").join("IMG_1.jpg").exists());
    std::fs::remove_dir_all(base).unwrap();
  }

  #[test]
  fn decodifica_nomes_com_acento() {
    assert_eq!(percent_decode("Ensaio%20S%C3%A3o%20Jo%C3%A3o.jpg"), "Ensaio São João.jpg");
    assert_eq!(percent_decode("sem-codigo.jpg"), "sem-codigo.jpg");
    assert_eq!(percent_decode("quebrado%2"), "quebrado%2");
  }

  #[test]
  fn nome_livre_nao_sobrescreve() {
    let dir = std::env::temp_dir().join(format!("norva-teste-nome-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("IMG_1.CR3"), b"a").unwrap();
    assert_eq!(free_name(&dir, "IMG_1.CR3").file_name().unwrap(), "IMG_1-2.CR3");
    assert_eq!(free_name(&dir, "../x/IMG?.JPG").file_name().unwrap(), "_x_IMG_.JPG");
    assert_eq!(free_name(&dir, "..").file_name().unwrap(), "FOTO.JPG");
    std::fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn varre_pastas_so_com_fotos() {
    let dir = std::env::temp_dir().join(format!("lys-scan-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("sub")).unwrap();
    std::fs::create_dir_all(dir.join(".oculta")).unwrap();
    for f in ["a.JPG", "sub/b.cr2", "notas.txt", ".oculta/c.jpg"] {
      std::fs::write(dir.join(f), b"x").unwrap();
    }
    let mut out = Vec::new();
    walk(&dir, &mut out, 0);
    let names: Vec<_> = out.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, ["a.JPG", "b.cr2"]);
    assert!(!accepted(Path::new("/etc/passwd")));
    std::fs::remove_dir_all(dir).unwrap();
  }
}
