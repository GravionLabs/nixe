//! `nixe check`: the health report of one vault on the command line (`docs/cli.md`).

use std::io::Write;
use std::path::Path;

use super::{one_root, CliError, Parsed};
use crate::index::{self, scan};
use crate::links::dead::{self, DeadLink, LinkNote};
use crate::moment::DailyPattern;

/// `nixe check`: prints the health report; fails (exit 1) when a link, its heading or its block
/// is missing, or a web link is dead or the web links could not be checked.
pub(super) fn run(
    p: &Parsed,
    cwd: &Path,
    app_data: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    if !p.positional.is_empty() {
        return Err(CliError::Usage("`check` takes no arguments".into()));
    }
    if p.force && !p.links {
        return Err(CliError::Usage("`--force` needs `--links`".into()));
    }
    run_with(p, cwd, app_data, out, |notes, cache, force| {
        dead::check(
            notes,
            cache,
            force,
            &dead::Settings::default(),
            chrono::Local::now().fixed_offset(),
        )
    })
}

/// [`run`] with the dead link check injected.
fn run_with(
    p: &Parsed,
    cwd: &Path,
    app_data: &Path,
    out: &mut dyn Write,
    check_links: impl FnOnce(&[LinkNote], &Path, bool) -> Result<Vec<DeadLink>, String>,
) -> Result<(), CliError> {
    let root = one_root("check", p, cwd, app_data)?;
    let mut conn = index::open(&index::index_path(app_data, &root))?;
    scan(&mut conn, &root, |_| {})?;
    let report = index::health::report(&conn, &p.exclude, &DailyPattern::of_vault(&root))?;
    // Opt-in: the only part of `check` that uses the network.
    let mut offline = false;
    let dead = if p.links {
        let notes = index::health::link_notes(&conn, &p.exclude)?;
        match check_links(&notes, &dead::cache_path(app_data, &root), p.force) {
            Ok(dead) => Some(dead),
            // The report of the vault is still worth printing.
            Err(e) if e == dead::OFFLINE => {
                offline = true;
                None
            }
            Err(e) => return Err(CliError::Failed(e)),
        }
    } else {
        None
    };
    let text = if p.json {
        let mut value =
            serde_json::to_value(&report).map_err(|e| CliError::Failed(e.to_string()))?;
        if let (Some(dead), Some(map)) = (&dead, value.as_object_mut()) {
            map.insert(
                "deadLinks".into(),
                serde_json::to_value(dead).map_err(|e| CliError::Failed(e.to_string()))?,
            );
        }
        let mut s =
            serde_json::to_string_pretty(&value).map_err(|e| CliError::Failed(e.to_string()))?;
        s.push('\n');
        s
    } else {
        let mut s = health_text(&report);
        if let Some(dead) = &dead {
            s.push_str(&format!("Dead links ({})\n", dead.len()));
            for d in dead {
                s.push_str(&format!("  {}  {}  ({})", d.source, d.url, d.reason));
                if let Some(snap) = &d.snapshot {
                    s.push_str(&format!("  archive: {snap}"));
                }
                s.push('\n');
            }
        }
        s
    };
    out.write_all(text.as_bytes())
        .map_err(|e| CliError::Failed(e.to_string()))?;
    let mut found: Vec<String> = [
        (report.broken_links.len(), "broken link(s)"),
        (
            report.missing_anchors.len(),
            "missing heading(s) or block(s)",
        ),
        (dead.map_or(0, |d| d.len()), "dead link(s)"),
    ]
    .into_iter()
    .filter(|(count, _)| *count > 0)
    .map(|(count, what)| format!("{count} {what}"))
    .collect();
    if offline {
        found.push(dead::OFFLINE.to_string());
    }
    if found.is_empty() {
        Ok(())
    } else {
        Err(CliError::Failed(found.join(", ")))
    }
}

fn health_text(r: &index::health::HealthReport) -> String {
    let mut s = format!("Broken links ({})\n", r.broken_links.len());
    for l in &r.broken_links {
        s.push_str(&format!("  {}:{}  {}\n", l.source, l.line, l.context));
    }
    s.push_str(&format!(
        "Missing headings and blocks ({})\n",
        r.missing_anchors.len()
    ));
    for l in &r.missing_anchors {
        s.push_str(&format!("  {}:{}  {}\n", l.source, l.line, l.context));
    }
    s.push_str(&format!("Orphan notes ({})\n", r.orphans.len()));
    for n in &r.orphans {
        s.push_str(&format!("  {}\n", n.path));
    }
    s.push_str(&format!("Duplicate basenames ({})\n", r.duplicates.len()));
    for d in &r.duplicates {
        s.push_str(&format!("  {}: {}\n", d.name, d.paths.join(", ")));
    }
    s.push_str(&format!(
        "Unused attachments ({})\n",
        r.unused_attachments.len()
    ));
    for a in &r.unused_attachments {
        s.push_str(&format!("  {a}\n"));
    }
    s.push_str(&format!(
        "Large attachments ({})\n",
        r.large_attachments.len()
    ));
    for a in &r.large_attachments {
        s.push_str(&format!(
            "  {}  {:.1} MB\n",
            a.path,
            a.size as f64 / 1_048_576.0
        ));
    }
    s
}

#[cfg(test)]
mod tests;
