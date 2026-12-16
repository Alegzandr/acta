//! The recovery key (ADR 0018, amendment of 2026-12-15): 256 random bits
//! that Acta makes when the vault is created on Windows, shown once as 24
//! words of EFF's long list and never stored. It wraps the vault key as a
//! master password does (an age scrypt wrap, its passphrase the 24 words
//! joined by single spaces), at a lower work factor since it is high
//! entropy.
//!
//! The 24 words carry their own checksum: 24 words of 12.9 bits hold 310
//! bits, the key's 256 and 54 bits of SHA-256 over it, so a word typed
//! wrong is caught before any unwrap.

use std::collections::HashMap;
use std::sync::OnceLock;

use age::secrecy::SecretString;
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use crate::error::{Error, Result};

/// The number of words of a recovery key.
pub const RECOVERY_WORDS: usize = 24;

const WORDLIST: &str = include_str!("eff_large_wordlist.txt");
const BASE: u32 = 7776;
const KEY_BYTES: usize = 32;
const CHECK_BITS: u32 = 54;
/// 310 bits in ten 32-bit limbs, most significant first.
const LIMBS: usize = 10;

fn words() -> &'static [&'static str] {
    static WORDS: OnceLock<Vec<&'static str>> = OnceLock::new();
    WORDS.get_or_init(|| WORDLIST.lines().collect())
}

fn index_of(word: &str) -> Option<u16> {
    static INDEX: OnceLock<HashMap<&'static str, u16>> = OnceLock::new();
    INDEX
        .get_or_init(|| {
            words()
                .iter()
                .enumerate()
                .map(|(i, w)| (*w, i as u16))
                .collect()
        })
        .get(word)
        .copied()
}

/// A recovery key in memory. Wiped when dropped; its `Debug` shows
/// nothing.
pub struct RecoveryKey(Zeroizing<[u8; KEY_BYTES]>);

impl std::fmt::Debug for RecoveryKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RecoveryKey(..)")
    }
}

/// The first 54 bits of SHA-256 over the key, as a number.
fn checksum(key: &[u8; KEY_BYTES]) -> u64 {
    let mut h = Sha256::new();
    h.update(b"acta vault recovery v1");
    h.update(key);
    let d = h.finalize();
    let mut top = [0u8; 8];
    top.copy_from_slice(&d[..8]);
    u64::from_be_bytes(top) >> (64 - CHECK_BITS)
}

impl RecoveryKey {
    /// A new random key.
    pub fn generate() -> Result<RecoveryKey> {
        let mut key = Zeroizing::new([0u8; KEY_BYTES]);
        getrandom::fill(&mut key[..])
            .map_err(|_| Error::Io(std::io::Error::other("the system random source failed")))?;
        Ok(RecoveryKey(key))
    }

    /// The 24 words, in reading order. They are static strings of the
    /// list, so showing them copies no secret into a new allocation; the
    /// indices are wiped when the result is dropped.
    pub fn words(&self) -> RecoveryWords {
        // key || checksum as one 310-bit number, then base 7776.
        let mut n = Zeroizing::new([0u32; LIMBS]);
        // The key fills bits 54..310: shift it left by 54 into the limbs.
        let mut bits = Zeroizing::new([0u8; 40]);
        bits[40 - KEY_BYTES - 7..40 - 7].copy_from_slice(&self.0[..]);
        // 54 = 7 bytes minus 2 bits: place at byte offset, then shift right
        // by 2 bits over the whole buffer.
        let cs = checksum(&self.0) << 2;
        bits[33..40].copy_from_slice(&cs.to_be_bytes()[1..]);
        shift_right_2(&mut bits[..]);
        for (i, limb) in n.iter_mut().enumerate() {
            let b = &bits[i * 4..i * 4 + 4];
            *limb = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        }
        let mut out = Zeroizing::new([0u16; RECOVERY_WORDS]);
        for slot in out.iter_mut().rev() {
            *slot = div_small(&mut n[..], BASE) as u16;
        }
        RecoveryWords(out)
    }

