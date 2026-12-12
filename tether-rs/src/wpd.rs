//! Windows: a câmera fica com o driver padrão do sistema (MTP/PTP) e os comandos PTP passam pela
//! extensão MTP do Windows Portable Devices. Não precisa trocar driver nem instalar nada.

use crate::ptp::{Data, Error, Reply, Result, Transport};
use windows::Win32::Devices::PortableDevices::*;
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::System::Com::StructuredStorage::{PROPVARIANT, PropVariantClear, PropVariantToUInt32};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree};
use windows::Win32::System::Variant::VT_UI4;
use windows::core::{HSTRING, PCWSTR, PWSTR};

fn io(e: windows::core::Error) -> Error {
    Error::Io(e.message().to_string())
}

fn com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn pv_u32(v: u32) -> PROPVARIANT {
    let mut p = PROPVARIANT::default();
    unsafe {
        let a = &mut *p.Anonymous.Anonymous;
        a.vt = VT_UI4;
        a.Anonymous.ulVal = v;
    }
    p
}

fn wide(buf: &[u16]) -> String {
    String::from_utf16_lossy(&buf[..buf.iter().position(|&c| c == 0).unwrap_or(buf.len())])
}

pub fn list() -> Vec<(String, String)> {
    com();
    let Ok(mgr) = (unsafe { CoCreateInstance::<_, IPortableDeviceManager>(&PortableDeviceManager, None, CLSCTX_INPROC_SERVER) }) else {
        return Vec::new();
    };
    let mut n = 0u32;
    unsafe {
        let _ = mgr.RefreshDeviceList();
        if mgr.GetDevices(std::ptr::null_mut(), &mut n).is_err() || n == 0 {
            return Vec::new();
        }
    }
    let mut ids = vec![PWSTR::null(); n as usize];
    if unsafe { mgr.GetDevices(ids.as_mut_ptr(), &mut n) }.is_err() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for id in ids.into_iter().take(n as usize) {
        let sid = unsafe { id.to_string() }.unwrap_or_default();
        let text = |f: &dyn Fn(PWSTR, *mut u32) -> windows::core::Result<()>| {
            let mut len = 256u32;
            let mut buf = vec![0u16; 256];
            if f(PWSTR(buf.as_mut_ptr()), &mut len).is_ok() { wide(&buf) } else { String::new() }
        };
        let pid = PCWSTR(id.0);
        let name = text(&|p, l| unsafe { mgr.GetDeviceFriendlyName(pid, p, l) });
        let maker = text(&|p, l| unsafe { mgr.GetDeviceManufacturer(pid, p, l) });
        unsafe { CoTaskMemFree(Some(id.0 as _)) };
        let label = if name.to_lowercase().contains(&maker.to_lowercase()) || maker.is_empty() { name } else { format!("{maker} {name}") };
        out.push((sid, label.trim().to_string()));
    }
    out
}

struct Wpd {
    dev: IPortableDevice,
}

// O dispositivo é criado no modo multithread do COM: pode ser usado pela linha do tethering.
unsafe impl Send for Wpd {}

pub fn open(id: &str) -> Result<Box<dyn Transport>> {
    com();
    unsafe {
        let dev: IPortableDevice = CoCreateInstance(&PortableDeviceFTM, None, CLSCTX_INPROC_SERVER).map_err(io)?;
        let client: IPortableDeviceValues = CoCreateInstance(&PortableDeviceValues, None, CLSCTX_INPROC_SERVER).map_err(io)?;
        client.SetStringValue(&WPD_CLIENT_NAME, &HSTRING::from("NORVA Pro")).map_err(io)?;
        client.SetUnsignedIntegerValue(&WPD_CLIENT_MAJOR_VERSION, 0).map_err(io)?;
        client.SetUnsignedIntegerValue(&WPD_CLIENT_MINOR_VERSION, 25).map_err(io)?;
        client.SetUnsignedIntegerValue(&WPD_CLIENT_REVISION, 0).map_err(io)?;
        dev.Open(&HSTRING::from(id), &client)
            .map_err(|e| Error::Io(format!("{}. Feche o EOS Utility, o Imaging Edge e outros programas que usam a câmera.", e.message())))?;
        Ok(Box::new(Wpd { dev }))
    }
}

impl Wpd {
    fn values() -> Result<IPortableDeviceValues> {
        unsafe { CoCreateInstance(&PortableDeviceValues, None, CLSCTX_INPROC_SERVER).map_err(io) }
    }

    fn send(&self, cmd: &PROPERTYKEY, fill: impl FnOnce(&IPortableDeviceValues) -> windows::core::Result<()>) -> Result<IPortableDeviceValues> {
        unsafe {
            let v = Self::values()?;
            v.SetGuidValue(&WPD_PROPERTY_COMMON_COMMAND_CATEGORY, &cmd.fmtid).map_err(io)?;
            v.SetUnsignedIntegerValue(&WPD_PROPERTY_COMMON_COMMAND_ID, cmd.pid).map_err(io)?;
            fill(&v).map_err(io)?;
            let r = self.dev.SendCommand(0, &v).map_err(io)?;
            let hr = r.GetErrorValue(&WPD_PROPERTY_COMMON_HRESULT).map_err(io)?;
            hr.ok().map_err(io)?;
            Ok(r)
        }
    }

