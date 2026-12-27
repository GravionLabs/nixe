//! What the tests of the workspace modules share.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::{Locations, Workspace};
use crate::test_dir::TestDir;

pub(super) const NONE: Locations = Locations {
    home: None,
    documents: None,
    onedrive: None,
    onedrive_candidates: Vec::new(),
    icloud: None,
    own: BTreeMap::new(),
};

pub(super) fn device(base: &Path) -> Locations {
    Locations {
        home: Some(base.join("home")),
        documents: Some(base.join("home/Documents")),
        ..Locations::default()
    }
}

pub(super) fn temp_dir(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-ws-{name}-"))
}

pub(super) fn write(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

/// Two roots that both have `Todo.md` and `Ideas.md`; `a` is a vault, `b` a plain folder.
/// The first element is the scratch directory of both roots.
pub(super) fn two_roots(name: &str) -> (TestDir, PathBuf, PathBuf, Workspace) {
    let base = temp_dir(name);
    let (a, b) = (base.join("alpha"), base.join("beta"));
    write(&a, ".obsidian/app.json", "{}");
    write(&a, "Todo.md", "alpha todo");
    write(&a, "sub/Ideas.md", "alpha ideas");
    write(&a, "OnlyA.md", "x");
    write(&b, "Todo.md", "beta todo");
    write(&b, "Ideas.md", "beta ideas");
    write(&b, "OnlyB.md", "x");
    let mut ws = Workspace::new("both").unwrap();
    ws.add_root(&a, &NONE).unwrap();
    ws.add_root(&b, &NONE).unwrap();
    (base, a, b, ws)
}
