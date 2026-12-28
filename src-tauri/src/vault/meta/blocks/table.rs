//! Tables: which lines start one, and which ones go on with it. The rules are those of the reader
//! (`markdown-it`, rule `table`).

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
    let mut is_escaped = false;
    let mut borders = 0;
    let mut ends_with_border = false;
    for c in content.chars() {
        ends_with_border = c == '|' && !is_escaped;
        borders += usize::from(ends_with_border);
        is_escaped = c == '\\';
    }
    // The borders at the start and the end of the row part no cells.
    let outer = usize::from(content.starts_with('|')) + usize::from(ends_with_border);
    (borders + 1).saturating_sub(outer)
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
