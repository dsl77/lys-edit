//! Ligação com JavaScript (WebAssembly).
use wasm_bindgen::prelude::*;

#[wasm_bindgen(start)]
pub fn start() {
  console_error_panic_hook::set_once();
}

#[wasm_bindgen]
pub struct DevelopedImage {
  width: usize,
  height: usize,
  data: Vec<u16>,
}

#[wasm_bindgen]
impl DevelopedImage {
  #[wasm_bindgen(getter)]
  pub fn width(&self) -> usize {
    self.width
  }
  #[wasm_bindgen(getter)]
  pub fn height(&self) -> usize {
    self.height
  }
  /// Pixels RGBA em half float (bits), prontos para `texImage2D(..., HALF_FLOAT, ...)`.
  pub fn take_data(&mut self) -> js_sys::Uint16Array {
    let v = std::mem::take(&mut self.data);
    js_sys::Uint16Array::from(v.as_slice())
  }
}

#[wasm_bindgen]
pub fn raw_info(bytes: &[u8]) -> Result<String, JsError> {
  let i = crate::info(bytes).map_err(|e| JsError::new(&e))?;
  serde_json::to_string(&i).map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen]
pub fn raw_develop(bytes: &[u8], max_side: usize) -> Result<DevelopedImage, JsError> {
  let d = crate::develop(bytes, max_side).map_err(|e| JsError::new(&e))?;
  Ok(DevelopedImage { width: d.width, height: d.height, data: d.rgba_f16 })
}

#[wasm_bindgen]
pub fn raw_preview_jpeg(bytes: &[u8], max_side: u32) -> Result<Vec<u8>, JsError> {
  crate::preview_jpeg(bytes, max_side).map_err(|e| JsError::new(&e))
}
