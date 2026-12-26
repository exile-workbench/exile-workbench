//! Hashing: the [`Hasher`] port with sha2 behind it (S9 R42).
use sha2::{Digest, Sha256};

/// A running hash fed in chunks.
pub trait Hasher {
    /// Feeds the next bytes.
    fn update(&mut self, bytes: &[u8]);
    /// Ends the hash and answers it as lower-case hex.
    fn hex(self) -> String;
}

/// sha256 over the `sha2` crate.
#[derive(Debug, Clone, Default)]
pub struct Sha256Hasher {
    inner: Sha256,
}

impl Sha256Hasher {
    /// An empty sha256.
    pub fn new() -> Self {
        Self::default()
    }
}

impl Hasher for Sha256Hasher {
    fn update(&mut self, bytes: &[u8]) {
        self.inner.update(bytes);
    }

    fn hex(self) -> String {
        const DIGITS: &[u8; 16] = b"0123456789abcdef";
        let digest = self.inner.finalize();
        let mut out = String::with_capacity(2 * digest.len());
        for byte in digest.iter() {
            out.push(char::from(DIGITS[usize::from(byte >> 4)]));
            out.push(char::from(DIGITS[usize::from(byte & 0x0f)]));
        }
        out
    }
}

/// The sha256 of `bytes` as lower-case hex.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256Hasher::new();
    hasher.update(bytes);
    hasher.hex()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    #[test]
    fn sha256_of_abc_is_the_fips_vector_in_one_update_or_in_pieces() {
        assert_eq!(sha256_hex(b"abc"), ABC);
        let mut hasher = Sha256Hasher::new();
        hasher.update(b"a");
        hasher.update(b"");
        hasher.update(b"bc");
        assert_eq!(hasher.hex(), ABC);
    }
}
