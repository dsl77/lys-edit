//! Câmera simulada para testes: fala PTP em contêineres USB, como uma Canon EOS ou uma Sony.

use crate::ptp::{BulkIo, Error, Result, container};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Canon,
    Sony,
}

#[derive(Default)]
pub struct State {
    /// Fotos que a câmera "fará" (nome, bytes).
    pub queue: VecDeque<(String, Vec<u8>)>,
    /// Fotos já anunciadas e ainda não baixadas, por handle.
    pub ready: Vec<(u32, String, Vec<u8>)>,
    pub log: Vec<u16>,
    pub shots: u32,
    pub dest: Option<u32>,
    pub completed: Vec<u32>,
    pub unplugged: bool,
}

pub struct SimCamera {
    pub kind: Kind,
    pub state: Arc<Mutex<State>>,
    out: VecDeque<u8>,
    pending_out: Option<(u16, u32, Vec<u32>)>,
    next_handle: u32,
}

impl SimCamera {
    pub fn new(kind: Kind) -> (Self, Arc<Mutex<State>>) {
        let state = Arc::new(Mutex::new(State::default()));
        (SimCamera { kind, state: state.clone(), out: VecDeque::new(), pending_out: None, next_handle: 0x10 }, state)
    }

    fn reply(&mut self, op: u16, tid: u32, data: Option<Vec<u8>>, code: u16) {
        if let Some(d) = data {
            self.out.extend(container::encode(container::DATA, op, tid, &d));
        }
        self.out.extend(container::encode(container::RESPONSE, code, tid, &[]));
    }

    fn device_info(&self) -> Vec<u8> {
        let mut v = Vec::new();
        v.extend(100u16.to_le_bytes());
        v.extend((if self.kind == Kind::Canon { 0x0Bu32 } else { 0x11u32 }).to_le_bytes());
        v.extend(100u16.to_le_bytes());
        v.push(0);
        v.extend(0u16.to_le_bytes());
        let ops: Vec<u16> = match self.kind {
            Kind::Canon => vec![0x1001, 0x1002, 0x1003, 0x1009, 0x9110, 0x9114, 0x9115, 0x9116, 0x9117, 0x911A, 0x911D, 0x9128, 0x9129],
            Kind::Sony => vec![0x1001, 0x1002, 0x1003, 0x1008, 0x1009, 0x9201, 0x9202, 0x9205, 0x9207, 0x9209],
        };
        v.extend((ops.len() as u32).to_le_bytes());
        for o in ops {
            v.extend(o.to_le_bytes());
        }
        for _ in 0..4 {
            v.extend(0u32.to_le_bytes());
        }
        let s = |v: &mut Vec<u8>, t: &str| {
            let u: Vec<u16> = t.encode_utf16().chain([0]).collect();
            v.push(u.len() as u8);
            for c in u {
                v.extend(c.to_le_bytes());
            }
        };
        s(&mut v, if self.kind == Kind::Canon { "Canon Inc." } else { "Sony Corporation" });
        s(&mut v, if self.kind == Kind::Canon { "Canon EOS R6 (simulada)" } else { "ILCE-7M4 (simulada)" });
        s(&mut v, "1.0");
        s(&mut v, "123");
        v
    }

    fn canon_events(&mut self) -> Vec<u8> {
        let mut st = self.state.lock().unwrap();
        let mut v = Vec::new();
        while let Some((name, data)) = st.queue.pop_front() {
            let h = self.next_handle;
            self.next_handle += 1;
            let pc = st.dest == Some(4);
            let mut rec = vec![0u8; if pc { 0x1c } else { 0x28 }];
            rec[4..8].copy_from_slice(&(if pc { 0xC186u32 } else { 0xC181u32 }).to_le_bytes());
            rec[8..12].copy_from_slice(&h.to_le_bytes());
            let fo = if pc { 0x0c } else { 0x10 };
            rec[fo..fo + 2].copy_from_slice(&(if name.ends_with(".CR3") { 0xB108u16 } else { 0x3801u16 }).to_le_bytes());
            rec.extend(name.as_bytes());
            rec.push(0);
            let n = rec.len() as u32;
            rec[0..4].copy_from_slice(&n.to_le_bytes());
            v.extend(rec);
            st.ready.push((h, name, data));
        }
        // Um evento de propriedade qualquer no meio, para o leitor pular.
        v.extend(16u32.to_le_bytes());
        v.extend(0xC189u32.to_le_bytes());
        v.extend(0xD101u32.to_le_bytes());
        v.extend(1u32.to_le_bytes());
        v.extend(8u32.to_le_bytes());
        v.extend(0u32.to_le_bytes());
        v
    }

