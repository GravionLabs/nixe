//! Tables: which lines start one, and which ones go on with it. The rules are those of the reader
//! (`markdown-it`, rule `table`).

use std::sync::LazyLock;

use regex::Regex;

use super::containers::{Containers, Place};
use super::trim;

/// Whether the line at `place` in `containers` is the header of a table, with `following` as the
/// line below it.
pub(super) fn is_header(place: &Place, following: Option<&str>, containers: &Containers) -> bool {
    let content = place.content();
    let Some(following) = following.filter(|_| content.contains('|')) else {
        return false;
    };
    let (below, is_inside) = containers.walk(following);
    let item = containers.item(containers.quotes()).column;
    is_inside
        && (item..item + 4).contains(&below.column)
        && delimiters(below.content()) == Some(cells(content))
}

/// The number of cells in a row.
fn cells(content: &str) -> usize {
    let borders: Vec<usize> = borders(content).collect();
    // The borders at the start and the end of the row part no cells.
    let starts = borders.first() == Some(&0);
    let ends = borders.last().is_some_and(|at| at + 1 == content.len());
    (borders.len() + 1).saturating_sub(usize::from(starts) + usize::from(ends))
}

/// The places of the `|` that part the cells of a row: also in code, but none behind a backslash.
pub(in crate::vault::meta) fn borders(row: &str) -> impl Iterator<Item = usize> + '_ {
    let bars = row.match_indices('|').map(|(at, _)| at);
    bars.filter(|at| !row[..*at].ends_with('\\'))
}

/// Whether `content` starts a block of HTML that ends a table.
pub(in crate::vault::meta) fn is_html_block(content: &str) -> bool {
    static HTML: LazyLock<Regex> = LazyLock::new(|| {
        let names = "address|article|aside|base|basefont|blockquote|body|caption|center|col|\
            colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|\
            frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|\
            noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|\
            thead|title|tr|track|ul";
        Regex::new(&format!(
            r"^<(?:(?i:script|pre|style|textarea)(?:\s|>|$)|\?|![A-Za-z]|!\[CDATA\[|/?(?i:{names})(?:\s|/?>|$))"
        ))
        .expect("a valid pattern")
    });
    HTML.is_match(content)
}

/// The number of columns when `content` is the line below a header, such as `| --- | :-: |`.
fn delimiters(content: &str) -> Option<usize> {
    let mut chars = content.chars();
    let (first, second) = (chars.next()?, chars.next()?);
    // `- ` starts an item.
    if first == '-' && [' ', '\t'].contains(&second) {
        return None;
    }
    let parts: Vec<&str> = content.split('|').map(trim).collect();
    let last = parts.len() - 1;
    let mut columns = 0;
    for (n, part) in parts.iter().enumerate() {
        if part.is_empty() && (n == 0 || n == last) {
            continue;
        }
        let dashes = part.strip_prefix(':').unwrap_or(part);
        let dashes = dashes.strip_suffix(':').unwrap_or(dashes);
        if dashes.is_empty() || !dashes.bytes().all(|b| b == b'-') {
            return None;
        }
        columns += 1;
    }
    (columns > 0).then_some(columns)
}
