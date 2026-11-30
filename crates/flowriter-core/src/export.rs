//! 匯出的純邏輯。對應 `src/shared/zip.ts` 與 `src/main/index.ts` 的 export:cards／export:image 參數處理。
//! 畫面渲染（PDF、截圖、列印）要靠視窗的 WebView，在外殼；這裡只管打包 ZIP 與參數檢查。

/// 與 `zipStore` 相同的最小 ZIP：只存放不壓縮（PNG 本來就壓縮過），檔名 UTF-8（bit 11），中文檔名各平台都能正確顯示
pub fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xffff_ffffu32;
    for &b in data {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

/// 本地時間的 DOS 日期時間欄位；年份最小 1980
pub fn dos_datetime(y: i64, mo: u32, d: u32, h: u32, mi: u32, s: u32) -> (u16, u16) {
    let y = y.max(1980) as u32;
    (((h << 11) | (mi << 5) | (s >> 1)) as u16, (((y - 1980) << 9) | (mo << 5) | d) as u16)
}

pub struct ZipEntry {
    pub name: String,
    pub data: Vec<u8>,
}

pub fn zip_store(entries: &[ZipEntry], dos_time: u16, dos_date: u16) -> Result<Vec<u8>, String> {
    if entries.len() > 0xffff {
        return Err("too many files".into());
    }
    let names: Vec<Vec<u8>> = entries.iter().map(|e| e.name.replace('\\', "/").trim_start_matches('/').as_bytes().to_vec()).collect();
    let size: usize = 22 + entries.iter().zip(&names).map(|(e, n)| 30 + n.len() + e.data.len() + 46 + n.len()).sum::<usize>();
    if size > 0xffff_fffe {
        return Err("zip too large".into());
    }
    let mut out: Vec<u8> = Vec::with_capacity(size);
    let (u16le, u32le) = (|v: &mut Vec<u8>, x: u16| v.extend_from_slice(&x.to_le_bytes()), |v: &mut Vec<u8>, x: u32| v.extend_from_slice(&x.to_le_bytes()));
    let mut offsets = Vec::new();
    for (e, n) in entries.iter().zip(&names) {
        offsets.push(out.len() as u32);
        u32le(&mut out, 0x0403_4b50);
        u16le(&mut out, 20);
        u16le(&mut out, 0x0800);
        u16le(&mut out, 0);
        u16le(&mut out, dos_time);
        u16le(&mut out, dos_date);
        u32le(&mut out, crc32(&e.data));
        u32le(&mut out, e.data.len() as u32);
        u32le(&mut out, e.data.len() as u32);
        u16le(&mut out, n.len() as u16);
        u16le(&mut out, 0);
        out.extend_from_slice(n);
        out.extend_from_slice(&e.data);
    }
    let cd_start = out.len() as u32;
    for ((e, n), off) in entries.iter().zip(&names).zip(&offsets) {
        u32le(&mut out, 0x0201_4b50);
        u16le(&mut out, 20);
        u16le(&mut out, 20);
        u16le(&mut out, 0x0800);
        u16le(&mut out, 0);
        u16le(&mut out, dos_time);
        u16le(&mut out, dos_date);
        u32le(&mut out, crc32(&e.data));
        u32le(&mut out, e.data.len() as u32);
        u32le(&mut out, e.data.len() as u32);
        u16le(&mut out, n.len() as u16);
        out.extend_from_slice(&[0u8; 12]); // extra、comment、disk、內外部屬性
        u32le(&mut out, *off);
        out.extend_from_slice(n);
    }
    let cd_size = out.len() as u32 - cd_start;
    u32le(&mut out, 0x0605_4b50);
    out.extend_from_slice(&[0u8; 4]);
    u16le(&mut out, entries.len() as u16);
    u16le(&mut out, entries.len() as u16);
    u32le(&mut out, cd_size);
    u32le(&mut out, cd_start);
    u16le(&mut out, 0);
    Ok(out)
}

// ---------- 輪播圖／長圖的參數檢查 ----------

/// `export:image` 的寬度：320–2400，不是數字時用 800
pub fn image_width(w: f64) -> u32 {
    let n = w.floor();
    if n.is_finite() && n != 0.0 { n.clamp(320.0, 2400.0) as u32 } else { 800 }
}

/// 輪播圖請求是否合法：1–300 張、寬高是 200–2000 的整數、每張 HTML 不超過 8,000,000 字
pub fn cards_ok(html_lens: &[usize], width: f64, height: f64) -> bool {
    let ok = |n: f64| n.fract() == 0.0 && (200.0..=2000.0).contains(&n);
    (1..=300).contains(&html_lens.len()) && ok(width) && ok(height) && html_lens.iter().all(|l| *l <= 8_000_000)
}

/// 檔名前綴：把 `\/:*?"<>|` 換成底線，最多 80 字，空的用 `cards`
pub fn card_base(name: &str) -> String {
    let s: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c }).take(80).collect();
    if s.is_empty() { "cards".into() } else { s }
}

