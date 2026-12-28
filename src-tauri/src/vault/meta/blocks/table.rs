//! Tables: which lines start one, and which ones go on with it. The rules are those of the reader
//! (`markdown-it`, rule `table`).

use std::sync::LazyLock;

use regex::Regex;

use super::{markers, trim, Markers};

/// The table that a line belongs to.
#[derive(Clone, Copy)]
pub(super) struct Table {
    /// The number of its quotes.
    pub quotes: usize,
    /// The column of the item around it.
    pub item: usize,
    /// The next line is the one below the header.
    pub at_delimiter: bool,
}

impl Table {
    /// Whether a line with these `markers` stands in the same quotes and items as the table.
    pub fn holds(&self, markers: &Markers) -> bool {
        !markers.starts && markers.quotes.len() == self.quotes && markers.item() == self.item
    }
}

/// Whether `content` behind its `markers` is the header of a table, with `following` as the line
/// below it. `item`: the column of the item around the paragraph that would end here.
pub(super) fn is_header(content: &str, following: &str, header: &Markers, item: usize) -> bool {
    if !content.contains('|') {
        return false;
    }
    let below = markers(following, None, &header.items, None, None);
    let table = Table {
        quotes: header.quotes.len(),
        item: header.item(),
        at_delimiter: true,
    };
    table.holds(&below)
        && (item..table.item + 4).contains(&below.column)
        && delimiters(trim(&following[below.end..])) == Some(cells(content))
}

/// Whether `content`, which starts with a marker, is the header of a table around that marker. Then
/// `markers` end in front of it.
pub(super) fn starts_table(markers: &mut Markers, content: &str, following: Option<&str>) -> bool {
    let Some(following) = following.filter(|_| content.contains('|')) else {
        return false;
    };
    let mut header = markers.clone();
    let depth = header.quotes.len();
    header.items[depth].retain(|item| *item <= header.column);
    header.items.truncate(depth + 1);
    if !is_header(trim(content), following, &header, header.item()) {
        return false;
    }
    header.starts = true;
    *markers = header;
    true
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
pub(super) fn is_html_block(content: &str) -> bool {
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
