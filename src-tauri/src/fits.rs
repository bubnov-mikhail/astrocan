use crate::tools::dcraw_bin;
use image::GenericImageView;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn convert_raw_to_fits(raw_path: &Path, fits_path: &Path) -> Result<(), String> {
    let tiff = decode_raw_to_tiff(raw_path)?;
    let result = tiff_to_fits(&tiff, fits_path);
    let _ = fs::remove_file(&tiff);
    result
}

pub fn convert_raw_to_jpeg(raw_path: &Path, jpeg_path: &Path) -> Result<(), String> {
    let tiff = decode_raw_to_tiff(raw_path)?;
    let result = image::open(&tiff)
        .map_err(|e| format!("JPEG: {e}"))
        .and_then(|img| img.save(jpeg_path).map_err(|e| e.to_string()));
    let _ = fs::remove_file(&tiff);
    result
}

pub fn convert_raw_to_tiff16(raw_path: &Path, tiff_path: &Path) -> Result<(), String> {
    let decoded = decode_raw_to_tiff(raw_path)?;
    fs::rename(&decoded, tiff_path).or_else(|_| {
        fs::copy(&decoded, tiff_path)
            .map(|_| ())
            .and_then(|_| fs::remove_file(&decoded))
    }).map_err(|e| e.to_string())
}

fn decode_raw_to_tiff(raw_path: &Path) -> Result<PathBuf, String> {
    let bin = dcraw_bin().ok_or_else(|| {
        "Для FITS/TIFF нужен LibRaw. Установите: brew install libraw".to_string()
    })?;
    let status = Command::new(&bin)
        .args(["-T", "-4", "-t", "0"])
        .arg(raw_path)
        .status()
        .map_err(|e| format!("Не удалось запустить {}: {e}", bin.display()))?;
    if !status.success() {
        return Err("Не удалось декодировать RAW через LibRaw".into());
    }
    decoded_tiff_path(raw_path).ok_or_else(|| "LibRaw не создал TIFF-файл".into())
}

fn decoded_tiff_path(raw_path: &Path) -> Option<PathBuf> {
    let mut candidates = vec![
        raw_path.with_extension("tiff"),
        raw_path.with_extension("tif"),
    ];
    if let Some(name) = raw_path.file_name().and_then(|n| n.to_str()) {
        candidates.push(raw_path.with_file_name(format!("{name}.tiff")));
        candidates.push(raw_path.with_file_name(format!("{name}.tif")));
    }
    candidates.into_iter().find(|path| path.exists())
}

pub fn tiff_to_fits(tiff_path: &Path, fits_path: &Path) -> Result<(), String> {
    let img = image::open(tiff_path).map_err(|e| format!("TIFF: {e}"))?;
    let (width, height) = img.dimensions();
    let rgb = img.to_rgb16();
    let mut file = File::create(fits_path).map_err(|e| e.to_string())?;

    let mut header = Vec::new();
    push_card(&mut header, "SIMPLE", "T", "Astrocan FITS");
    push_card(&mut header, "BITPIX", "16", "16-bit signed");
    push_card(&mut header, "NAXIS", "3", "");
    push_card(&mut header, "NAXIS1", &width.to_string(), "width");
    push_card(&mut header, "NAXIS2", &height.to_string(), "height");
    push_card(&mut header, "NAXIS3", "3", "RGB");
    push_card(&mut header, "BZERO", "32768", "unsigned 16-bit");
    push_card(&mut header, "BSCALE", "1", "");
    push_card(&mut header, "CREATOR", "'Astrocan'", "");
    header.extend_from_slice(format!("{:<80}", "END").as_bytes());
    pad_block(&mut header);
    file.write_all(&header).map_err(|e| e.to_string())?;

    let mut data = Vec::with_capacity((width * height * 3 * 2) as usize);
    for channel in 0..3 {
        for pixel in rgb.pixels() {
            let value = pixel.0[channel];
            let stored = (value as i32 - 32768) as i16;
            data.extend_from_slice(&stored.to_be_bytes());
        }
    }
    pad_block(&mut data);
    file.write_all(&data).map_err(|e| e.to_string())?;
    Ok(())
}

fn push_card(buf: &mut Vec<u8>, key: &str, value: &str, comment: &str) {
    let mut card = if comment.is_empty() {
        format!("{key:<8}= {value:>20}")
    } else {
        format!("{key:<8}= {value:>20} / {comment}")
    };
    if card.len() > 80 {
        card.truncate(80);
    }
    buf.extend_from_slice(format!("{card:<80}").as_bytes());
}

fn pad_block(buf: &mut Vec<u8>) {
    let rem = buf.len() % 2880;
    if rem != 0 {
        buf.resize(buf.len() + (2880 - rem), 0);
    }
}
