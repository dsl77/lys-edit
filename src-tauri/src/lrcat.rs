//! Leitura do catálogo do Lightroom Classic (.lrcat, um banco SQLite).
//! Abre só para leitura e como "imutável": não cria arquivo de trava nem diário ao lado do
//! catálogo, e nunca altera nada nele.

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize)]
pub struct LrImage {
  pub path: String,
  pub rating: i64,
  /// 1 escolhida, -1 rejeitada, 0 sem marca.
  pub pick: i64,
  /// Ajustes de revelação (tabela Lua do Lightroom), se houver.
  pub develop: Option<String>,
  pub collections: Vec<String>,
}

#[derive(Serialize)]
pub struct LrCatalog {
  pub images: Vec<LrImage>,
  pub collections: Vec<String>,
}

fn uri_for(path: &str) -> String {
  // file:/caminho?immutable=1 (no Windows o caminho começa pela letra do disco).
  let mut p = path.replace('\\', "/");
  if !p.starts_with('/') {
    p = format!("/{p}");
  }
  let enc: String = p
    .chars()
    .map(|c| match c {
      '?' => "%3f".to_string(),
      '#' => "%23".to_string(),
      '%' => "%25".to_string(),
      _ => c.to_string(),
    })
    .collect();
  format!("file:{enc}?immutable=1")
}