    /// Reads 24 words (any case, separated by spaces, commas or line
    /// breaks).
    pub fn from_words(text: &str) -> std::result::Result<RecoveryKey, RecoveryError> {
        let tokens = tokens(text);
        let mut idx = Zeroizing::new(Vec::with_capacity(RECOVERY_WORDS));
        for t in &tokens {
            match index_of(t) {
                Some(i) => idx.push(i),
                None => return Err(RecoveryError::UnknownWord(t.to_string())),
            }
        }
        if idx.len() != RECOVERY_WORDS {
            return Err(RecoveryError::Count(idx.len()));
        }
        let mut n = Zeroizing::new([0u32; LIMBS]);
        for &d in idx.iter() {
            if mul_add_small(&mut n[..], BASE, d as u32) {
                return Err(RecoveryError::Invalid);
            }
        }
        // 310 bits at most: the top limb holds 310 - 288 = 22 bits.
        if n[0] >> 22 != 0 {
            return Err(RecoveryError::Invalid);
        }
        let mut bits = Zeroizing::new([0u8; 40]);
        for (i, limb) in n.iter().enumerate() {
            bits[i * 4..i * 4 + 4].copy_from_slice(&limb.to_be_bytes());
        }
        let mut cs_bytes = [0u8; 8];
        cs_bytes[1..].copy_from_slice(&bits[33..40]);
        shift_left_2(&mut bits[..]);
        let mut key = Zeroizing::new([0u8; KEY_BYTES]);
        key.copy_from_slice(&bits[40 - KEY_BYTES - 7..40 - 7]);
        let cs = u64::from_be_bytes(cs_bytes) & ((1 << CHECK_BITS) - 1);
        if cs != checksum(&key) {
            return Err(RecoveryError::Invalid);
        }
        Ok(RecoveryKey(key))
    }

    /// The passphrase of its age wrap: the words joined by single spaces.
    pub(crate) fn passphrase(&self) -> SecretString {
        let words = self.words();
        let mut text = String::with_capacity(RECOVERY_WORDS * 10);
        for (i, w) in words.iter().enumerate() {
            if i > 0 {
                text.push(' ');
            }
            text.push_str(w);
        }
        SecretString::from(text)
    }
}

/// The 24 words of a key, as indices into the list.
pub struct RecoveryWords(Zeroizing<[u16; RECOVERY_WORDS]>);

impl RecoveryWords {
    pub fn iter(&self) -> impl Iterator<Item = &'static str> + '_ {
        self.0.iter().map(|&i| words()[i as usize])
    }

    /// The text of "Save as file...": a heading line, the date, then each
    /// word as `N. word`, one per line.
    pub fn file_text(&self, heading: &str, date: &str) -> Zeroizing<String> {
        use std::fmt::Write as _;
        // Sized once ("NN. " and the longest word of the list, 9, each
        // line), so the buffer never reallocates and leaves a copy behind;
        // written in place, with no temporary string per word.
        let mut out = Zeroizing::new(String::with_capacity(
            heading.len() + date.len() + 3 + RECOVERY_WORDS * (4 + 9 + 1),
        ));
        let _ = write!(out, "{heading}\n{date}\n\n");
        for (i, w) in self.iter().enumerate() {
            let _ = writeln!(out, "{}. {w}", i + 1);
        }
        out
    }
}

impl std::fmt::Debug for RecoveryWords {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RecoveryWords(..)")
    }
}

/// Why 24 words are not a recovery key.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RecoveryError {
    /// A word that is not in the list.
    UnknownWord(String),
    /// Not 24 words.
    Count(usize),
    /// 24 known words whose checksum fails.
    Invalid,
}