    fn params(p: &[u32]) -> Result<IPortableDevicePropVariantCollection> {
        unsafe {
            let c: IPortableDevicePropVariantCollection = CoCreateInstance(&PortableDevicePropVariantCollection, None, CLSCTX_INPROC_SERVER).map_err(io)?;
            for &x in p {
                let mut pv = pv_u32(x);
                c.Add(&pv).map_err(io)?;
                let _ = PropVariantClear(&mut pv);
            }
            Ok(c)
        }
    }

    fn response(r: &IPortableDeviceValues) -> Result<Reply> {
        unsafe {
            let code = r.GetUnsignedIntegerValue(&WPD_PROPERTY_MTP_EXT_RESPONSE_CODE).map_err(io)? as u16;
            let mut params = Vec::new();
            if let Ok(c) = r.GetIPortableDevicePropVariantCollectionValue(&WPD_PROPERTY_MTP_EXT_RESPONSE_PARAMS) {
                let mut n = 0u32;
                let _ = c.GetCount(&mut n);
                for i in 0..n {
                    let mut pv = PROPVARIANT::default();
                    if c.GetAt(i, &mut pv).is_ok() {
                        params.push(PropVariantToUInt32(&pv).unwrap_or(0));
                    }
                    let _ = PropVariantClear(&mut pv);
                }
            }
            Ok(Reply { code, params, data: Vec::new() })
        }
    }

    fn context(r: &IPortableDeviceValues) -> Result<String> {
        unsafe {
            let p = r.GetStringValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_CONTEXT).map_err(io)?;
            let s = p.to_string().unwrap_or_default();
            CoTaskMemFree(Some(p.0 as _));
            Ok(s)
        }
    }

    fn end(&self, ctx: &str) -> Result<Reply> {
        let r = self.send(&WPD_COMMAND_MTP_EXT_END_DATA_TRANSFER, |v| unsafe { v.SetStringValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_CONTEXT, &HSTRING::from(ctx)) })?;
        Self::response(&r)
    }
}

impl Transport for Wpd {
    fn transact(&mut self, op: u16, _tid: u32, params: &[u32], data: Data<'_>) -> Result<Reply> {
        com();
        let p = Self::params(params)?;
        let set_op = |v: &IPortableDeviceValues| unsafe {
            v.SetUnsignedIntegerValue(&WPD_PROPERTY_MTP_EXT_OPERATION_CODE, op as u32)?;
            v.SetIPortableDevicePropVariantCollectionValue(&WPD_PROPERTY_MTP_EXT_OPERATION_PARAMS, &p)
        };
        match data {
            Data::None => {
                let r = self.send(&WPD_COMMAND_MTP_EXT_EXECUTE_COMMAND_WITHOUT_DATA_PHASE, set_op)?;
                Self::response(&r)
            }
            Data::In => {
                let r = self.send(&WPD_COMMAND_MTP_EXT_EXECUTE_COMMAND_WITH_DATA_TO_READ, set_op)?;
                let ctx = Self::context(&r)?;
                let total = unsafe { r.GetUnsignedLargeIntegerValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_TOTAL_DATA_SIZE) }.unwrap_or(0) as usize;
                let mut out = Vec::with_capacity(total);
                let chunk = 1 << 20;
                while out.len() < total {
                    let want = (total - out.len()).min(chunk) as u32;
                    let r = self.send(&WPD_COMMAND_MTP_EXT_READ_DATA, |v| unsafe {
                        v.SetStringValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_CONTEXT, &HSTRING::from(ctx.as_str()))?;
                        v.SetUnsignedIntegerValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_NUM_BYTES_TO_READ, want)?;
                        v.SetBufferValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_DATA, &vec![0u8; want as usize])
                    })?;
                    let got = unsafe { r.GetUnsignedIntegerValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_NUM_BYTES_READ) }.unwrap_or(0) as usize;
                    let mut ptr = std::ptr::null_mut();
                    let mut len = 0u32;
                    unsafe {
                        r.GetBufferValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_DATA, &mut ptr, &mut len).map_err(io)?;
                        if !ptr.is_null() {
                            out.extend_from_slice(std::slice::from_raw_parts(ptr, got.min(len as usize)));
                            CoTaskMemFree(Some(ptr as _));
                        }
                    }
                    if got == 0 {
                        break;
                    }
                }
                let mut reply = self.end(&ctx)?;
                reply.data = out;
                Ok(reply)
            }
            Data::Out(bytes) => {
                let r = self.send(&WPD_COMMAND_MTP_EXT_EXECUTE_COMMAND_WITH_DATA_TO_WRITE, |v| unsafe {
                    set_op(v)?;
                    v.SetUnsignedLargeIntegerValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_TOTAL_DATA_SIZE, bytes.len() as u64)
                })?;
                let ctx = Self::context(&r)?;
                if !bytes.is_empty() {
                    self.send(&WPD_COMMAND_MTP_EXT_WRITE_DATA, |v| unsafe {
                        v.SetStringValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_CONTEXT, &HSTRING::from(ctx.as_str()))?;
                        v.SetUnsignedIntegerValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_NUM_BYTES_TO_WRITE, bytes.len() as u32)?;
                        v.SetBufferValue(&WPD_PROPERTY_MTP_EXT_TRANSFER_DATA, bytes)
                    })?;
                }
                self.end(&ctx)
            }
        }
    }
}

impl Drop for Wpd {
    fn drop(&mut self) {
        unsafe {
            let _ = self.dev.Close();
        }
    }
}