pub fn read(path: &str) -> Result<LrCatalog, String> {
  let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX;
  let db = Connection::open_with_flags(uri_for(path), flags).map_err(|e| format!("não foi possível abrir o catálogo: {e}"))?;
  let has = |t: &str| -> bool {
    db.query_row("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1", [t], |_| Ok(())).is_ok()
  };
  if !has("Adobe_images") || !has("AgLibraryFile") {
    return Err("este arquivo não parece um catálogo do Lightroom Classic".into());
  }

  // Coleções comuns (não as inteligentes): viram projetos.
  let mut col_names: HashMap<i64, String> = HashMap::new();
  let mut by_image: HashMap<i64, Vec<String>> = HashMap::new();
  if has("AgLibraryCollection") && has("AgLibraryCollectionImage") {
    let mut st = db
      .prepare("SELECT id_local, name FROM AgLibraryCollection WHERE creationId = 'com.adobe.ag.library.collection' AND name IS NOT NULL")
      .map_err(|e| e.to_string())?;
    let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))).map_err(|e| e.to_string())?;
    for r in rows.flatten() {
      col_names.insert(r.0, r.1);
    }
    let mut st = db.prepare("SELECT collection, image FROM AgLibraryCollectionImage").map_err(|e| e.to_string())?;
    let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))).map_err(|e| e.to_string())?;
    for (c, img) in rows.flatten() {
      if let Some(n) = col_names.get(&c) {
        by_image.entry(img).or_default().push(n.clone());
      }
    }
  }

  let dev = if has("Adobe_imageDevelopSettings") {
    "(SELECT d.text FROM Adobe_imageDevelopSettings d WHERE d.image = i.id_local LIMIT 1)"
  } else {
    "NULL"
  };
  let sql = format!(
    "SELECT i.id_local, r.absolutePath, fo.pathFromRoot, f.idx_filename, i.rating, i.pick, {dev}
     FROM Adobe_images i
     JOIN AgLibraryFile f ON f.id_local = i.rootFile
     JOIN AgLibraryFolder fo ON fo.id_local = f.folder
     JOIN AgLibraryRootFolder r ON r.id_local = fo.rootFolder"
  );
  let mut st = db.prepare(&sql).map_err(|e| format!("estrutura do catálogo não reconhecida: {e}"))?;
  let rows = st
    .query_map([], |r| {
      let id: i64 = r.get(0)?;
      let root: String = r.get(1)?;
      let sub: String = r.get::<_, Option<String>>(2)?.unwrap_or_default();
      let name: String = r.get(3)?;
      let rating: Option<f64> = r.get(4)?;
      let pick: Option<f64> = r.get(5)?;
      let develop: Option<String> = r.get(6)?;
      Ok((id, format!("{root}{sub}{name}"), rating, pick, develop))
    })
    .map_err(|e| e.to_string())?;
  let mut images = Vec::new();
  for (id, p, rating, pick, develop) in rows.flatten() {
    // Caminhos do Lightroom usam "/" até no Windows; o sistema aceita os dois.
    let path = if cfg!(windows) { p.replace('/', "\\") } else { p };
    images.push(LrImage {
      path,
      rating: rating.unwrap_or(0.0).round().clamp(0.0, 5.0) as i64,
      pick: pick.unwrap_or(0.0).round().clamp(-1.0, 1.0) as i64,
      develop: develop.filter(|d| !d.trim().is_empty()),
      collections: by_image.remove(&id).unwrap_or_default(),
    });
  }
  let mut collections: Vec<String> = col_names.into_values().collect();
  collections.sort();
  collections.dedup();
  Ok(LrCatalog { images, collections })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn le_catalogo_minimo() {
    let dir = std::env::temp_dir().join(format!("lrcat-teste-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("Teste.lrcat");
    {
      let db = Connection::open(&path).unwrap();
      db.execute_batch(
        "CREATE TABLE AgLibraryRootFolder (id_local INTEGER PRIMARY KEY, absolutePath TEXT, name TEXT);
         CREATE TABLE AgLibraryFolder (id_local INTEGER PRIMARY KEY, rootFolder INTEGER, pathFromRoot TEXT);
         CREATE TABLE AgLibraryFile (id_local INTEGER PRIMARY KEY, folder INTEGER, idx_filename TEXT);
         CREATE TABLE Adobe_images (id_local INTEGER PRIMARY KEY, rootFile INTEGER, rating REAL, pick REAL);
         CREATE TABLE Adobe_imageDevelopSettings (id_local INTEGER PRIMARY KEY, image INTEGER, text TEXT);
         CREATE TABLE AgLibraryCollection (id_local INTEGER PRIMARY KEY, name TEXT, creationId TEXT);
         CREATE TABLE AgLibraryCollectionImage (id_local INTEGER PRIMARY KEY, collection INTEGER, image INTEGER);
         INSERT INTO AgLibraryRootFolder VALUES (1, '/fotos/', 'fotos');
         INSERT INTO AgLibraryFolder VALUES (2, 1, '2026/ana/');
         INSERT INTO AgLibraryFile VALUES (3, 2, 'IMG_0001.CR3');
         INSERT INTO AgLibraryFile VALUES (4, 2, 'IMG_0002.CR3');
         INSERT INTO Adobe_images VALUES (5, 3, 4, 1);
         INSERT INTO Adobe_images VALUES (6, 4, NULL, -1);
         INSERT INTO Adobe_imageDevelopSettings VALUES (7, 5, 's = { Exposure2012 = 0.5, }');
         INSERT INTO AgLibraryCollection VALUES (8, 'Casamento Ana', 'com.adobe.ag.library.collection');
         INSERT INTO AgLibraryCollection VALUES (9, 'Inteligente', 'com.adobe.ag.library.smart_collection');
         INSERT INTO AgLibraryCollectionImage VALUES (10, 8, 5);",
      )
      .unwrap();
    }
    let c = read(path.to_str().unwrap()).unwrap();
    assert_eq!(c.images.len(), 2);
    let a = c.images.iter().find(|i| i.path.ends_with("IMG_0001.CR3")).unwrap();
    assert_eq!(a.rating, 4);
    assert_eq!(a.pick, 1);
    assert!(a.develop.as_deref().unwrap().contains("Exposure2012"));
    assert_eq!(a.collections, vec!["Casamento Ana".to_string()]);
    let b = c.images.iter().find(|i| i.path.ends_with("IMG_0002.CR3")).unwrap();
    assert_eq!(b.pick, -1);
    assert_eq!(c.collections, vec!["Casamento Ana".to_string()]);
    // Nada foi criado ao lado do catálogo (sem diário nem trava).
    let extra: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(extra.len(), 1, "{extra:?}");
    std::fs::remove_dir_all(&dir).ok();
  }
}
