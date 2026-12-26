//! PNG files through Windows' own codecs (`Windows.Graphics.Imaging`).
use crate::picture::{PIXEL, Picture};
use windows::Graphics::Imaging::{
    BitmapAlphaMode, BitmapDecoder, BitmapEncoder, BitmapPixelFormat, SoftwareBitmap,
};
use windows::Storage::Streams::{
    Buffer, DataReader, DataWriter, IBuffer, InMemoryRandomAccessStream, InputStreamOptions,
};
use windows::Win32::Foundation::E_INVALIDARG;
use windows::core::{Error, Interface, Result};

fn buffer_of(bytes: &[u8]) -> Result<IBuffer> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(bytes)?;
    writer.DetachBuffer()
}

fn bytes_of(buffer: &IBuffer) -> Result<Vec<u8>> {
    let reader = DataReader::FromBuffer(buffer)?;
    let length = usize::try_from(reader.UnconsumedBufferLength()?).map_err(|_| wrong_size())?;
    let mut bytes = vec![0; length];
    reader.ReadBytes(&mut bytes)?;
    Ok(bytes)
}

fn wrong_size() -> Error {
    Error::from_hresult(E_INVALIDARG)
}

/// The picture as Windows' own bitmap.
pub(crate) fn bitmap_of(picture: &Picture) -> Result<SoftwareBitmap> {
    let side = |value: u32| i32::try_from(value).map_err(|_| wrong_size());
    SoftwareBitmap::CreateCopyFromBuffer(
        &buffer_of(picture.bgra())?,
        BitmapPixelFormat::Bgra8,
        side(picture.width())?,
        side(picture.height())?,
    )
}

/// Decodes the PNG file `bytes`. Another format is an error.
pub fn decode(bytes: &[u8]) -> Result<Picture> {
    let stream = InMemoryRandomAccessStream::new()?;
    stream.WriteAsync(&buffer_of(bytes)?)?.join()?;
    stream.Seek(0)?;
    let decoder =
        BitmapDecoder::CreateWithIdAsync(BitmapDecoder::PngDecoderId()?, &stream)?.join()?;
    let bitmap = decoder
        .GetSoftwareBitmapConvertedAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Ignore)?
        .join()?;
    let side = |value: i32| u32::try_from(value).map_err(|_| wrong_size());
    let (width, height) = (side(bitmap.PixelWidth()?)?, side(bitmap.PixelHeight()?)?);
    let capacity = u32::try_from(PIXEL)
        .ok()
        .and_then(|pixel| width.checked_mul(height)?.checked_mul(pixel))
        .ok_or_else(wrong_size)?;
    let pixels: IBuffer = Buffer::Create(capacity)?.cast()?;
    bitmap.CopyToBuffer(&pixels)?;
    Picture::new(width, height, bytes_of(&pixels)?).ok_or_else(wrong_size)
}

/// Encodes `picture` as a PNG file.
pub fn encode(picture: &Picture) -> Result<Vec<u8>> {
    let stream = InMemoryRandomAccessStream::new()?;
    let encoder = BitmapEncoder::CreateAsync(BitmapEncoder::PngEncoderId()?, &stream)?.join()?;
    encoder.SetSoftwareBitmap(&bitmap_of(picture)?)?;
    encoder.FlushAsync()?.join()?;
    let length = u32::try_from(stream.Size()?).map_err(|_| wrong_size())?;
    let file = stream
        .GetInputStreamAt(0)?
        .ReadAsync(&Buffer::Create(length)?, length, InputStreamOptions::None)?
        .join()?;
    bytes_of(&file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error as StdError;

    #[test]
    fn an_encoded_picture_decodes_to_the_same_pixels() -> std::result::Result<(), Box<dyn StdError>>
    {
        let pixels = [
            [1, 2, 3, 0],
            [250, 0, 9, 0],
            [0, 0, 0, 0],
            [255, 255, 255, 0],
        ];
        let bytes = pixels.iter().cycle().take(6).flatten().copied().collect();
        let picture = Picture::new(3, 2, bytes).ok_or("a 3 x 2 picture")?;
        assert_eq!(decode(&encode(&picture)?)?, picture);
        Ok(())
    }

    #[test]
    fn bytes_that_are_no_png_are_refused() {
        assert!(decode(b"").is_err());
        assert!(decode(b"BM not a png").is_err());
    }
}
