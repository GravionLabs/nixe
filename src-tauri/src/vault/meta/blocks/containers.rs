//! The quotes, list items and footnotes that a line stands in, as the reader (`markdown-it`) nests
//! them.

use std::sync::LazyLock;

use regex::Regex;

use super::super::code_lines::{footnote_column, indent_to};
use super::trim;

/// A list item or a footnote. The default is the note or the quote around the first one.
#[derive(Clone, Copy, Default)]
pub(super) struct Item {
    /// The column, counted from the last `>`, where its content starts.
    pub column: usize,
    /// The column of the item around the list that it stands in, if any.
    pub list: Option<usize>,
    /// The sign of the list, none for a footnote.
    pub marker: Option<char>,
}

/// The open items for each number of quotes, the outermost first.
#[derive(Clone)]
pub(super) struct Containers(Vec<Vec<Item>>);

impl Default for Containers {
    fn default() -> Self {
        Self(vec![Vec::new()])
    }
}

impl Containers {
    /// The number of the open quotes.
    pub fn quotes(&self) -> usize {
        self.0.len() - 1
    }

    /// The innermost item behind `quotes`.
    pub fn item(&self, quotes: usize) -> Item {
        self.0[quotes].last().copied().unwrap_or_default()
    }

    /// The place of `line` behind the open quotes that it has, and whether these are all.
    pub fn walk<'a>(&self, line: &'a str) -> (Place<'a>, bool) {
        let mut place = Place::new(line);
        while place.quotes.len() < self.quotes() {
            let item = self.item(place.quotes.len());
            // The quote goes on at any `>` that is not left of its item.
            if !place.content().starts_with('>') || place.column < item.column {
                return (place, false);
            }
            place.enter_quote();
        }
        (place, true)
    }

    /// Leaves the quotes inside of the first `quotes`.
    pub fn leave_quotes(&mut self, quotes: usize) {
        self.0.truncate(quotes + 1);
    }

    /// Leaves the items of the innermost quote that a line at `column` stands left of. The result is
    /// the outermost of them.
    pub fn leave_items(&mut self, column: usize) -> Option<Item> {
        let mut left = None;
        while let Some(item) = self.items().pop_if(|item| column < item.column) {
            left = Some(item);
        }
        left
    }

    /// Ends the innermost item: the next line stands left of it, wherever it starts.
    pub fn close_item(&mut self) {
        if let Some(item) = self.items().last_mut() {
            item.column = usize::MAX - 4;
        }
    }

    pub fn push(&mut self, item: Item) {
        self.items().push(item);
    }

    pub fn push_quote(&mut self) {
        self.0.push(Vec::new());
    }

    fn items(&mut self) -> &mut Vec<Item> {
        let last = self.0.len() - 1;
        &mut self.0[last]
    }
}

/// How far the markers of a line are read.
pub(super) struct Place<'a> {
    line: &'a str,
    /// The places of the `>`.
    pub quotes: Vec<usize>,
    /// Where the content starts, with its indent.
    pub start: usize,
    /// The column of the content, counted from the last `>`.
    pub column: usize,
    /// What the reader adds to a column to find the next tab stop.
    tab_shift: usize,
}

impl<'a> Place<'a> {
    fn new(line: &'a str) -> Self {
        Self {
            line,
            quotes: Vec::new(),
            start: 0,
            column: indent_to(0, blanks(line)),
            tab_shift: 0,
        }
    }

    /// Where the content starts, without its indent.
    fn at(&self) -> usize {
        self.start + blanks(&self.line[self.start..]).len()
    }

    /// The content without the blanks around it.
    pub fn content(&self) -> &'a str {
        trim(&self.line[self.start..])
    }

    /// Goes behind the `>` that the content starts with.
    pub fn enter_quote(&mut self) {
        let at = self.at();
        self.quotes.push(at);
        self.start = at + 1;
        let mut behind = self.column + 1;
        let rest = &self.line[self.start..];
        // One blank belongs to the `>`, also the first column of a tab.
        let has_blank = rest.starts_with([' ', '\t']);
        let is_whole =
            rest.starts_with(' ') || (rest.starts_with('\t') && (self.tab_shift + behind) % 4 == 3);
        if is_whole {
            self.start += 1;
            behind += 1;
        }
        let shift = self.tab_shift + usize::from(has_blank && !is_whole);
        let content = indent_to(behind + shift, blanks(&self.line[self.start..])) - shift;
        self.tab_shift = self.column + 1 + usize::from(has_blank);
        self.column = content - behind;
    }

    /// Goes behind the marker of a list item with `len` bytes. The result is the column of the item.
    pub fn enter_item(&mut self, len: usize) -> usize {
        self.start = self.at() + len;
        let behind = self.column + len;
        let shift = self.tab_shift;
        self.column = indent_to(behind + shift, blanks(&self.line[self.start..])) - shift;
        // An empty item and one with indented code start one column behind the marker.
        if self.content().is_empty() || self.column > behind + 4 {
            behind + 1
        } else {
            self.column
        }
    }

    /// Goes behind the marker with `len` bytes of a footnote whose lines start at `column`.
    pub fn enter_footnote(&mut self, len: usize, column: usize) {
        self.start = self.at() + len;
        self.column = footnote_column(column, self.column + len, &self.line[self.start..]);
    }
}

fn blanks(text: &str) -> &str {
    &text[..text.len() - text.trim_start_matches([' ', '\t']).len()]
}

/// The marker of a list item.
#[derive(Clone, Copy)]
pub(super) struct ListMarker {
    pub len: usize,
    /// `-`, `*` or `+`, or what stands behind the number. Another one starts another list.
    pub sign: char,
    /// Nothing stands behind it.
    pub is_empty: bool,
    /// Whether the item may stand right below a paragraph.
    pub interrupts: bool,
}

/// The marker of a list item that `content` starts with. A rule may look like one.
pub(super) fn list_marker(content: &str) -> Option<ListMarker> {
    static ITEM: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:[-*+]|([0-9]{1,9})[.)])(?:[ \t]|$)").expect("a valid pattern")
    });
    let found = ITEM.captures(content)?;
    let marker = found[0].trim_end();
    let number = found.get(1).and_then(|n| n.as_str().parse::<u32>().ok());
    let is_empty = trim(&content[marker.len()..]).is_empty();
    Some(ListMarker {
        len: marker.len(),
        sign: marker.chars().next_back()?,
        is_empty,
        interrupts: !is_empty && number.is_none_or(|n| n == 1),
    })
}
