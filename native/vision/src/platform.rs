//! The Win32 calls: [`WindowsScreen`] over `BitBlt` (S39 R5, R6) and the UTC calendar. The one module
//! of the crate allowed raw Win32 calls.

use crate::output::{ErrorCode, Failure};
use crate::picture::{PIXEL, Picture};
use crate::window::{Front, Screen, ScreenArea};
use std::path::Path;
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, POINT, RECT, SYSTEMTIME};
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BitBlt, ClientToScreen, CreateCompatibleDC,
    CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, GdiFlush, GetDC, HBITMAP, HDC,
    ReleaseDC, SRCCOPY, SelectObject,
};
use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::System::Time::FileTimeToSystemTime;
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClientRect, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
};
use windows::core::{Error, PWSTR};

/// Longer than both game titles, so a longer title cut to this length equals neither.
const TITLE_LENGTH: usize = 64;
/// The longest path Windows gives, in UTF-16 units.
const PATH_LENGTH: usize = 32_768;

/// The real screen.
#[derive(Debug)]
pub struct WindowsScreen {
    /// Whether the process got physical pixels: without them a scaled monitor gives a wrong rectangle.
    physical_pixels: windows::core::Result<()>,
}

impl WindowsScreen {
    /// Makes the process per-monitor DPI aware (R6). Once, before any window call.
    pub fn new() -> Self {
        let aware = DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2;
        // SAFETY: the argument is a documented constant; the call changes only this process.
        let physical_pixels = unsafe { SetProcessDpiAwarenessContext(aware) };
        Self { physical_pixels }
    }
}

impl Default for WindowsScreen {
    fn default() -> Self {
        Self::new()
    }
}

fn refused(call: &str, error: &Error) -> Failure {
    Failure::windows(ErrorCode::CaptureFailed, call, error)
}

/// The failure of a call that answers no code of its own.
fn failed(call: &str) -> Failure {
    refused(call, &Error::from_thread())
}

/// A process opened to read its name, closed when dropped.
struct Process(HANDLE);

