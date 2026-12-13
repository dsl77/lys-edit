//! Tethering do NORVA Pro: a câmera ligada por USB manda cada foto para o computador assim que
//! é feita, e o app pode disparar. Canon EOS e Sony (protocolo de controle remoto).
//!
//! Leve: uma única linha de execução por câmera, que dorme entre consultas curtas (a Canon e a
//! Sony só avisam fotos novas quando perguntadas); nada é gravado além das próprias fotos.

pub mod canon;
pub mod naming;
pub mod ptp;
pub mod sim;
pub mod sony;
#[cfg(not(target_os = "windows"))]
mod usb;
#[cfg(target_os = "windows")]
mod wpd;

use ptp::{Error, Session, Transport};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct CameraEntry {
    pub id: String,
    pub name: String,
}

/// Câmeras PTP ligadas agora.
pub fn list() -> Vec<CameraEntry> {
    #[cfg(not(target_os = "windows"))]
    let found = usb::list();
    #[cfg(target_os = "windows")]
    let found = wpd::list();
    found.into_iter().map(|(id, name)| CameraEntry { id, name }).collect()
}

pub fn open(id: &str) -> ptp::Result<Box<dyn Transport>> {
    #[cfg(not(target_os = "windows"))]
    return usb::open(id);
    #[cfg(target_os = "windows")]
    return wpd::open(id);
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Brand {
    Canon,
    Sony,
}

#[derive(Debug)]
pub enum Event {
    Connected { model: String, brand: Brand },
    Photo { name: String, data: Vec<u8> },
    /// Problema que não derruba a conexão (ex.: disparo recusado).
    Warning(String),
    /// Fim da conexão; `Some` quando foi por erro.
    Ended(Option<String>),
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Options {
    /// Grava só no computador (a câmera não guarda no cartão).
    pub pc_only: bool,
}

enum Cmd {
    Shoot,
    Stop,
}

pub struct Tether {
    tx: Sender<Cmd>,
    thread: Option<JoinHandle<()>>,
}

impl Tether {
    pub fn start(t: Box<dyn Transport>, opt: Options, on_event: impl FnMut(Event) + Send + 'static) -> Tether {
        let (tx, rx) = channel();
        let thread = std::thread::Builder::new()
            .name("norva-tether".into())
            .spawn(move || run(t, opt, rx, on_event))
            .ok();
        Tether { tx, thread }
    }
    pub fn shoot(&self) {
        let _ = self.tx.send(Cmd::Shoot);
    }
    pub fn stop(mut self) {
        let _ = self.tx.send(Cmd::Stop);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
    pub fn is_running(&self) -> bool {
        self.thread.as_ref().is_some_and(|t| !t.is_finished())
    }
}

impl Drop for Tether {
    fn drop(&mut self) {
        let _ = self.tx.send(Cmd::Stop);
    }
}

pub fn brand_of(info: &ptp::DeviceInfo) -> Option<Brand> {
    let m = info.manufacturer.to_lowercase();
    if (info.vendor == ptp::VENDOR_CANON || m.contains("canon")) && info.supports(canon::OP_GET_EVENT) {
        Some(Brand::Canon)
    } else if (info.vendor == ptp::VENDOR_SONY || m.contains("sony")) && info.supports(sony::OP_CONNECT) {
        Some(Brand::Sony)
    } else {
        None
    }
}

fn run(t: Box<dyn Transport>, opt: Options, rx: Receiver<Cmd>, mut emit: impl FnMut(Event)) {
    let end = match session(t, opt, &rx, &mut emit) {
        Ok(()) => None,
        Err(e) => Some(e.to_string()),
    };
    emit(Event::Ended(end));
}

fn session(t: Box<dyn Transport>, opt: Options, rx: &Receiver<Cmd>, emit: &mut impl FnMut(Event)) -> ptp::Result<()> {
    let mut s = Session::open(t)?;
    let brand = brand_of(&s.info).ok_or_else(|| {
        Error::Protocol(format!(
            "{} ainda não é compatível: por enquanto o tethering funciona com Canon EOS e Sony",
            s.info.model.trim()
        ))
    })?;
    match brand {
        Brand::Canon => canon::start(&mut s, opt.pc_only)?,
        Brand::Sony => sony::start(&mut s, opt.pc_only)?,
    }
    emit(Event::Connected { model: s.info.model.trim().to_string(), brand });
    // Consultas curtas e espaçadas: a câmera só responde se houver foto nova.
    let every = Duration::from_millis(if brand == Brand::Canon { 300 } else { 400 });
    let mut awake = Instant::now();
    let result = loop {
        match rx.recv_timeout(every) {
            Ok(Cmd::Stop) | Err(RecvTimeoutError::Disconnected) => break Ok(()),
            Ok(Cmd::Shoot) => {
                let r = match brand {
                    Brand::Canon => canon::shoot(&mut s),
                    Brand::Sony => sony::shoot(&mut s),
                };
                match r {
                    Err(Error::Io(e)) => break Err(Error::Io(e)),
                    Err(e) => emit(Event::Warning(format!("a câmera não disparou: {e}"))),
                    Ok(()) => {}
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
        }
        if let Err(e) = fetch(&mut s, brand, emit) {
            match e {
                Error::Io(_) => break Err(e),
                e => emit(Event::Warning(e.to_string())),
            }
        }
        if brand == Brand::Canon && awake.elapsed() > Duration::from_secs(60) {
            canon::keep_awake(&mut s);
            awake = Instant::now();
        }
    };
    if brand == Brand::Canon {
        canon::stop(&mut s);
    }
    s.close();
    result
}

fn fetch(s: &mut Session, brand: Brand, emit: &mut impl FnMut(Event)) -> ptp::Result<()> {
    match brand {
        Brand::Canon => {
            for o in canon::poll(s)? {
                let (name, data) = canon::download(s, &o)?;
                emit(Event::Photo { name, data });
            }
        }
        Brand::Sony => {
            // Várias fotos seguidas (rajada) ficam na fila da câmera: baixa até esvaziar.
            let mut n = 0;
            while n < 200 && sony::pending(s)? {
                let (name, data) = sony::download(s)?;
                emit(Event::Photo { name, data });
                n += 1;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ptp::BulkTransport;
    use sim::{Kind, SimCamera};
    use std::sync::{Arc, Mutex};

    fn collect(kind: Kind, pc_only: bool, act: impl FnOnce(&Tether, &Arc<Mutex<sim::State>>)) -> (Vec<Event>, Arc<Mutex<sim::State>>) {
        let (cam, st) = SimCamera::new(kind);
        let events = Arc::new(Mutex::new(Vec::new()));
        let ev = events.clone();
        let t = Tether::start(Box::new(BulkTransport(cam)), Options { pc_only }, move |e| ev.lock().unwrap().push(e));
        std::thread::sleep(Duration::from_millis(100));
        act(&t, &st);
        std::thread::sleep(Duration::from_millis(1200));
        t.stop();
        let e = std::mem::take(&mut *events.lock().unwrap());
        (e, st)
    }

    fn photos(ev: &[Event]) -> Vec<(String, usize)> {
        ev.iter().filter_map(|e| if let Event::Photo { name, data } = e { Some((name.clone(), data.len())) } else { None }).collect()
    }

    #[test]
    fn canon_recebe_fotos_feitas_na_camera_e_pelo_app() {
        let (ev, st) = collect(Kind::Canon, false, |t, st| {
            st.lock().unwrap().queue.push_back(("IMG_0100.CR3".into(), vec![7; 4321]));
            st.lock().unwrap().queue.push_back(("IMG_0100.JPG".into(), vec![8; 1234]));
            t.shoot();
        });
        assert!(matches!(&ev[0], Event::Connected { brand: Brand::Canon, model } if model.contains("EOS")));
        assert_eq!(photos(&ev), vec![("IMG_0100.CR3".into(), 4321), ("IMG_0100.JPG".into(), 1234), ("IMG_0001.CR3".into(), 3000)]);
        assert!(matches!(ev.last(), Some(Event::Ended(None))));
        let st = st.lock().unwrap();
        assert_eq!(st.dest, None, "sem 'só no computador' o destino da câmera não muda");
        assert!(st.log.starts_with(&[0x1001, 0x1002, 0x1001, 0x9114, 0x9115, 0x9116]));
    }

    #[test]
    fn canon_so_no_computador_confirma_cada_foto() {
        let (ev, st) = collect(Kind::Canon, true, |t, _| t.shoot());
        assert_eq!(photos(&ev), vec![("IMG_0001.CR3".into(), 3000)]);
        let st = st.lock().unwrap();
        assert_eq!(st.dest, Some(4));
        assert_eq!(st.completed.len(), 1, "foto na memória precisa de TransferComplete");
    }

    #[test]
    fn sony_baixa_rajada_e_dispara() {
        let (ev, st) = collect(Kind::Sony, false, |t, st| {
            for i in 0..3 {
                st.lock().unwrap().queue.push_back((format!("DSC0010{i}.ARW"), vec![i; 900]));
            }
            t.shoot();
        });
        assert!(matches!(&ev[0], Event::Connected { brand: Brand::Sony, .. }));
        let p = photos(&ev);
        assert_eq!(p.len(), 4, "{p:?}");
        assert_eq!(p[0], ("DSC00100.ARW".into(), 900));
        assert_eq!(p[3], ("DSC00001.ARW".into(), 5000));
        assert_eq!(st.lock().unwrap().dest, Some(0x11));
    }

    #[test]
    fn cabo_solto_encerra_com_aviso() {
        let (ev, _) = collect(Kind::Canon, false, |_, st| st.lock().unwrap().unplugged = true);
        match ev.last() {
            Some(Event::Ended(Some(msg))) => assert!(msg.contains("comunicação")),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn eventos_canon_com_nome_longo_e_pastas() {
        // Registro 64LFN (nome em texto PTP) e uma pasta (0x3001), que deve ser ignorada.
        let mut b = Vec::new();
        let mut rec = vec![0u8; 0x30];
        rec[4..8].copy_from_slice(&0xC1B6u32.to_le_bytes());
        rec[8..12].copy_from_slice(&0x77u32.to_le_bytes());
        rec[0x10..0x12].copy_from_slice(&0xB108u16.to_le_bytes());
        let name: Vec<u16> = "_K8A0597.CR3".encode_utf16().chain([0]).collect();
        rec.push(name.len() as u8);
        for c in name {
            rec.extend(c.to_le_bytes());
        }
        let n = rec.len() as u32;
        rec[0..4].copy_from_slice(&n.to_le_bytes());
        b.extend(&rec);
        let mut dir = vec![0u8; 0x2c];
        dir[0..4].copy_from_slice(&0x2cu32.to_le_bytes());
        dir[4..8].copy_from_slice(&0xC181u32.to_le_bytes());
        dir[0x10..0x12].copy_from_slice(&0x3001u16.to_le_bytes());
        b.extend(&dir);
        b.extend(8u32.to_le_bytes());
        b.extend(0u32.to_le_bytes());
        let ev = canon::parse_events(&b);
        assert_eq!(ev, vec![canon::NewObject { handle: 0x77, name: "_K8A0597.CR3".into(), transfer: false }]);
    }

    #[test]
    fn camera_de_outra_marca_avisa() {
        // Simulada como Sony mas sem as operações da Sony: deve dizer que não é compatível.
        struct Plain;
        impl Transport for Plain {
            fn transact(&mut self, op: u16, _: u32, _: &[u32], _: ptp::Data<'_>) -> ptp::Result<ptp::Reply> {
                let mut r = ptp::Reply { code: 0x2001, ..Default::default() };
                if op == 0x1001 {
                    let mut v = vec![100, 0, 0x0A, 0, 0, 0, 100, 0, 0, 0, 0];
                    v.extend([0u8; 20]);
                    let s: Vec<u16> = "Nikon Corporation".encode_utf16().chain([0]).collect();
                    v.push(s.len() as u8);
                    for c in s {
                        v.extend(c.to_le_bytes());
                    }
                    let s: Vec<u16> = "Z 6".encode_utf16().chain([0]).collect();
                    v.push(s.len() as u8);
                    for c in s {
                        v.extend(c.to_le_bytes());
                    }
                    v.extend([0, 0]);
                    r.data = v;
                }
                Ok(r)
            }
        }
        let (tx, rx) = channel();
        let t = Tether::start(Box::new(Plain), Options::default(), move |e| tx.send(e).unwrap());
        match rx.recv_timeout(Duration::from_secs(2)).unwrap() {
            Event::Ended(Some(m)) => assert!(m.contains("Z 6") && m.contains("Canon EOS e Sony"), "{m}"),
            e => panic!("{e:?}"),
        }
        t.stop();
    }
}
