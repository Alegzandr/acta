//! The password generator (ADR 0018, 3; components-vault.md, Generator):
//! characters from chosen sets, or words of EFF's long list (7,776 words,
//! 12.9 bits each; CC BY 3.0 US, notice in scripts/licenses/third-party).
//! Randomness from the OS, uniform by rejection. The options are settings
//! (preferences.json `vault_generator`); a value is never kept.

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use super::SecretValue;
use crate::error::{Error, Result};

pub const LENGTH_MIN: usize = 8;
pub const LENGTH_MAX: usize = 128;
pub const LENGTH_DEFAULT: usize = 24;
pub const WORDS_MIN: usize = 3;
pub const WORDS_MAX: usize = 12;
pub const WORDS_DEFAULT: usize = 6;

const UPPER: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER: &str = "abcdefghijklmnopqrstuvwxyz";
const DIGITS: &str = "0123456789";
/// No quote, backslash, backtick or space: a generated password pastes
/// into a shell or a config file as it is.
const SYMBOLS: &str = "!#$%&()*+,-./:;<=>?@[]^_{|}~";

const WORDLIST: &str = include_str!("eff_large_wordlist.txt");
const WORDLIST_LEN: usize = 7776;

/// The character sets of the "Characters" mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CharSets {
    pub upper: bool,
    pub lower: bool,
    pub digits: bool,
    pub symbols: bool,
}

impl Default for CharSets {
    fn default() -> Self {
        CharSets {
            upper: true,
            lower: true,
            digits: true,
            symbols: true,
        }
    }
}

impl CharSets {
    fn chosen(self) -> Vec<&'static str> {
        [
            (self.upper, UPPER),
            (self.lower, LOWER),
            (self.digits, DIGITS),
            (self.symbols, SYMBOLS),
        ]
        .into_iter()
        .filter(|(on, _)| *on)
        .map(|(_, set)| set)
        .collect()
    }
}

/// Between the words of a passphrase.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Separator {
    #[default]
    Hyphen,
    Dot,
    Space,
}

impl Separator {
    fn text(self) -> &'static str {
        match self {
            Separator::Hyphen => "-",
            Separator::Dot => ".",
            Separator::Space => " ",
        }
    }
}

/// The generator's options.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "mode")]
pub enum Generator {
    Chars { length: usize, sets: CharSets },
    Words { words: usize, separator: Separator },
}

impl Default for Generator {
    fn default() -> Self {
        Generator::Chars {
            length: LENGTH_DEFAULT,
            sets: CharSets::default(),
        }
    }
}

/// The strength line of the preview.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum GenStrength {
    Weak,
    Fair,
    Strong,
}

/// "Weak" under 60 bits, "Fair" under 80, "Strong" from 80.
pub fn gen_strength(bits: f64) -> GenStrength {
    if bits < 60.0 {
        GenStrength::Weak
    } else if bits < 80.0 {
        GenStrength::Fair
    } else {
        GenStrength::Strong
    }
}

impl Generator {
    /// Within the allowed ranges, with at least one set chosen (lower
    /// case when none is).
    pub fn clamped(self) -> Generator {
        match self {
            Generator::Chars { length, mut sets } => {
                if sets.chosen().is_empty() {
                    sets.lower = true;
                }
                Generator::Chars {
                    length: length.clamp(LENGTH_MIN, LENGTH_MAX),
                    sets,
                }
            }
            Generator::Words { words, separator } => Generator::Words {
                words: words.clamp(WORDS_MIN, WORDS_MAX),
                separator,
            },
        }
    }

    /// The entropy of a value, in bits.
    pub fn bits(&self) -> f64 {
        match self.clamped() {
            Generator::Chars { length, sets } => {
                let pool: usize = sets.chosen().iter().map(|s| s.len()).sum();
                length as f64 * (pool as f64).log2()
            }
            Generator::Words { words, .. } => words as f64 * (WORDLIST_LEN as f64).log2(),
        }
    }

    /// A new value. In "Characters", every chosen set appears at least
    /// once.
    pub fn generate(&self) -> Result<SecretValue> {
        match self.clamped() {
            Generator::Chars { length, sets } => {
                let chosen = sets.chosen();
                let pool: Vec<char> = chosen.iter().flat_map(|s| s.chars()).collect();
                loop {
                    let mut out = Zeroizing::new(String::with_capacity(length));
                    for _ in 0..length {
                        out.push(pool[below(pool.len())?]);
                    }
                    if chosen
                        .iter()
                        .all(|set| out.chars().any(|c| set.contains(c)))
                    {
                        return Ok(SecretValue::new(std::mem::take(&mut *out)));
                    }
                }
            }
            Generator::Words { words, separator } => {
                let mut out = Zeroizing::new(String::with_capacity(words * 10));
                for i in 0..words {
                    if i > 0 {
                        out.push_str(separator.text());
                    }
                    let word = WORDLIST
                        .lines()
                        .nth(below(WORDLIST_LEN)?)
                        .expect("the list has 7,776 lines");
                    out.push_str(word);
                }
                Ok(SecretValue::new(std::mem::take(&mut *out)))
            }
        }
    }
}

