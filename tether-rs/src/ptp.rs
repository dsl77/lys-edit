//! Protocolo PTP (ISO 15740): operações, respostas e estruturas usadas no tethering.

use std::fmt;

pub const OP_GET_DEVICE_INFO: u16 = 0x1001;
pub const OP_OPEN_SESSION: u16 = 0x1002;
pub const OP_CLOSE_SESSION: u16 = 0x1003;
pub const OP_GET_OBJECT_INFO: u16 = 0x1008;
pub const OP_GET_OBJECT: u16 = 0x1009;

pub const RC_OK: u16 = 0x2001;
pub const RC_OPERATION_NOT_SUPPORTED: u16 = 0x2005;
pub const RC_DEVICE_BUSY: u16 = 0x2019;
pub const RC_SESSION_ALREADY_OPEN: u16 = 0x201E;

pub const VENDOR_CANON: u32 = 0x0000_000B;
pub const VENDOR_SONY: u32 = 0x0000_0011;
/// Formato "pasta" (associação): não é foto.
pub const FORMAT_ASSOCIATION: u16 = 0x3001;

#[derive(Debug)]
pub enum Error {
    /// Falha no USB ou no sistema (cabo solto, câmera desligada, driver).
    Io(String),
    /// A câmera respondeu com um código de erro PTP.
    Ptp(u16),
    /// Resposta fora do formato esperado.
    Protocol(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Io(e) => write!(f, "falha de comunicação com a câmera: {e}"),
            Error::Ptp(c) if *c == RC_DEVICE_BUSY => write!(f, "a câmera está ocupada (0x{c:04x})"),
            Error::Ptp(c) => write!(f, "a câmera recusou o comando (0x{c:04x})"),
            Error::Protocol(e) => write!(f, "resposta inesperada da câmera: {e}"),
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// Fase de dados de uma operação.
pub enum Data<'a> {
    None,
    /// O computador envia estes bytes para a câmera.
    Out(&'a [u8]),
    /// A câmera devolve bytes.
    In,
}

#[derive(Debug, Default, Clone)]
pub struct Reply {
    pub code: u16,
    pub params: Vec<u32>,
    pub data: Vec<u8>,
}

/// Meio de transporte de uma operação PTP (USB direto, WPD no Windows, câmera simulada).
pub trait Transport: Send {
    fn transact(&mut self, op: u16, tid: u32, params: &[u32], data: Data<'_>) -> Result<Reply>;
}

/// Leitor de estruturas PTP (little-endian).
pub struct Reader<'a> {
    pub b: &'a [u8],
    pub at: usize,
}

impl<'a> Reader<'a> {
    pub fn new(b: &'a [u8]) -> Self {
        Reader { b, at: 0 }
    }
    pub fn left(&self) -> usize {
        self.b.len().saturating_sub(self.at)
    }
    pub fn bytes(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self.at.checked_add(n).filter(|&e| e <= self.b.len()).ok_or_else(|| Error::Protocol("dados curtos".into()))?;
        let s = &self.b[self.at..end];
        self.at = end;
        Ok(s)
    }
    pub fn u8(&mut self) -> Result<u8> {
        Ok(self.bytes(1)?[0])
    }
    pub fn u16(&mut self) -> Result<u16> {
        let b = self.bytes(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }
    pub fn u32(&mut self) -> Result<u32> {
        let b = self.bytes(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    /// Texto PTP: quantidade de caracteres (com o terminador) e UTF-16.
    pub fn string(&mut self) -> Result<String> {
        let n = self.u8()? as usize;
        let raw = self.bytes(n * 2)?;
        let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&u| u != 0).collect();
        Ok(String::from_utf16_lossy(&units))
    }
    pub fn u16_array(&mut self) -> Result<Vec<u16>> {
        let n = self.u32()? as usize;
        if n > self.left() / 2 {
            return Err(Error::Protocol("lista longa demais".into()));
        }
        (0..n).map(|_| self.u16()).collect()
    }
    /// Pula um valor de propriedade do tipo PTP indicado.
    pub fn skip_value(&mut self, ty: u16) -> Result<()> {
        match ty {
            0x0001 | 0x0002 => self.bytes(1).map(|_| ()),
            0x0003 | 0x0004 => self.bytes(2).map(|_| ()),
            0x0005 | 0x0006 => self.bytes(4).map(|_| ()),
            0x0007 | 0x0008 => self.bytes(8).map(|_| ()),
            0x0009 | 0x000A => self.bytes(16).map(|_| ()),
            0xFFFF => self.string().map(|_| ()),
            t if t & 0x4000 != 0 => {
                let n = self.u32()? as usize;
                let size = match t & 0x0FFF {
                    1 | 2 => 1,
                    3 | 4 => 2,
                    5 | 6 => 4,
                    7 | 8 => 8,
                    9 | 10 => 16,
                    _ => return Err(Error::Protocol(format!("tipo 0x{t:04x}"))),
                };
                self.bytes(n.checked_mul(size).ok_or_else(|| Error::Protocol("tamanho".into()))?).map(|_| ())
            }
            t => Err(Error::Protocol(format!("tipo 0x{t:04x}"))),
        }
    }
    /// Lê um valor inteiro sem sinal até 32 bits.
    pub fn uint_value(&mut self, ty: u16) -> Result<u32> {
        match ty {
            0x0001 | 0x0002 => Ok(self.u8()? as u32),
            0x0003 | 0x0004 => Ok(self.u16()? as u32),
            0x0005 | 0x0006 => self.u32(),
            t => {
                self.skip_value(t)?;
                Ok(0)
            }
        }
    }
}

#[derive(Debug, Default, Clone)]
pub struct DeviceInfo {
    pub vendor: u32,
    pub operations: Vec<u16>,
    pub events: Vec<u16>,
    pub properties: Vec<u16>,
    pub manufacturer: String,
    pub model: String,
    pub serial: String,
}

impl DeviceInfo {
    pub fn parse(b: &[u8]) -> Result<Self> {
        let mut r = Reader::new(b);
        r.u16()?; // versão do padrão
        let vendor = r.u32()?;
        r.u16()?;
        r.string()?;
        r.u16()?; // modo funcional
        let operations = r.u16_array()?;
        let events = r.u16_array()?;
        let properties = r.u16_array()?;
        r.u16_array()?; // formatos de captura
        r.u16_array()?; // formatos de imagem
        let manufacturer = r.string()?;
        let model = r.string()?;
        r.string()?; // versão
        let serial = r.string().unwrap_or_default();
        Ok(DeviceInfo { vendor, operations, events, properties, manufacturer, model, serial })
    }
    pub fn supports(&self, op: u16) -> bool {
        self.operations.contains(&op)
    }
}

#[derive(Debug, Default, Clone)]
pub struct ObjectInfo {
    pub format: u16,
    pub size: u32,
    pub filename: String,
}

impl ObjectInfo {
    pub fn parse(b: &[u8]) -> Result<Self> {
        let mut r = Reader::new(b);
        r.u32()?; // armazenamento
        let format = r.u16()?;
        r.u16()?;
        let size = r.u32()?;
        r.bytes(2 + 4 * 6)?; // miniatura e dimensões
        r.bytes(4 + 2 + 4 + 4)?; // pasta-mãe, associação, sequência
        let filename = r.string()?;
        Ok(ObjectInfo { format, size, filename })
    }
}

/// Sessão PTP aberta com uma câmera.
pub struct Session {
    t: Box<dyn Transport>,
    tid: u32,
    pub info: DeviceInfo,
}

impl Session {
    pub fn open(mut t: Box<dyn Transport>) -> Result<Self> {
        let r = t.transact(OP_GET_DEVICE_INFO, 0, &[], Data::In)?;
        if r.code != RC_OK {
            return Err(Error::Ptp(r.code));
        }
        let info = DeviceInfo::parse(&r.data)?;
        let mut s = Session { t, tid: 1, info };
        let r = s.raw(OP_OPEN_SESSION, &[1], Data::None)?;
        if r.code != RC_OK && r.code != RC_SESSION_ALREADY_OPEN {
            return Err(Error::Ptp(r.code));
        }
        // Algumas câmeras só dão a lista completa de operações depois de abrir a sessão.
        if let Ok(r) = s.raw(OP_GET_DEVICE_INFO, &[], Data::In) {
            if r.code == RC_OK {
                if let Ok(i) = DeviceInfo::parse(&r.data) {
                    s.info = i;
                }
            }
        }
        Ok(s)
    }

    /// Operação sem conferir o código de resposta.
    pub fn raw(&mut self, op: u16, params: &[u32], data: Data<'_>) -> Result<Reply> {
        let tid = self.tid;
        self.tid = self.tid.wrapping_add(1).max(1);
        self.t.transact(op, tid, params, data)
    }

    pub fn call(&mut self, op: u16, params: &[u32]) -> Result<Reply> {
        ok(self.raw(op, params, Data::None)?)
    }
    pub fn call_in(&mut self, op: u16, params: &[u32]) -> Result<Vec<u8>> {
        Ok(ok(self.raw(op, params, Data::In)?)?.data)
    }
    pub fn call_out(&mut self, op: u16, params: &[u32], data: &[u8]) -> Result<Reply> {
        ok(self.raw(op, params, Data::Out(data))?)
    }

    pub fn object_info(&mut self, handle: u32) -> Result<ObjectInfo> {
        ObjectInfo::parse(&self.call_in(OP_GET_OBJECT_INFO, &[handle])?)
    }
    pub fn object(&mut self, handle: u32) -> Result<Vec<u8>> {
        self.call_in(OP_GET_OBJECT, &[handle])
    }

    pub fn close(mut self) {
        let _ = self.raw(OP_CLOSE_SESSION, &[], Data::None);
    }
}

fn ok(r: Reply) -> Result<Reply> {
    if r.code == RC_OK { Ok(r) } else { Err(Error::Ptp(r.code)) }
}

/// Contêineres PTP sobre USB (bulk): comando, dados, resposta.
pub mod container {
    use super::{Error, Result};

    pub const COMMAND: u16 = 1;
    pub const DATA: u16 = 2;
    pub const RESPONSE: u16 = 3;
    pub const HEADER: usize = 12;

    pub fn encode(kind: u16, code: u16, tid: u32, payload: &[u8]) -> Vec<u8> {
        let mut v = Vec::with_capacity(HEADER + payload.len());
        v.extend_from_slice(&((HEADER + payload.len()) as u32).to_le_bytes());
        v.extend_from_slice(&kind.to_le_bytes());
        v.extend_from_slice(&code.to_le_bytes());
        v.extend_from_slice(&tid.to_le_bytes());
        v.extend_from_slice(payload);
        v
    }

    pub fn params(p: &[u32]) -> Vec<u8> {
        p.iter().flat_map(|v| v.to_le_bytes()).collect()
    }

    /// Cabeçalho: (tamanho total, tipo, código, transação).
    pub fn header(b: &[u8]) -> Result<(usize, u16, u16, u32)> {
        if b.len() < HEADER {
            return Err(Error::Protocol("cabeçalho curto".into()));
        }
        let len = u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize;
        if len < HEADER {
            return Err(Error::Protocol("tamanho inválido".into()));
        }
        Ok((len, u16::from_le_bytes([b[4], b[5]]), u16::from_le_bytes([b[6], b[7]]), u32::from_le_bytes([b[8], b[9], b[10], b[11]])))
    }
}

/// Fluxo de bytes de um par de endpoints bulk (USB real ou câmera simulada).
pub trait BulkIo: Send {
    fn write_all(&mut self, b: &[u8]) -> Result<()>;
    fn read_exact(&mut self, b: &mut [u8]) -> Result<()>;
}

/// Transporte PTP sobre um fluxo bulk (classe "Still Image" do USB).
pub struct BulkTransport<B: BulkIo>(pub B);

impl<B: BulkIo> Transport for BulkTransport<B> {
    fn transact(&mut self, op: u16, tid: u32, params: &[u32], data: Data<'_>) -> Result<Reply> {
        use container::{DATA, HEADER, RESPONSE, encode, header};
        self.0.write_all(&encode(container::COMMAND, op, tid, &container::params(params)))?;
        if let Data::Out(d) = data {
            self.0.write_all(&encode(DATA, op, tid, d))?;
        }
        let mut reply = Reply::default();
        loop {
            let mut h = [0u8; HEADER];
            self.0.read_exact(&mut h)?;
            let (len, kind, code, _) = header(&h)?;
            let mut body = vec![0u8; len - HEADER];
            self.0.read_exact(&mut body)?;
            match kind {
                DATA => reply.data = body,
                RESPONSE => {
                    reply.code = code;
                    reply.params = body.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
                    return Ok(reply);
                }
                _ => return Err(Error::Protocol(format!("contêiner tipo {kind}"))),
            }
        }
    }
}