    fn sony_props(&mut self) -> Vec<u8> {
        let st = self.state.lock().unwrap();
        let mut v = vec![0u8; 8];
        v[0] = 3;
        // ISO (u32, faixa), modo de foco (u16, lista com segunda lista), fotos na memória (u16).
        v.extend(0xD21Eu16.to_le_bytes());
        v.extend(6u16.to_le_bytes());
        v.extend([1, 1]);
        v.extend(100u32.to_le_bytes());
        v.extend(400u32.to_le_bytes());
        v.push(1);
        for x in [100u32, 51200, 1] {
            v.extend(x.to_le_bytes());
        }
        v.extend(0x500Au16.to_le_bytes());
        v.extend(4u16.to_le_bytes());
        v.extend([1, 1]);
        v.extend(2u16.to_le_bytes());
        v.extend(2u16.to_le_bytes());
        v.push(2);
        v.extend(2u16.to_le_bytes());
        v.extend(2u16.to_le_bytes());
        v.extend(3u16.to_le_bytes());
        v.extend(1u16.to_le_bytes());
        v.extend(2u16.to_le_bytes());
        let pending = !st.queue.is_empty();
        v.extend(0xD215u16.to_le_bytes());
        v.extend(4u16.to_le_bytes());
        v.extend([0, 1]);
        v.extend(0u16.to_le_bytes());
        v.extend((if pending { 0x8001u16 } else { 0u16 }).to_le_bytes());
        v.push(0);
        v
    }

    fn object_info(name: &str, size: usize) -> Vec<u8> {
        let mut v = Vec::new();
        v.extend(0x10001u32.to_le_bytes());
        v.extend((if name.ends_with(".ARW") { 0xB101u16 } else { 0x3801u16 }).to_le_bytes());
        v.extend(0u16.to_le_bytes());
        v.extend((size as u32).to_le_bytes());
        v.extend([0u8; 2 + 24 + 14]);
        let u: Vec<u16> = name.encode_utf16().chain([0]).collect();
        v.push(u.len() as u8);
        for c in u {
            v.extend(c.to_le_bytes());
        }
        v
    }