/// What the recovery-key input says under itself while it is typed
/// (components-vault.md, Recovery-key form).
#[derive(Debug, PartialEq, Eq)]
pub enum RecoveryInput {
    /// "17 of 24 words".
    Typing(usize),
    /// A finished word that is not in the list.
    UnknownWord(String),
    /// 24 (or more) known words that are not a key.
    Invalid,
    /// A key: the Unlock button is enabled.
    Valid,
}

/// The state of the input: a word counts as finished once a separator
/// follows it, so the word being typed is never called unknown.
pub fn check_recovery_input(text: &str) -> RecoveryInput {
    let text = lines_form(text).unwrap_or_else(|| Zeroizing::new(text.to_owned()));
    let tokens = tokens(&text);
    let ends_open = !text.ends_with(|c: char| c.is_whitespace() || c == ',');
    for (i, t) in tokens.iter().enumerate() {
        let last = i + 1 == tokens.len();
        if index_of(t).is_none() && !(last && ends_open && tokens.len() < RECOVERY_WORDS) {
            return RecoveryInput::UnknownWord(t.to_string());
        }
    }
    if tokens.len() < RECOVERY_WORDS {
        return RecoveryInput::Typing(tokens.len());
    }
    match RecoveryKey::from_words(&text) {
        Ok(_) => RecoveryInput::Valid,
        Err(RecoveryError::UnknownWord(w)) => RecoveryInput::UnknownWord(w),
        Err(_) => RecoveryInput::Invalid,
    }
}

/// Reads typed or pasted text as a key: the `N. word` lines of a saved
/// file or a pasted copy of one when there are any, else every word.
pub fn parse_recovery_input(text: &str) -> std::result::Result<RecoveryKey, RecoveryError> {
    match lines_form(text) {
        Some(words) => RecoveryKey::from_words(&words),
        None => RecoveryKey::from_words(text),
    }
}

/// The words of the `N. word` lines, placed by their number, joined by
/// spaces; `None` when the text has no such line. A file with lines but
/// not 24 of them gives the words it has (the input then says what is
/// wrong).
pub fn lines_form(text: &str) -> Option<Zeroizing<String>> {
    let mut placed: Vec<Option<String>> = vec![None; RECOVERY_WORDS];
    let mut any = false;
    for line in text.lines() {
        let line = line.trim();
        let Some((num, word)) = line.split_once('.') else {
            continue;
        };
        let Ok(num) = num.trim().parse::<usize>() else {
            continue;
        };
        let word = word.trim();
        if word.is_empty() || word.contains(char::is_whitespace) || num == 0 {
            continue;
        }
        any = true;
        if num <= RECOVERY_WORDS {
            placed[num - 1] = Some(word.to_lowercase());
        }
    }
    if !any {
        return None;
    }
    let mut out = Zeroizing::new(String::new());
    for w in placed.iter_mut().flatten() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(w);
        w.zeroize();
    }
    Some(out)
}

/// Whether a saved file holds a key's 24 `N. word` lines.
pub fn file_holds_key(text: &str) -> bool {
    lines_form(text).is_some_and(|w| tokens(&w).len() == RECOVERY_WORDS)
}

fn tokens(text: &str) -> Vec<Zeroizing<String>> {
    text.split(|c: char| c.is_whitespace() || c == ',')
        .filter(|t| !t.is_empty())
        .map(|t| Zeroizing::new(t.to_lowercase()))
        .collect()
}

/// `n = n * m + add` over big-endian limbs; whether it overflowed.
fn mul_add_small(n: &mut [u32], m: u32, add: u32) -> bool {
    let mut carry = add as u64;
    for limb in n.iter_mut().rev() {
        let v = *limb as u64 * m as u64 + carry;
        *limb = v as u32;
        carry = v >> 32;
    }
    carry != 0
}

/// `n /= d` over big-endian limbs; the remainder.
fn div_small(n: &mut [u32], d: u32) -> u32 {
    let mut rem = 0u64;
    for limb in n.iter_mut() {
        let v = (rem << 32) | *limb as u64;
        *limb = (v / d as u64) as u32;
        rem = v % d as u64;
    }
    rem as u32
}

