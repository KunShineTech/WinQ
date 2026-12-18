use serde_json::{json, Value};
use windows::{
    core::Result as WinResult,
    Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
    Media::Ocr::OcrEngine,
    Storage::Streams::DataWriter,
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};

fn recognize(w: i32, h: i32, bytes: &[u8]) -> WinResult<Value> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(bytes)?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &writer.DetachBuffer()?,
        BitmapPixelFormat::Bgra8,
        w,
        h,
    )?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
    let result = engine.RecognizeAsync(&bitmap)?.join()?;
    let mut rows = Vec::new();
    let lines = result.Lines()?;
    for i in 0..lines.Size()?.min(160) {
        let line = lines.GetAt(i)?;
        let words = line.Words()?;
        let mut x = w as f32;
        let mut y = h as f32;
        let mut right = 0.0f32;
        let mut bottom = 0.0f32;
        for j in 0..words.Size()? {
            let rect = words.GetAt(j)?.BoundingRect()?;
            x = x.min(rect.X);
            y = y.min(rect.Y);
            right = right.max(rect.X + rect.Width);
            bottom = bottom.max(rect.Y + rect.Height);
        }
        if right > x && bottom > y {
            let text: String = line.Text()?.to_string().chars().take(256).collect();
            rows.push(json!({"text":text,"rect":[x,y,right-x,bottom-y]}));
        }
    }
    Ok(json!({"rows":rows,"limited":lines.Size()?>160}))
}

#[tauri::command]
pub async fn read_text(
    window: tauri::WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("仅工作台可识别文字".into());
    }
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("需要像素数据".into());
    };
    if data.len() < 8 {
        return Err("图片不完整".into());
    }
    let w = i32::from_le_bytes(data[..4].try_into().unwrap());
    let h = i32::from_le_bytes(data[4..8].try_into().unwrap());
    if !(1..=2048).contains(&w)
        || !(1..=2048).contains(&h)
        || data.len() != 8 + 4 * (w * h) as usize
    {
        return Err("图片尺寸无效".into());
    }
    let mut bytes = data[8..].to_vec();
    tauri::async_runtime::spawn_blocking(move || {
        for p in bytes.as_chunks_mut::<4>().0 {
            p.swap(0, 2)
        }
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|_| "无法初始化本地文字识别")?;
        let result = recognize(w, h, &bytes);
        unsafe { RoUninitialize() };
        result.map_err(|_| "本地 OCR 不可用，请检查 Windows OCR 语言包".to_string())
    })
    .await
    .map_err(|_| "文字识别异常")?
}
