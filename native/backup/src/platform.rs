//! The Windows calls: the [`Platform`] port and [`WindowsPlatform`] over `windows-sys`
//! (S9 R8, R37). The one module of the crate allowed raw Win32 calls. An error is the
//! `GetLastError` code of the failed call.
#![allow(unsafe_code)]

use std::fs::File;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::AsRawHandle;
use std::path::Path;
use windows_sys::Win32::Foundation::GetLastError;
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, GetDiskFreeSpaceExW, GetFileInformationByHandle,
};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetPriorityClass, GetProcessInformation, IDLE_PRIORITY_CLASS,
    MEMORY_PRIORITY_INFORMATION, PROCESS_MODE_BACKGROUND_BEGIN, ProcessMemoryPriority,
    SetPriorityClass,
};

/// The process and volume calls the program makes.
pub trait Platform {
    /// Sets this process's CPU class to `IDLE_PRIORITY_CLASS`.
    fn set_idle_class(&self) -> Result<(), u32>;
    /// Enters background mode (`PROCESS_MODE_BACKGROUND_BEGIN`): lower I/O and memory priority.
    fn begin_background(&self) -> Result<(), u32>;
    /// This process's CPU class, read back (`GetPriorityClass`).
    fn priority_class(&self) -> Result<u32, u32>;
    /// This process's memory priority, read back (`ProcessMemoryPriority`).
    fn memory_priority(&self) -> Result<u32, u32>;
    /// Free bytes available to this process on the volume of `dir` (`GetDiskFreeSpaceExW`).
    fn free_bytes(&self, dir: &Path) -> Result<u64, u32>;
}

/// The real Windows calls.
#[derive(Debug, Clone, Copy, Default)]
pub struct WindowsPlatform;

/// The last error code of the calling thread.
fn last_error() -> u32 {
    // SAFETY: GetLastError reads a thread-local value and takes no arguments.
    unsafe { GetLastError() }
}

/// Answers `Ok` when a Win32 BOOL call returned non-zero, else its last error.
fn check(returned: i32) -> Result<(), u32> {
    if returned == 0 {
        Err(last_error())
    } else {
        Ok(())
    }
}

/// The volume serial number and file index of the open `file` (`GetFileInformationByHandle`):
/// one pair per file or folder, whatever path or alias opened it.
pub fn file_identity(file: &File) -> Result<(u32, u64), u32> {
    // SAFETY: BY_HANDLE_FILE_INFORMATION is plain integers and FILETIMEs, valid when all zero.
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    // SAFETY: the handle belongs to `file`, alive for the call, and `info` is a live struct of
    // the layout the call writes.
    check(unsafe { GetFileInformationByHandle(file.as_raw_handle(), &raw mut info) })?;
    let index = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
    Ok((info.dwVolumeSerialNumber, index))
}

fn set_class(class: u32) -> Result<(), u32> {
    // SAFETY: GetCurrentProcess returns a pseudo handle that needs no closing and is always valid.
    let process = unsafe { GetCurrentProcess() };
    // SAFETY: `process` is the current process's pseudo handle, and `class` is a documented value.
    check(unsafe { SetPriorityClass(process, class) })
}

impl Platform for WindowsPlatform {
    fn set_idle_class(&self) -> Result<(), u32> {
        set_class(IDLE_PRIORITY_CLASS)
    }

    fn begin_background(&self) -> Result<(), u32> {
        set_class(PROCESS_MODE_BACKGROUND_BEGIN)
    }

    fn priority_class(&self) -> Result<u32, u32> {
        // SAFETY: GetCurrentProcess returns a pseudo handle that needs no closing and is always valid.
        let process = unsafe { GetCurrentProcess() };
        // SAFETY: `process` is a valid handle with PROCESS_QUERY_INFORMATION (the pseudo handle has all rights).
        let class = unsafe { GetPriorityClass(process) };
        if class == 0 {
            Err(last_error())
        } else {
            Ok(class)
        }
    }

    fn memory_priority(&self) -> Result<u32, u32> {
        // A 4-byte struct: the cast cannot truncate.
        const SIZE: u32 = size_of::<MEMORY_PRIORITY_INFORMATION>() as u32;
        let mut info = MEMORY_PRIORITY_INFORMATION { MemoryPriority: 0 };
        // SAFETY: GetCurrentProcess returns a pseudo handle that needs no closing and is always valid.
        let process = unsafe { GetCurrentProcess() };
        // SAFETY: `info` is a live MEMORY_PRIORITY_INFORMATION and SIZE is its exact size, the
        // layout ProcessMemoryPriority writes.
        check(unsafe {
            GetProcessInformation(process, ProcessMemoryPriority, (&raw mut info).cast(), SIZE)
        })?;
        Ok(info.MemoryPriority)
    }

    fn free_bytes(&self, dir: &Path) -> Result<u64, u32> {
        let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut free = 0u64;
        // SAFETY: `wide` is a NUL-terminated UTF-16 path alive for the call, `free` a live u64, and
        // the two other outputs are optional (null).
        check(unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &raw mut free,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        })?;
        Ok(free)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;

    // Only the read calls run here: a set call would lower the test process itself.
    #[test]
    fn the_read_calls_answer_for_this_process_and_a_missing_folder_answers_its_error_code()
    -> Result<(), Box<dyn Error>> {
        let platform = WindowsPlatform;
        assert!(matches!(platform.priority_class(), Ok(class) if class > 0));
        assert!(matches!(platform.memory_priority(), Ok(priority) if priority <= 5));
        let dir = tempfile::tempdir()?;
        assert!(matches!(platform.free_bytes(dir.path()), Ok(free) if free > 0));
        // ERROR_PATH_NOT_FOUND.
        assert_eq!(
            platform.free_bytes(&dir.path().join("absent").join("x")),
            Err(3)
        );
        Ok(())
    }
}
