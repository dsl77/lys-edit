//! Nome final da foto recebida: corrige nomes ilegíveis e garante a extensão certa
//! olhando o conteúdo do arquivo (algumas câmeras mandam o nome em outro lugar do evento).

/// Extensão pelo conteúdo do arquivo. `sony` muda o palpite para TIFF genérico.
pub fn sniff_ext(d: &[u8], sony: bool) -> Option<&'static str> {
    if d.len() >= 12 && &d[4..8] == b"ftyp" {
        return Some(match &d[8..12] {
            b"crx " => "CR3",
            b"heic" | b"heix" | b"mif1" | b"msf1" | b"hevc" => "HIF",
            b"qt  " => "MOV",
            _ => "MP4",
        });
    }
    if d.len() >= 3 && d[..3] == [0xFF, 0xD8, 0xFF] {
        return Some("JPG");
    }
    if d.len() >= 10 && &d[..4] == b"II*\0" {
        return Some(if &d[8..10] == b"CR" { "CR2" } else if sony { "ARW" } else { "TIF" });
    }
    if d.len() >= 4 && &d[..4] == b"MM\0*" {
        return Some(if sony { "ARW" } else { "TIF" });
    }
    None
}

/// Nome legível: só letras, números e sinais comuns, com algo antes do ponto.
pub fn readable(name: &str) -> bool {
    let n = name.trim();
    !n.is_empty()
        && n.len() <= 120
        && n.chars().all(|c| c.is_alphanumeric() || " ._-()+".contains(c))
        && n.chars().any(|c| c.is_ascii_alphanumeric())
}

fn same_ext(a: &str, b: &str) -> bool {
    let norm = |e: &str| match e.to_ascii_uppercase().as_str() {
        "JPEG" => "JPG".to_string(),
        "TIFF" => "TIF".to_string(),
        "HEIC" | "HEIF" => "HIF".to_string(),
        x => x.to_string(),
    };
    norm(a) == norm(b)
}

/// Escolhe o primeiro nome legível entre os candidatos e acerta a extensão pelo conteúdo.
pub fn final_name(candidates: &[&str], handle: u32, data: &[u8], sony: bool) -> String {
    let base = candidates
        .iter()
        .map(|c| c.trim())
        .find(|c| readable(c))
        .map(str::to_string)
        .unwrap_or_else(|| format!("IMG_{:04}", handle % 10000));
    let (stem, ext) = match base.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && (1..=4).contains(&e.len()) && e.chars().all(|c| c.is_ascii_alphanumeric()) => {
            (s.to_string(), Some(e.to_string()))
        }
        _ => (base.clone(), None),
    };
    match (sniff_ext(data, sony), ext) {
        (Some(found), Some(e)) if same_ext(found, &e) => format!("{stem}.{e}"),
        (Some(found), _) => format!("{stem}.{found}"),
        (None, Some(e)) => format!("{stem}.{e}"),
        (None, None) => format!("{stem}.JPG"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cr3() -> Vec<u8> {
        let mut v = vec![0, 0, 0, 0x18];
        v.extend(b"ftypcrx ");
        v.extend([0; 20]);
        v
    }

    #[test]
    fn nome_ilegivel_vira_nome_com_extensao_pelo_conteudo() {
        assert_eq!(final_name(&["p\u{FFFD} 0"], 203, &cr3(), false), "IMG_0203.CR3");
        assert_eq!(final_name(&["", "\u{1}\u{2}"], 7, &[0xFF, 0xD8, 0xFF, 0xE1], false), "IMG_0007.JPG");
    }

    #[test]
    fn usa_o_segundo_candidato_e_corrige_extensao() {
        assert_eq!(final_name(&["\u{7f}x", "_MG_1234.CR3"], 1, &cr3(), false), "_MG_1234.CR3");
        assert_eq!(final_name(&["IMG_0001"], 1, &cr3(), false), "IMG_0001.CR3");
        assert_eq!(final_name(&["IMG_0001.JPG"], 1, &cr3(), false), "IMG_0001.CR3");
        assert_eq!(final_name(&["IMG_0001.jpeg"], 1, &[0xFF, 0xD8, 0xFF], false), "IMG_0001.jpeg");
    }

    #[test]
    fn raw_sony_e_canon_antiga() {
        let mut cr2 = b"II*\0\x10\0\0\0CR\x02\0".to_vec();
        cr2.extend([0; 8]);
        assert_eq!(sniff_ext(&cr2, false), Some("CR2"));
        assert_eq!(sniff_ext(b"II*\0\x08\0\0\0\0\0\0\0", true), Some("ARW"));
        assert_eq!(final_name(&["DSC01234.ARW"], 1, b"II*\0\x08\0\0\0\0\0", true), "DSC01234.ARW");
    }
}
