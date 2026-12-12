//! Sony (protocolo de controle remoto "SDIO"): conexão em 3 fases, fotos na memória da câmera
//! anunciadas por uma propriedade e disparo pelos botões virtuais.

use crate::ptp::{Reader, Result, Session};

pub const OP_CONNECT: u16 = 0x9201;
pub const OP_EXT_DEVICE_INFO: u16 = 0x9202;
pub const OP_SET_PROP: u16 = 0x9205;
pub const OP_CONTROL: u16 = 0x9207;
pub const OP_ALL_PROPS: u16 = 0x9209;

pub const PROP_OBJECT_IN_MEMORY: u16 = 0xD215;
pub const PROP_STORE_DESTINATION: u16 = 0xD222;
pub const PROP_PRIORITY: u16 = 0xD25A;
pub const PROP_HALF_PRESS: u16 = 0xD2C1;
pub const PROP_FULL_PRESS: u16 = 0xD2C2;

/// Endereço fixo da foto que acabou de ser feita, na memória da câmera.
pub const CAPTURED: u32 = 0xFFFF_C001;
pub const PROTOCOL_3: u32 = 0x12C;

pub fn start(s: &mut Session, pc_only: bool) -> Result<()> {
    s.call_in(OP_CONNECT, &[1, 0, 0])?;
    s.call_in(OP_CONNECT, &[2, 0, 0])?;
    for _ in 0..20 {
        if s.call_in(OP_EXT_DEVICE_INFO, &[PROTOCOL_3, 1])?.len() >= 2 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    s.call_in(OP_CONNECT, &[3, 0, 0])?;
    // Prioridade ao computador para as configurações; destino: só computador ou computador e cartão.
    let _ = s.call_out(OP_SET_PROP, &[PROP_PRIORITY as u32], &[1]);
    let dest: u16 = if pc_only { 0x0001 } else { 0x0011 };
    let _ = s.call_out(OP_SET_PROP, &[PROP_STORE_DESTINATION as u32], &dest.to_le_bytes());
    Ok(())
}

/// Valor atual de uma propriedade no bloco devolvido por GetAllExtDevicePropInfo.
pub fn find_prop(b: &[u8], wanted: u16) -> Option<u32> {
    let mut r = Reader::new(b);
    r.bytes(8).ok()?; // quantidade e reservado
    while r.left() >= 6 {
        let code = r.u16().ok()?;
        let ty = r.u16().ok()?;
        r.u8().ok()?;
        r.u8().ok()?;
        r.skip_value(ty).ok()?; // padrão
        let current = r.uint_value(ty).ok()?;
        if code == wanted {
            return Some(current);
        }
        let form = r.u8().ok()?;
        match form {
            1 => {
                for _ in 0..3 {
                    r.skip_value(ty).ok()?;
                }
            }
            2 => {
                let n = r.u16().ok()?;
                for _ in 0..n {
                    r.skip_value(ty).ok()?;
                }
            }
            _ => {}
        }
        // Câmeras recentes trazem uma segunda lista de valores; o próximo código seria >= 0x5000.
        if form == 2 && r.left() >= 2 {
            let peek = u16::from_le_bytes([r.b[r.at], r.b[r.at + 1]]);
            if peek < 0x200 {
                let n = r.u16().ok()?;
                for _ in 0..n {
                    r.skip_value(ty).ok()?;
                }
            }
        }
    }
    None
}

/// Há foto nova esperando? (a propriedade passa de 0x8000 quando há)
pub fn pending(s: &mut Session) -> Result<bool> {
    let b = s.call_in(OP_ALL_PROPS, &[])?;
    Ok(find_prop(&b, PROP_OBJECT_IN_MEMORY).is_some_and(|v| v > 0x8000))
}

pub fn download(s: &mut Session) -> Result<(String, Vec<u8>)> {
    let info = s.object_info(CAPTURED)?;
    let data = s.object(CAPTURED)?;
    let name = if info.filename.trim().is_empty() {
        if info.format == 0x3801 { "DSC.JPG".into() } else { "DSC.ARW".into() }
    } else {
        info.filename
    };
    Ok((name, data))
}

fn button(s: &mut Session, prop: u16, down: bool) -> Result<()> {
    s.call_out(OP_CONTROL, &[prop as u32], &(if down { 2u16 } else { 1u16 }).to_le_bytes()).map(|_| ())
}

pub fn shoot(s: &mut Session) -> Result<()> {
    button(s, PROP_HALF_PRESS, true)?;
    button(s, PROP_FULL_PRESS, true)?;
    std::thread::sleep(std::time::Duration::from_millis(200));
    let a = button(s, PROP_FULL_PRESS, false);
    let b = button(s, PROP_HALF_PRESS, false);
    a.and(b)
}