impl Drop for Process {
    fn drop(&mut self) {
        // SAFETY: the handle came from `OpenProcess` and is closed once, here.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// The file name of the program `window` belongs to, `None` when Windows does not name it.
fn program_of(window: HWND) -> Option<String> {
    let mut id = 0;
    // SAFETY: `id` is a live u32; a window that is gone leaves it 0, which no process has.
    unsafe { GetWindowThreadProcessId(window, Some(&raw mut id)) };
    program_name(id)
}

/// The file name of the program of the process `id`.
fn program_name(id: u32) -> Option<String> {
    let access = PROCESS_QUERY_LIMITED_INFORMATION;
    // SAFETY: the call takes plain values; an id that is gone or closed to us makes it fail.
    let process = Process(unsafe { OpenProcess(access, false, id) }.ok()?);
    let mut path = [0u16; PATH_LENGTH];
    let mut length = u32::try_from(path.len()).ok()?;
    let text = PWSTR(path.as_mut_ptr());
    // SAFETY: `text` is a live buffer of `length` units, and `length` a live u32 the call rewrites.
    unsafe { QueryFullProcessImageNameW(process.0, PROCESS_NAME_WIN32, text, &raw mut length) }
        .ok()?;
    let path = String::from_utf16(path.get(..usize::try_from(length).ok()?)?).ok()?;
    Some(Path::new(&path).file_name()?.to_str()?.to_string())
}

/// The client rectangle of `window` in screen pixels.
fn client_area(window: HWND) -> Result<ScreenArea, Failure> {
    let mut client = RECT::default();
    // SAFETY: `client` is a live RECT; a window that is gone makes the call fail, nothing else.
    unsafe { GetClientRect(window, &raw mut client) }
        .map_err(|error| refused("GetClientRect", &error))?;
    let mut origin = POINT::default();
    // SAFETY: `origin` is a live POINT; a window that is gone makes the call fail, nothing else.
    if !unsafe { ClientToScreen(window, &raw mut origin) }.as_bool() {
        return Err(failed("ClientToScreen"));
    }
    Ok(ScreenArea {
        x: origin.x,
        y: origin.y,
        w: client.right,
        h: client.bottom,
    })
}

impl Screen for WindowsScreen {
    fn front(&self) -> Result<Option<Front>, Failure> {
        if let Err(error) = &self.physical_pixels {
            return Err(refused("SetProcessDpiAwarenessContext", error));
        }
        // SAFETY: the call takes nothing and answers a handle or null.
        let window = unsafe { GetForegroundWindow() };
        if window.is_invalid() {
            return Ok(None);
        }
        let mut title = [0u16; TITLE_LENGTH];
        // SAFETY: the buffer is live and its length goes with the slice. No title leaves it zeroed.
        unsafe { GetWindowTextW(window, &mut title) };
        let title: Vec<u16> = title.into_iter().take_while(|unit| *unit != 0).collect();
        Ok(Some(Front {
            id: window.0.addr(),
            title: String::from_utf16_lossy(&title),
            image: program_of(window),
            // SAFETY: the call reads the window's state; a handle that is gone answers false.
            minimised: unsafe { IsIconic(window) }.as_bool(),
            client: client_area(window)?,
        }))
    }

    fn copy(&self, area: ScreenArea) -> Result<Picture, Failure> {
        // SAFETY: a null window names the whole virtual screen, every monitor.
        let desktop = DesktopDc(unsafe { GetDC(None) });
        if desktop.0.is_invalid() {
            return Err(failed("GetDC"));
        }
        copy_from(desktop.0, area)
    }
}

/// The virtual screen's device context, released when dropped.
struct DesktopDc(HDC);

impl Drop for DesktopDc {
    fn drop(&mut self) {
        // SAFETY: the context came from `GetDC(None)` and is released once, here.
        unsafe { ReleaseDC(None, self.0) };
    }
}

/// A device context in memory, deleted when dropped.
struct MemoryDc(HDC);

impl Drop for MemoryDc {
    fn drop(&mut self) {
        // SAFETY: the context came from `CreateCompatibleDC` and is deleted once, here.
        let _ = unsafe { DeleteDC(self.0) };
    }
}

/// A bitmap whose pixels this process can read, deleted when dropped.
struct PixelBitmap {
    handle: HBITMAP,
    pixels: *mut u8,
    bytes: usize,
}

impl Drop for PixelBitmap {
    fn drop(&mut self) {
        // SAFETY: the bitmap came from `CreateDIBSection` and is deleted once, here.
        let _ = unsafe { DeleteObject(self.handle.into()) };
    }
}

impl PixelBitmap {
    /// A black `width` x `height` bitmap, 32 bits a pixel, rows top to bottom.
    fn new(width: i32, height: i32) -> Result<Self, Failure> {
        let side = |value: i32| usize::try_from(value).ok().filter(|value| *value > 0);
        let bytes = side(width)
            .zip(side(height))
            .and_then(|(width, height)| width.checked_mul(height)?.checked_mul(PIXEL))
            .ok_or_else(|| {
                Failure::new(ErrorCode::CaptureFailed, "the window has no client area")
            })?;
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                // A 40-byte struct: the cast cannot truncate.
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                // A negative height is a bitmap whose first row is the top one.
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = std::ptr::null_mut();
        // SAFETY: `info` describes the bitmap and `pixels` is a live out pointer; both outlive the call.
        let handle = unsafe { CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut pixels, None, 0) }
            .map_err(|error| refused("CreateDIBSection", &error))?;
        Ok(Self {
            handle,
            pixels: pixels.cast(),
            bytes,
        })
    }

    /// The pixels as the last finished GDI call left them.
    fn bytes(&self) -> Vec<u8> {
        // SAFETY: the call takes nothing; it ends this thread's pending writes to the bitmap.
        let _ = unsafe { GdiFlush() };
        // SAFETY: `CreateDIBSection` mapped `width * height * 4` bytes at `pixels`, alive until the
        // bitmap is deleted in `drop`, and no GDI call writes them during the copy.
        unsafe { std::slice::from_raw_parts(self.pixels, self.bytes) }.to_vec()
    }
}

/// A memory device context that draws on `bitmap`. Dropped before the bitmap, as GDI wants it.
fn drawing_on(bitmap: &PixelBitmap) -> Result<MemoryDc, Failure> {
    // SAFETY: no source context means one compatible with the screen.
    let memory = MemoryDc(unsafe { CreateCompatibleDC(None) });
    if memory.0.is_invalid() {
        return Err(failed("CreateCompatibleDC"));
    }
    // SAFETY: both handles are live and the bitmap is selected into no other context.
    if unsafe { SelectObject(memory.0, bitmap.handle.into()) }.is_invalid() {
        return Err(failed("SelectObject"));
    }
    Ok(memory)
}

/// Copies `area` of `source` with `BitBlt`, the call the overlay's vendored screenshot makes (R6).
fn copy_from(source: HDC, area: ScreenArea) -> Result<Picture, Failure> {
    let bitmap = PixelBitmap::new(area.w, area.h)?;
    let memory = drawing_on(&bitmap)?;
    let (x, y, w, h) = (area.x, area.y, area.w, area.h);
    // SAFETY: both contexts are live, and the target bitmap is `w` x `h`.
    unsafe { BitBlt(memory.0, 0, 0, w, h, Some(source), x, y, SRCCOPY) }
        .map_err(|error| refused("BitBlt", &error))?;
    Picture::new(w.unsigned_abs(), h.unsigned_abs(), bitmap.bytes())
        .ok_or_else(|| Failure::new(ErrorCode::CaptureFailed, "the copy has another size"))
}

/// The UTC calendar fields of `unix_ms` (`FileTimeToSystemTime`), `None` past its range.
pub fn utc(unix_ms: u64) -> Option<SYSTEMTIME> {
    /// 01.01.1601 to 01.01.1970 in milliseconds.
    const EPOCH_GAP_MS: u64 = 11_644_473_600_000;
    let ticks = unix_ms.checked_add(EPOCH_GAP_MS)?.checked_mul(10_000)?;
    let file_time = FILETIME {
        dwLowDateTime: u32::try_from(ticks & u64::from(u32::MAX)).ok()?,
        dwHighDateTime: u32::try_from(ticks >> 32).ok()?,
    };
    let mut fields = SYSTEMTIME::default();
    // SAFETY: both structs are live for the call.
    unsafe { FileTimeToSystemTime(&file_time, &raw mut fields) }.ok()?;
    Some(fields)
}

#[cfg(test)]
mod tests {
    use super::*;