fn shift_right_2(b: &mut [u8]) {
    let mut carry = 0u8;
    for byte in b.iter_mut() {
        let next = *byte & 0b11;
        *byte = (*byte >> 2) | (carry << 6);
        carry = next;
    }
}

fn shift_left_2(b: &mut [u8]) {
    let mut carry = 0u8;
    for byte in b.iter_mut().rev() {
        let next = *byte >> 6;
        *byte = (*byte << 2) | carry;
        carry = next;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_of(key: &RecoveryKey) -> String {
        key.words().iter().collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn words_round_trip() {
        for _ in 0..50 {
            let key = RecoveryKey::generate().unwrap();
            let text = text_of(&key);
            assert_eq!(text.split(' ').count(), RECOVERY_WORDS);
            let back = RecoveryKey::from_words(&text).unwrap();
            assert_eq!(&back.0[..], &key.0[..]);
        }
    }

    #[test]
    fn extreme_keys_round_trip() {
        for fill in [0u8, 0xff, 0x80, 0x01] {
            let key = RecoveryKey(Zeroizing::new([fill; KEY_BYTES]));
            let back = RecoveryKey::from_words(&text_of(&key)).unwrap();
            assert_eq!(&back.0[..], &key.0[..]);
        }
    }

    #[test]
    fn case_commas_and_line_breaks_are_accepted() {
        let key = RecoveryKey::generate().unwrap();
        let text = text_of(&key).to_uppercase().replace(' ', ",\n ");
        assert!(RecoveryKey::from_words(&text).is_ok());
    }

    #[test]
    fn one_word_changed_fails_the_checksum() {
        let key = RecoveryKey::generate().unwrap();
        let mut words: Vec<&str> = key.words().iter().collect();
        words[5] = if words[5] == "abacus" {
            "zoom"
        } else {
            "abacus"
        };
        assert_eq!(
            RecoveryKey::from_words(&words.join(" ")).unwrap_err(),
            RecoveryError::Invalid
        );
    }

    #[test]
    fn the_input_line_states() {
        assert_eq!(check_recovery_input(""), RecoveryInput::Typing(0));
        assert_eq!(check_recovery_input("cob"), RecoveryInput::Typing(1));
        assert_eq!(
            check_recovery_input("unpavd "),
            RecoveryInput::UnknownWord("unpavd".into())
        );
        assert_eq!(
            check_recovery_input("unpavd abacus"),
            RecoveryInput::UnknownWord("unpavd".into())
        );
        let key = RecoveryKey::generate().unwrap();
        assert_eq!(check_recovery_input(&text_of(&key)), RecoveryInput::Valid);
        let all_abacus = vec!["abacus"; 24].join(" ");
        assert_ne!(check_recovery_input(&all_abacus), RecoveryInput::Valid);
    }

    #[test]
    fn a_saved_file_is_read_by_its_numbered_lines() {
        let key = RecoveryKey::generate().unwrap();
        let file = key
            .words()
            .file_text("Acta vault recovery key", "16 Dec 2026");
        assert!(file.starts_with("Acta vault recovery key\n16 Dec 2026\n\n1. "));
        // Never reallocated: the capacity it was made with.
        assert_eq!(file.capacity(), 23 + 11 + 3 + RECOVERY_WORDS * 14);
        assert!(file_holds_key(&file));
        let back = parse_recovery_input(&file).unwrap();
        assert_eq!(&back.0[..], &key.0[..]);
        assert_eq!(check_recovery_input(&file), RecoveryInput::Valid);
        assert!(!file_holds_key("Acta vault recovery key\n1. abacus\n"));
        assert!(!file_holds_key("nothing here"));
    }

    #[test]
    fn debug_shows_nothing() {
        let key = RecoveryKey::generate().unwrap();
        let first = key.words().iter().next().unwrap();
        let shown = format!("{key:?} {:?}", key.words());
        assert!(!shown.contains(first));
    }
}