/// A uniform number in `0..n`, from the OS random source.
fn below(n: usize) -> Result<usize> {
    let n = n as u64;
    let zone = u64::MAX - u64::MAX % n;
    loop {
        let mut b = [0u8; 8];
        getrandom::fill(&mut b)
            .map_err(|_| Error::Io(std::io::Error::other("the system random source failed")))?;
        let v = u64::from_le_bytes(b);
        if v < zone {
            return Ok((v % n) as usize);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_word_list_is_eff_s_long_list() {
        let words: Vec<&str> = WORDLIST.lines().collect();
        assert_eq!(words.len(), WORDLIST_LEN);
        assert_eq!(words[0], "abacus");
        assert_eq!(words[WORDLIST_LEN - 1], "zoom");
        let mut sorted = words.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), WORDLIST_LEN);
        assert!(
            words
                .iter()
                .all(|w| !w.is_empty() && w.chars().all(|c| c.is_ascii_lowercase() || c == '-'))
        );
    }

    #[test]
    fn characters_use_the_chosen_sets_all_of_them() {
        let g = Generator::Chars {
            length: 8,
            sets: CharSets {
                upper: false,
                lower: true,
                digits: true,
                symbols: false,
            },
        };
        for _ in 0..200 {
            let v = g.generate().unwrap();
            assert_eq!(v.expose().chars().count(), 8);
            assert!(
                v.expose()
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            );
            assert!(v.expose().chars().any(|c| c.is_ascii_digit()));
            assert!(v.expose().chars().any(|c| c.is_ascii_lowercase()));
        }
        let all = Generator::default().generate().unwrap();
        assert_eq!(all.expose().len(), LENGTH_DEFAULT);
        assert!(all.expose().chars().any(|c| SYMBOLS.contains(c)));
        assert_ne!(
            all.expose(),
            Generator::default().generate().unwrap().expose()
        );
    }

    #[test]
    fn words_are_joined_by_the_separator() {
        let g = Generator::Words {
            words: 5,
            separator: Separator::Dot,
        };
        let v = g.generate().unwrap();
        let words: Vec<&str> = v.expose().split('.').collect();
        assert_eq!(words.len(), 5);
        assert!(words.iter().all(|w| WORDLIST.lines().any(|l| l == *w)));
        let spaced = Generator::Words {
            words: 3,
            separator: Separator::Space,
        }
        .generate()
        .unwrap();
        assert_eq!(spaced.expose().split(' ').count(), 3);
    }

    #[test]
    fn options_are_clamped() {
        let g = Generator::Chars {
            length: 2,
            sets: CharSets {
                upper: false,
                lower: false,
                digits: false,
                symbols: false,
            },
        };
        let v = g.generate().unwrap();
        assert_eq!(v.expose().len(), LENGTH_MIN);
        assert!(v.expose().chars().all(|c| c.is_ascii_lowercase()));
        let long = Generator::Chars {
            length: 1000,
            sets: CharSets::default(),
        };
        assert_eq!(long.generate().unwrap().expose().len(), LENGTH_MAX);
        let few = Generator::Words {
            words: 99,
            separator: Separator::Hyphen,
        };
        // Some words hold a hyphen themselves.
        assert!(few.generate().unwrap().expose().split('-').count() >= WORDS_MAX);
    }

    #[test]
    fn strength_from_bits() {
        // 24 characters of 90: about 156 bits.
        let bits = Generator::default().bits();
        assert!((bits - 24.0 * 90f64.log2()).abs() < 1e-9);
        assert_eq!(gen_strength(bits), GenStrength::Strong);
        let words = Generator::Words {
            words: 6,
            separator: Separator::Hyphen,
        };
        assert!((words.bits() - 77.55).abs() < 0.01);
        assert_eq!(gen_strength(words.bits()), GenStrength::Fair);
        assert_eq!(gen_strength(59.9), GenStrength::Weak);
        assert_eq!(gen_strength(80.0), GenStrength::Strong);
    }

    #[test]
    fn options_serialise_for_preferences() {
        let g = Generator::Words {
            words: 6,
            separator: Separator::Space,
        };
        let json = serde_json::to_string(&g).unwrap();
        assert_eq!(json, r#"{"mode":"words","words":6,"separator":"space"}"#);
        assert_eq!(serde_json::from_str::<Generator>(&json).unwrap(), g);
    }
}
