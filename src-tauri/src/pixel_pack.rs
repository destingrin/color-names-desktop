// The pixel art shipped inside the app: one pack file with every drawing, sheet and the atlas
// index, and a JSON index of where each file sits in it (scripts/pixel-pack.mjs). The pack is
// embedded in the executable, so the app is one self-contained file; the page reads a file by
// its media path, and what the pack lacks falls back to the network and the store.
use serde_json::Value;
use std::collections::HashMap;
use std::sync::OnceLock;

static PACK_BYTES: &[u8] = include_bytes!("../resources/pixel-pack.bin");
static PACK_INDEX: &str = include_str!("../resources/pixel-index.json");

struct Pack {
    index: HashMap<String, (u64, u64)>,
}

static PACK: OnceLock<Option<Pack>> = OnceLock::new();

fn pack() -> Option<&'static Pack> {
    PACK.get_or_init(|| {
        let json: Value = serde_json::from_str(PACK_INDEX).ok()?;
        let index = json
            .as_object()?
            .iter()
            .filter_map(|(key, v)| {
                let place = v.as_array()?;
                Some((key.clone(), (place.first()?.as_u64()?, place.get(1)?.as_u64()?)))
            })
            .collect();
        Some(Pack { index })
    })
    .as_ref()
}

/// One file from the pack, by its media path ("pixel/<slug>.webp", "pixel-atlas/<name>",
/// "data/pixel-atlas.json"): its bytes, as the media fetch would hand them over.
#[tauri::command]
pub fn pixel_read(key: String) -> Result<tauri::ipc::Response, String> {
    let pack = pack().ok_or("no pixel pack")?;
    let (offset, length) = *pack.index.get(&key).ok_or("not in the pack")?;
    let bytes = PACK_BYTES
        .get(offset as usize..(offset + length) as usize)
        .ok_or("past the pack")?
        .to_vec();
    Ok(tauri::ipc::Response::new(bytes))
}
