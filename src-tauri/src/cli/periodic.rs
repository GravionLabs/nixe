//! `nixe daily`, `nixe weekly` and `nixe monthly`: the note of today, of this week or this month.

use std::io::Write;
use std::path::Path;

use super::{one_root, CliError, Parsed};
use crate::moment::Period;
use crate::{daily, periodic};

pub(super) fn run(
    command: &str,
    p: &Parsed,
    cwd: &Path,
    app_data: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    if !p.positional.is_empty() {
        return Err(CliError::Usage(format!("`{command}` takes no arguments")));
    }
    let root = one_root(command, p, cwd, app_data)?;
    let append = p.append.as_deref();
    let now = chrono::Local::now().fixed_offset();
    match command {
        "weekly" => periodic::run(&root, Period::Week, append, now, out),
        "monthly" => periodic::run(&root, Period::Month, append, now, out),
        _ => daily::run(&root, append, now, out),
    }
}