    fn handle(&mut self, op: u16, tid: u32, params: &[u32], data_out: Option<Vec<u8>>) {
        self.state.lock().unwrap().log.push(op);
        let p0 = params.first().copied().unwrap_or(0);
        match (self.kind, op) {
            (_, 0x1001) => {
                let d = self.device_info();
                self.reply(op, tid, Some(d), 0x2001)
            }
            (_, 0x1002) | (_, 0x1003) => self.reply(op, tid, None, 0x2001),
            (Kind::Canon, 0x9116) => {
                let d = self.canon_events();
                self.reply(op, tid, Some(d), 0x2001)
            }
            (Kind::Canon, 0x1009) => {
                let mut st = self.state.lock().unwrap();
                let pos = st.ready.iter().position(|x| x.0 == p0);
                let item = pos.map(|i| st.ready.remove(i));
                drop(st);
                match item {
                    Some((_, _, d)) => self.reply(op, tid, Some(d), 0x2001),
                    None => self.reply(op, tid, None, 0x2009),
                }
            }
            (Kind::Canon, 0x9117) => {
                self.state.lock().unwrap().completed.push(p0);
                self.reply(op, tid, None, 0x2001)
            }
            (Kind::Canon, 0x9110) => {
                let d = data_out.unwrap_or_default();
                if d.len() >= 12 && u32::from_le_bytes(d[4..8].try_into().unwrap()) == 0xD11C {
                    self.state.lock().unwrap().dest = Some(u32::from_le_bytes(d[8..12].try_into().unwrap()));
                }
                self.reply(op, tid, None, 0x2001)
            }
            (Kind::Canon, 0x9129) => {
                let mut st = self.state.lock().unwrap();
                st.shots += 1;
                let n = st.shots;
                st.queue.push_back((format!("IMG_{n:04}.CR3"), vec![n as u8; 3000]));
                drop(st);
                self.reply(op, tid, None, 0x2001)
            }
            (Kind::Canon, _) => self.reply(op, tid, None, 0x2001),
            (Kind::Sony, 0x9201) => self.reply(op, tid, Some(vec![]), 0x2001),
            (Kind::Sony, 0x9202) => self.reply(op, tid, Some(vec![0x2C, 0x01, 0, 0, 0, 0, 0, 0, 0, 0]), 0x2001),
            (Kind::Sony, 0x9209) => {
                let d = self.sony_props();
                self.reply(op, tid, Some(d), 0x2001)
            }
            (Kind::Sony, 0x1008) | (Kind::Sony, 0x1009) => {
                let st = self.state.lock().unwrap();
                let front = st.queue.front().cloned();
                drop(st);
                match front {
                    Some((name, d)) if p0 == 0xFFFF_C001 => {
                        if op == 0x1008 {
                            self.reply(op, tid, Some(Self::object_info(&name, d.len())), 0x2001)
                        } else {
                            self.state.lock().unwrap().queue.pop_front();
                            self.reply(op, tid, Some(d), 0x2001)
                        }
                    }
                    _ => self.reply(op, tid, None, 0x2009),
                }
            }
            (Kind::Sony, 0x9207) => {
                let d = data_out.unwrap_or_default();
                if p0 == 0xD2C2 && d == [1, 0] {
                    let mut st = self.state.lock().unwrap();
                    st.shots += 1;
                    let n = st.shots;
                    st.queue.push_back((format!("DSC{n:05}.ARW"), vec![n as u8; 5000]));
                }
                self.reply(op, tid, None, 0x2001)
            }
            (Kind::Sony, 0x9205) => {
                let d = data_out.unwrap_or_default();
                if p0 == 0xD222 && d.len() == 2 {
                    self.state.lock().unwrap().dest = Some(u16::from_le_bytes([d[0], d[1]]) as u32);
                }
                self.reply(op, tid, None, 0x2001)
            }
            _ => self.reply(op, tid, None, 0x2005),
        }
    }
}

const DATA_OUT: [u16; 4] = [0x9110, 0x9205, 0x9207, 0x9114];

impl BulkIo for SimCamera {
    fn write_all(&mut self, b: &[u8]) -> Result<()> {
        if self.state.lock().unwrap().unplugged {
            return Err(Error::Io("desconectada".into()));
        }
        let (len, kind, code, tid) = container::header(b)?;
        let payload = &b[container::HEADER..len];
        match kind {
            container::COMMAND => {
                let params: Vec<u32> = payload.chunks_exact(4).map(|c| u32::from_le_bytes(c.try_into().unwrap())).collect();
                // 0x9114 não tem dados; só as operações de envio esperam o contêiner de dados.
                if DATA_OUT.contains(&code) && code != 0x9114 {
                    self.pending_out = Some((code, tid, params));
                } else {
                    self.handle(code, tid, &params, None);
                }
            }
            container::DATA => {
                let (op, tid, params) = self.pending_out.take().ok_or_else(|| Error::Protocol("dados sem comando".into()))?;
                self.handle(op, tid, &params, Some(payload.to_vec()));
            }
            _ => return Err(Error::Protocol("tipo".into())),
        }
        Ok(())
    }

    fn read_exact(&mut self, b: &mut [u8]) -> Result<()> {
        if self.out.len() < b.len() {
            return Err(Error::Io("tempo esgotado".into()));
        }
        for x in b.iter_mut() {
            *x = self.out.pop_front().unwrap();
        }
        Ok(())
    }
}
