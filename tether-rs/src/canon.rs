//! Canon EOS: modo remoto, fila de eventos (consultada pelo computador) e disparo.

use crate::ptp::{Error, FORMAT_ASSOCIATION, RC_DEVICE_BUSY, Reader, Result, Session};

pub const OP_SET_PROP_EX: u16 = 0x9110;
pub const OP_REMOTE_RELEASE: u16 = 0x910F;
pub const OP_SET_REMOTE_MODE: u16 = 0x9114;
pub const OP_SET_EVENT_MODE: u16 = 0x9115;
pub const OP_GET_EVENT: u16 = 0x9116;
pub const OP_TRANSFER_COMPLETE: u16 = 0x9117;
pub const OP_PC_HDD_CAPACITY: u16 = 0x911A;
pub const OP_KEEP_DEVICE_ON: u16 = 0x911D;
pub const OP_RELEASE_ON: u16 = 0x9128;
pub const OP_RELEASE_OFF: u16 = 0x9129;

pub const EV_OBJECT_ADDED: u32 = 0xC181;
pub const EV_REQUEST_TRANSFER: u32 = 0xC186;
pub const EV_OBJECT_ADDED_64: u32 = 0xC1A7;
pub const EV_REQUEST_TRANSFER_64: u32 = 0xC1A9;
pub const EV_OBJECT_ADDED_64_LFN: u32 = 0xC1B6;
pub const EV_REQUEST_TRANSFER_64_LFN: u32 = 0xC1B8;

pub const PROP_CAPTURE_DESTINATION: u32 = 0xD11C;
pub const DEST_PC: u32 = 4;
pub const DEST_CARD: u32 = 1;

/// Foto nova anunciada pela câmera.
#[derive(Debug, Clone, PartialEq)]
pub struct NewObject {
    pub handle: u32,
    pub name: String,
    /// Foto que só existe na memória da câmera e precisa ser confirmada depois de baixada.
    pub transfer: bool,
}

pub fn start(s: &mut Session, pc_only: bool) -> Result<()> {
    s.call(OP_SET_REMOTE_MODE, &[1])?;
    s.call(OP_SET_EVENT_MODE, &[1])?;
    // A primeira consulta traz o estado inteiro da câmera; as fotos já no cartão não entram.
    poll(s)?;
    if pc_only {
        s.call_out(OP_SET_PROP_EX, &[], &prop_u32(PROP_CAPTURE_DESTINATION, DEST_PC))?;
        // Informa espaço livre no computador; sem isso algumas câmeras recusam disparar.
        match s.call(OP_PC_HDD_CAPACITY, &[0x0fff_ffff, 0x1000, 1]) {
            Err(Error::Ptp(RC_DEVICE_BUSY)) | Ok(_) => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

pub fn stop(s: &mut Session) {
    let _ = s.call(OP_SET_EVENT_MODE, &[0]);
    let _ = s.call(OP_SET_REMOTE_MODE, &[0]);
}

pub fn prop_u32(prop: u32, value: u32) -> Vec<u8> {
    [12u32, prop, value].iter().flat_map(|v| v.to_le_bytes()).collect()
}

pub fn poll(s: &mut Session) -> Result<Vec<NewObject>> {
    Ok(parse_events(&s.call_in(OP_GET_EVENT, &[])?))
}

/// Registros do GetEvent: tamanho (u32), tipo (u32), conteúdo; termina num registro de tipo 0.
pub fn parse_events(b: &[u8]) -> Vec<NewObject> {
    let mut out = Vec::new();
    let mut at = 0;
    while at + 8 <= b.len() {
        let size = u32::from_le_bytes(b[at..at + 4].try_into().unwrap()) as usize;
        let ty = u32::from_le_bytes(b[at + 4..at + 8].try_into().unwrap());
        if size < 8 || at + size > b.len() || ty == 0 {
            break;
        }
        let rec = &b[at..at + size];
        let u32_at = |o: usize| rec.get(o..o + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap()));
        let u16_at = |o: usize| rec.get(o..o + 2).map(|x| u16::from_le_bytes(x.try_into().unwrap()));
        let cstr = |o: usize| rec.get(o..).map(|x| String::from_utf8_lossy(x.split(|&c| c == 0).next().unwrap_or(&[])).into_owned());
        let found = match ty {
            EV_OBJECT_ADDED => u32_at(0x08).zip(u16_at(0x10)).map(|(h, f)| (h, f, cstr(0x28), false)),
            EV_OBJECT_ADDED_64 => u32_at(0x08).zip(u16_at(0x10)).map(|(h, f)| (h, f, cstr(0x2c), false)),
            EV_OBJECT_ADDED_64_LFN => u32_at(0x08).zip(u16_at(0x10)).map(|(h, f)| {
                let mut r = Reader::new(rec);
                r.at = 0x30;
                (h, f, r.string().ok(), false)
            }),
            EV_REQUEST_TRANSFER | EV_REQUEST_TRANSFER_64 => u32_at(0x08).zip(u16_at(0x0c)).map(|(h, f)| (h, f, cstr(0x1c), true)),
            // Sem nome no evento: o nome sai das informações do arquivo ou do conteúdo.
            EV_REQUEST_TRANSFER_64_LFN => u32_at(0x08).zip(u16_at(0x0c)).map(|(h, f)| (h, f, None, true)),
            _ => None,
        };
        if let Some((handle, format, name, transfer)) = found {
            if format != FORMAT_ASSOCIATION && !out.iter().any(|o: &NewObject| o.handle == handle) {
                let name = name.unwrap_or_default();
                out.push(NewObject { handle, name, transfer });
            }
        }
        at += size;
    }
    out
}

/// Baixa a foto e devolve o nome final, sempre legível e com a extensão do conteúdo
/// (CR3, CR2, JPG, HIF). Se o nome do evento vier ilegível, pergunta à câmera.
pub fn download(s: &mut Session, o: &NewObject) -> Result<(String, Vec<u8>)> {
    let asked = if crate::naming::readable(&o.name) {
        String::new()
    } else {
        s.object_info(o.handle).map(|i| i.filename).unwrap_or_default()
    };
    let data = s.object(o.handle)?;
    if o.transfer {
        let _ = s.call(OP_TRANSFER_COMPLETE, &[o.handle]);
    }
    let name = crate::naming::final_name(&[&o.name, &asked], o.handle, &data, false);
    Ok((name, data))
}

/// Dispara como o botão do obturador: meio curso e curso completo, depois solta.
pub fn shoot(s: &mut Session) -> Result<()> {
    if s.info.supports(OP_RELEASE_ON) {
        s.call(OP_RELEASE_ON, &[3, 0])?;
        let r = s.call(OP_RELEASE_OFF, &[3]);
        r.map(|_| ())
    } else {
        s.call(OP_REMOTE_RELEASE, &[]).map(|_| ())
    }
}

/// Mantém a câmera acordada enquanto o computador está conectado.
pub fn keep_awake(s: &mut Session) {
    if s.info.supports(OP_KEEP_DEVICE_ON) {
        let _ = s.call(OP_KEEP_DEVICE_ON, &[]);
    }
}
