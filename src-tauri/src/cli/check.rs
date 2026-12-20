//! `nixe check`: the health report of one vault on the command line (`docs/cli.md`).

use std::io::Write;
use std::path::Path;

use super::{one_root, CliError, Parsed};
use crate::index::{self, scan};
use crate::moment::DailyPattern;

/// `nixe check`: prints the health report; fails (exit 1) when a link, its heading or its block
/// is missing, or a web link is dead.
pub(super) fn run(
    p: &Parsed,
    cwd: &Path,
    app_data: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    let root = one_root("check", p, cwd, app_data)?;
    let mut conn = index::open(&index::index_path(app_data, &root))?;
    scan(&mut conn, &root, |_| {})?;
    let report = index::health::report(&conn, &p.exclude, &DailyPattern::of_vault(&root))?;
    // Opt-in: the only part of `check` that uses the network.
    let dead = if p.links {
        let notes = index::health::link_notes(&conn, &p.exclude)?;
        Some(
            crate::links::dead::check(
                &notes,
                &crate::links::dead::cache_path(app_data, &root),
                p.force,
                &crate::links::dead::Settings::default(),
                chrono::Local::now().fixed_offset(),
            )
            .map_err(CliError::Failed)?,
        )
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
    let found: Vec<String> = [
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