    // The screen itself is never copied in a test: it is the developer's.
    #[test]
    fn a_copy_takes_the_named_area_rows_top_to_bottom_in_bgra() -> Result<(), Failure> {
        let source = PixelBitmap::new(3, 2)?;
        let drawing = drawing_on(&source)?;
        let drawn: Vec<u8> = (0..24).collect();
        // SAFETY: the bitmap holds 3 * 2 * 4 = 24 bytes, `drawn` as many, and they do not overlap.
        unsafe { std::ptr::copy_nonoverlapping(drawn.as_ptr(), source.pixels, drawn.len()) };
        let area = ScreenArea {
            x: 1,
            y: 0,
            w: 2,
            h: 2,
        };
        let copy = copy_from(drawing.0, area)?;
        assert_eq!((copy.width(), copy.height()), (2, 2));
        assert_eq!(
            copy.bgra(),
            [
                4, 5, 6, 255, 8, 9, 10, 255, 16, 17, 18, 255, 20, 21, 22, 255
            ]
        );
        Ok(())
    }

    #[test]
    fn a_process_is_named_by_its_file_and_no_process_by_nothing() {
        let own = std::env::current_exe().ok();
        let name = own.as_deref().and_then(Path::file_name);
        assert!(name.is_some());
        assert_eq!(
            program_name(std::process::id()).as_deref(),
            name.and_then(|name| name.to_str())
        );
        assert_eq!(program_name(0), None);
    }

    #[test]
    fn a_window_with_no_client_area_is_capture_failed() {
        for (w, h) in [(0, 5), (5, 0), (-1, 5)] {
            let refused = PixelBitmap::new(w, h).err().map(|failure| failure.code);
            assert_eq!(refused, Some(ErrorCode::CaptureFailed));
        }
    }

    #[test]
    fn utc_gives_the_calendar_fields_of_a_unix_time() {
        let fields = utc(1_793_500_000_123).map(|utc| {
            (
                (utc.wYear, utc.wMonth, utc.wDay),
                (utc.wHour, utc.wMinute, utc.wSecond, utc.wMilliseconds),
            )
        });
        assert_eq!(fields, Some(((2026, 11, 1), (2, 26, 40, 123))));
        assert!(utc(u64::MAX).is_none());
    }
}
