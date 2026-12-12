//! A backup written by an earlier Acta still opens (ADR 0006: an older
//! format is always importable by a newer Acta). `data/alexandre-0.7.0.acta-backup`
//! was made by Acta 0.7.0 with `age` 0.11.5, at the production work factor
//! (scrypt N = 2^18), passphrase "correct horse battery", payload version 6:
//! a project, a topic, a note and one attached file. It is never
//! rewritten: a change of the container or the payload code that cannot read
//! it any more fails here, not on a user's backup.

use acta_core::keys::MemoryKeyStore;
use acta_core::store::{ExportFile, Passphrase};
use acta_core::{Error, Store, StoreConfig};
use base64::Engine as _;
use std::path::PathBuf;

const PASSPHRASE: &str = "correct horse battery";
/// The attached file's content.
const CONTENT: &[u8] = b"Boxwood, 40 plants, 30 cm apart.\n";

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/alexandre-0.7.0.acta-backup")
}

#[test]
fn a_backup_from_acta_0_7_opens_and_imports() {
    let path = fixture();
    let bytes = std::fs::read(&path).unwrap();
    assert!(bytes.starts_with(b"age-encryption.org/v1\n-> scrypt "));
    assert!(acta_core::store::is_backup(&path).unwrap());

    let file = ExportFile::read_backup(&path, &Passphrase::new(PASSPHRASE.into())).unwrap();
    // The payload version Acta 0.7.0 wrote.
    assert_eq!(file.version, 6);
    assert_eq!(file.projects.len(), 1);
    assert_eq!(file.projects[0].title, "Alexandre's garden");
    assert_eq!(file.topics.len(), 1);
    assert_eq!(file.notes.len(), 1);
    assert_eq!(file.notes[0].text, "Order 40 plants");
    assert_eq!(file.blobs.len(), 1);
    let blob = base64::engine::general_purpose::STANDARD
        .decode(file.blobs[0].content.as_deref().unwrap())
        .unwrap();
    assert_eq!(blob, CONTENT);
    assert_eq!(file.attachments.len(), 1);

    let tmp = tempfile::tempdir().unwrap();
    let keys = MemoryKeyStore::new();
    let config = StoreConfig {
        data_dir: tmp.path().join("data"),
        keys: keys.stores(),
    };
    let mut store = Store::open(&config).unwrap();
    let report = store.import(&file, false).unwrap();
    assert_eq!(report.projects.created, 1);
    assert_eq!(report.topics.created, 1);
    assert_eq!(report.notes.created, 1);
    assert_eq!(report.attachments.created, 1);

    let totals = store.attachment_totals(None).unwrap();
    assert_eq!((totals.files, totals.bytes), (1, CONTENT.len() as i64));
}

#[test]
fn an_old_backup_asking_for_more_work_than_the_cap_is_refused() {
    // The fixture with its scrypt work factor rewritten from 18 to 21, one
    // above the cap (2^20): refused from the header, before scrypt runs.
    let bytes = std::fs::read(fixture()).unwrap();
    let stanza = b"\n-> scrypt ";
    let start = bytes
        .windows(stanza.len())
        .position(|w| w == stanza)
        .unwrap()
        + 1;
    let end = start + bytes[start..].iter().position(|&b| b == b'\n').unwrap();
    assert!(bytes[start..end].ends_with(b" 18"));
    let mut forged = bytes[..end - 2].to_vec();
    forged.extend_from_slice(b"21");
    forged.extend_from_slice(&bytes[end..]);
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("hostile.acta-backup");
    std::fs::write(&path, forged).unwrap();
    let started = std::time::Instant::now();
    match ExportFile::read_backup(&path, &Passphrase::new(PASSPHRASE.into())) {
        Err(Error::Invalid(m)) => assert_eq!(m, "this is not an Acta backup"),
        other => panic!("{other:?}"),
    }
    assert!(started.elapsed() < std::time::Duration::from_secs(5));
}

#[test]
fn the_wrong_passphrase_is_refused_on_an_old_backup() {
    assert!(matches!(
        ExportFile::read_backup(&fixture(), &Passphrase::new("correct horse batterY".into())),
        Err(Error::WrongPassphrase)
    ));
}
