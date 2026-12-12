//! USB direto (macOS e Linux): câmeras da classe "Still Image" (PTP), endpoints bulk.

use crate::ptp::{BulkIo, BulkTransport, Error, Result, Transport};
use nusb::MaybeFuture;
use nusb::descriptors::TransferType;
use nusb::transfer::{Bulk, Direction, In, Out};
use std::io::{Read, Write};
use std::time::Duration;

const STILL_IMAGE: u8 = 6;

fn io<E: std::fmt::Display>(e: E) -> Error {
    Error::Io(e.to_string())
}

fn id_of(d: &nusb::DeviceInfo) -> String {
    format!("usb:{}:{}", d.bus_id(), d.device_address())
}

pub fn list() -> Vec<(String, String)> {
    let Ok(devs) = nusb::list_devices().wait() else { return Vec::new() };
    devs.filter(|d| d.interfaces().any(|i| i.class() == STILL_IMAGE))
        .map(|d| {
            let name = [d.manufacturer_string().unwrap_or(""), d.product_string().unwrap_or("")].join(" ").trim().to_string();
            (id_of(&d), if name.is_empty() { format!("Câmera USB {:04x}:{:04x}", d.vendor_id(), d.product_id()) } else { name })
        })
        .collect()
}

struct Usb {
    r: nusb::io::EndpointRead<Bulk>,
    w: nusb::io::EndpointWrite<Bulk>,
}

impl BulkIo for Usb {
    fn write_all(&mut self, b: &[u8]) -> Result<()> {
        self.w.write_all(b).map_err(io)?;
        self.w.flush_end().map_err(io)
    }
    fn read_exact(&mut self, b: &mut [u8]) -> Result<()> {
        self.r.read_exact(b).map_err(io)
    }
}

pub fn open(id: &str) -> Result<Box<dyn Transport>> {
    let info = nusb::list_devices()
        .wait()
        .map_err(io)?
        .find(|d| id_of(d) == id)
        .ok_or_else(|| Error::Io("câmera não encontrada (foi desconectada?)".into()))?;
    let dev = info.open().wait().map_err(io)?;
    let cfg = dev.active_configuration().map_err(io)?;
    let mut found = None;
    for alt in cfg.interface_alt_settings() {
        if alt.class() != STILL_IMAGE {
            continue;
        }
        let (mut i, mut o) = (None, None);
        for ep in alt.endpoints() {
            if ep.transfer_type() == TransferType::Bulk {
                match ep.direction() {
                    Direction::In => i = Some(ep.address()),
                    Direction::Out => o = Some(ep.address()),
                }
            }
        }
        if let (Some(i), Some(o)) = (i, o) {
            found = Some((alt.interface_number(), i, o));
            break;
        }
    }
    let (num, ep_in, ep_out) = found.ok_or_else(|| Error::Io("a câmera não oferece PTP neste modo USB".into()))?;
    // No Linux o sistema pode estar usando a câmera (montada como disco de fotos): solta e assume.
    let iface = dev.detach_and_claim_interface(num).wait().map_err(|e| Error::Io(format!("{e}. Feche outros programas que estejam usando a câmera.")))?;
    let mut r = iface.endpoint::<Bulk, In>(ep_in).map_err(io)?.reader(256 * 1024).with_num_transfers(2);
    r.set_read_timeout(Duration::from_secs(30));
    let w = iface.endpoint::<Bulk, Out>(ep_out).map_err(io)?.writer(64 * 1024).with_write_timeout(Duration::from_secs(10));
    Ok(Box::new(BulkTransport(Usb { r, w })))
}