/// `名稱-01.png`：序號至少兩位，張數更多就跟著加寬
pub fn card_file_name(base: &str, index0: usize, total: usize) -> String {
    let pad = total.to_string().len().max(2);
    format!("{base}-{:0>pad$}.png", index0 + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 讀回 ZIP（只認我們寫的格式）：回傳 (檔名, 內容)，並驗證 CRC 與中央目錄一致
    fn read_zip(z: &[u8]) -> Vec<(String, Vec<u8>)> {
        let u16at = |p: usize| u16::from_le_bytes([z[p], z[p + 1]]) as usize;
        let u32at = |p: usize| u32::from_le_bytes([z[p], z[p + 1], z[p + 2], z[p + 3]]) as usize;
        let eocd = z.len() - 22;
        assert_eq!(u32at(eocd), 0x0605_4b50);
        let (count, cd_size, cd_start) = (u16at(eocd + 10), u32at(eocd + 12), u32at(eocd + 16));
        assert_eq!(cd_start + cd_size, eocd);
        let mut out = Vec::new();
        let mut p = cd_start;
        for _ in 0..count {
            assert_eq!(u32at(p), 0x0201_4b50);
            let (crc, size, nlen, off) = (u32at(p + 16), u32at(p + 24), u16at(p + 28), u32at(p + 42));
            let name = String::from_utf8(z[p + 46..p + 46 + nlen].to_vec()).unwrap();
            assert_eq!(u32at(off), 0x0403_4b50);
            let lnlen = u16at(off + 26);
            let data = z[off + 30 + lnlen..off + 30 + lnlen + size].to_vec();
            assert_eq!(crc32(&data) as usize, crc, "{name}");
            assert_eq!(u16at(off + 6), 0x0800);
            out.push((name, data));
            p += 46 + nlen;
        }
        out
    }

    #[test]
    fn crc_vectors() {
        assert_eq!(crc32(b""), 0);
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
    }

    #[test]
    fn zip_roundtrip_with_chinese_names() {
        let e = vec![ZipEntry { name: "筆記-01.png".into(), data: vec![0, 1, 2, 255] }, ZipEntry { name: "\\sub\\b.txt".into(), data: b"hello".to_vec() }, ZipEntry { name: "空.bin".into(), data: vec![] }];
        let (t, d) = dos_datetime(2026, 11, 30, 15, 30, 10);
        let z = zip_store(&e, t, d).unwrap();
        let back = read_zip(&z);
        assert_eq!(back.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), vec!["筆記-01.png", "sub/b.txt", "空.bin"]);
        assert_eq!(back[0].1, vec![0, 1, 2, 255]);
        assert_eq!(back[2].1, Vec::<u8>::new());
        assert_eq!(dos_datetime(1970, 1, 1, 0, 0, 0), (0, 33), "年份最小 1980");
        assert_eq!(zip_store(&[], 0, 0).unwrap().len(), 22);
        // 寫到檔案，給外部工具（python zipfile）驗證
        if let Ok(p) = std::env::var("FW_ZIP_OUT") {
            std::fs::write(p, &z).unwrap();
        }
    }

    #[test]
    fn card_and_image_params() {
        assert_eq!(image_width(800.9), 800);
        assert_eq!(image_width(10.0), 320);
        assert_eq!(image_width(99999.0), 2400);
        assert_eq!(image_width(f64::NAN), 800);
        assert_eq!(image_width(0.0), 800);
        assert!(cards_ok(&[10, 20], 1080.0, 1440.0));
        assert!(!cards_ok(&[], 1080.0, 1440.0));
        assert!(!cards_ok(&vec![1; 301], 1080.0, 1440.0));
        assert!(!cards_ok(&[1], 199.0, 1440.0));
        assert!(!cards_ok(&[1], 1080.5, 1440.0));
        assert!(!cards_ok(&[8_000_001], 1080.0, 1440.0));
        assert_eq!(card_base("a/b:c*?"), "a_b_c__");
        assert_eq!(card_base(""), "cards");
        assert_eq!(card_base(&"長".repeat(100)).chars().count(), 80);
        assert_eq!(card_file_name("x", 0, 5), "x-01.png");
        assert_eq!(card_file_name("x", 99, 100), "x-100.png");
        assert_eq!(card_file_name("x", 8, 120), "x-009.png");
    }
}
