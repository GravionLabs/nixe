//! The blocks of a note, line by line: which line goes on with the paragraph before, and which one
//! is indented code. A code span, a link, a definition or an HTML tag may go on in the next line of
//! its paragraph, but not in the next paragraph. The rules are those of the reader (`markdown-it`).

use std::sync::LazyLock;

use regex::Regex;

use super::code_lines::{footnote_column, footnote_marker, indent_to, opens_fence};
use super::mask;
use super::targets::links::definitions;
use table::{is_header, is_html_block, starts_table, Table};

pub(super) mod table;

/// For each number of quotes the columns, counted from the last `>`, where the content of the open
/// list items and footnotes starts, the outermost first.
type Items = Vec<Vec<usize>>;

/// What stands in front of the content of a line.
#[derive(Clone)]
struct Markers {
    /// The places of the `>`.
    quotes: Vec<usize>,
    /// A quote, an item of a list or a footnote starts here, which ends the paragraph before.
    starts: bool,
    /// Where the content starts, with its indent.
    end: usize,
    /// The column of the content, counted from the last `>`.
    column: usize,
    /// For each number of quotes the column of what stands first behind them.
    columns: Vec<usize>,
    /// The items the line stands in, when it does not continue a paragraph.
    items: Items,
}

impl Markers {
    /// The column of the innermost item around the content.
    fn item(&self) -> usize {
        let around = self.items.get(self.quotes.len());
        around.and_then(|items| items.last()).copied().unwrap_or(0)
    }
}

/// What a line that is no fenced code is.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    /// It starts a paragraph.
    Starts,
    /// It goes on with the paragraph of the line before.
    Continues,
    /// A heading or a line of an HTML comment: a text of its own.
    Alone,
    /// A row of a table: each cell is a text of its own that is no definition.
    Row,
    /// It is empty, a rule, the underline of a heading or the line below the header of a table.
    Ends,
    /// Indented code.
    Code,
    /// A line of a `%%comment%%` that no paragraph holds, so it is no Markdown.
    Comment,
}

pub(super) struct Line {
    pub kind: Kind,
    /// The places of its `>`.
    pub quotes: Vec<usize>,
    /// Where the content behind the markers starts, with its indent.
    pub end: usize,
    /// So far to the right that nothing but text or code stands there.
    pub is_far: bool,
}

/// The state behind a line.
#[derive(Clone, Default)]
pub(super) struct Blocks {
    /// The number of quotes of the paragraph that the next line may continue.
    open: Option<usize>,
    items: Items,
    /// In a `%%comment%%` that no paragraph holds.
    in_comment: bool,
    /// The number of quotes and the column of the item around an open `<!--` that starts its line.
    html: Option<(usize, usize)>,
    /// The open paragraph from its last definition on, when it starts with a `[`.
    definition: String,
    /// The number of quotes in front of the item when the line before is an empty one.
    empty_item: Option<usize>,
    /// The table that the next line may go on with.
    table: Option<Table>,
}

impl Blocks {
    /// Goes on behind a line of fenced code. `opening` is the line when it opens the fence;
    /// then the result is the number of its quotes and the column of the item around it, unless more
    /// markers stand behind that of a footnote.
    pub(super) fn fence(&mut self, opening: Option<&str>) -> Option<(usize, usize)> {
        let mut place = None;
        if let Some(line) = opening {
            let markers = markers(line, self.open, &self.items, self.table, None);
            if trim(&line[markers.end..]).starts_with(['`', '~']) {
                place = Some((markers.quotes.len(), markers.item()));
            }
            self.items = markers.items;
        }
        self.open = None;
        self.in_comment = false;
        self.html = None;
        self.definition.clear();
        self.empty_item = None;
        self.table = None;
        place
    }

    /// What `line` is. `following`: the line below it, which decides whether a table starts;
    /// `in_comment`: a comment of an earlier line is still open where it starts.
    pub(super) fn next(&mut self, line: &str, following: Option<&str>, in_comment: bool) -> Line {
        self.in_comment &= in_comment;
        if self.in_comment {
            return Line {
                kind: Kind::Comment,
                quotes: Vec::new(),
                end: 0,
                is_far: false,
            };
        }
        let mut markers = markers(line, self.open, &self.items, self.table, following);
        let content = trim(&line[markers.end..]);
        let quotes = markers.quotes.len();
        let empty_item = self.empty_item.take();
        if content.is_empty() && markers.starts {
            self.empty_item = Some(quotes);
        } else if content.is_empty() && empty_item == Some(quotes) {
            // An item starts with at most one empty line.
            markers.items[quotes].pop();
        }
        let (kind, is_far) = self.kind(content, &markers, following, in_comment);
        self.read_definition(kind, content);
        self.open = match kind {
            Kind::Starts => Some(markers.quotes.len()),
            // A line with fewer quotes still continues a paragraph.
            Kind::Continues => self.open,
            _ => None,
        };
        if kind != Kind::Continues {
            self.items = markers.items;
        }
        Line {
            kind,
            quotes: markers.quotes,
            end: markers.end,
            is_far,
        }
    }

    /// Keeps the text that may be a definition.
    fn read_definition(&mut self, kind: Kind, content: &str) {
        if kind != Kind::Continues {
            self.definition.clear();
        }
        if kind == Kind::Starts && content.starts_with('[') {
            self.definition.push_str(content);
        } else if kind == Kind::Continues && !self.definition.is_empty() {
            if content.starts_with('[') && is_definitions(&self.definition) {
                self.definition.clear();
            } else {
                self.definition.push('\n');
            }
            self.definition.push_str(content);
        }
    }

    /// Whether the open paragraph ends before `content`, as it holds nothing but definitions and
    /// `content` is no title of the last one.
    fn ends_with_definition(&self, content: &str) -> bool {
        is_definitions(&self.definition)
            && !is_definitions(&format!("{}\n{content}", self.definition))
    }

    /// The kind of a line, and whether it is [`Line::is_far`].
    fn kind(
        &mut self,
        content: &str,
        markers: &Markers,
        following: Option<&str>,
        in_comment: bool,
    ) -> (Kind, bool) {
        let quotes = markers.quotes.len();
        let table = self.table.take();
        if let Some(table) = table.filter(|table| table.at_delimiter) {
            self.table = Some(Table {
                at_delimiter: false,
                ..table
            });
            return (Kind::Ends, false);
        }
        let table = table.filter(|table| table.holds(markers));
        let open = self.open.filter(|&o| !markers.starts && quotes <= o);
        let around = if open.is_some() {
            &self.items
        } else {
            &markers.items
        };
        let item = around.get(quotes).and_then(|i| i.last()).copied();
        let item = item.unwrap_or(0);

        let in_html = self.html.take().filter(|(html_quotes, html_item)| {
            let column = markers.columns.get(*html_quotes);
            column.is_some_and(|column| content.is_empty() || column >= html_item)
        });
        // Further to the right nothing but text or code stands.
        let is_far = markers.column >= item + 4;
        let starts_html = !in_comment && !is_far && content.starts_with("<!--");
        if in_html.is_some() || starts_html {
            if !content.contains("-->") {
                self.html = in_html.or(Some((quotes, item)));
            }
            return (Kind::Alone, is_far);
        }

        // A line that goes on with the paragraph of a quote it does not stand in is no header.
        let may_start = table.is_none() && !is_far && (open.is_none() || open == Some(quotes));
        if may_start && following.is_some_and(|line| is_header(content, line, markers, item)) {
            self.table = Some(Table {
                quotes,
                item: markers.item(),
                at_delimiter: true,
            });
            return (Kind::Row, is_far);
        }

        let is_underline = open == Some(quotes) && markers.column >= item && is_underline(content);
        let kind = if content.is_empty() || (!is_far && (is_rule(content) || is_underline)) {
            Kind::Ends
        } else if !is_far && is_heading(content) {
            Kind::Alone
        } else if !is_far && table.is_some() && !is_html_block(content) {
            self.table = table;
            Kind::Row
        } else if !is_far
            && markers.column >= markers.item() + 4
            && (opens_fence(content).is_some() || is_quote_or_footnote(content))
        {
            // It ends the paragraph of an item it stands left of, and is code behind that item.
            Kind::Code
        } else if open.is_some()
            && !((is_far || open > Some(quotes)) && self.ends_with_definition(content))
        {
            Kind::Continues
        } else if is_far {
            Kind::Code
        } else if content.starts_with("%%") && trim(&mask(content, &mut false).plain).is_empty() {
            self.in_comment = true;
            Kind::Ends
        } else {
            Kind::Starts
        };
        (kind, is_far)
    }
}

/// Whether `text` holds link reference definitions and nothing else.
fn is_definitions(text: &str) -> bool {
    let last = definitions(text, &(0..text.len())).pop();
    last.is_some_and(|last| trim(&text[last.end..]).is_empty())
}

/// `text` without the blanks around it; other white space is text.
fn trim(text: &str) -> &str {
    text.trim_matches([' ', '\t'])
}

/// Whether `content` is a heading, also one without a text.
fn is_heading(content: &str) -> bool {
    let rest = content.trim_start_matches('#');
    (1..=6).contains(&(content.len() - rest.len()))
        && (rest.is_empty() || rest.starts_with([' ', '\t']))
}

/// Whether `content` starts with the marker of a quote or a footnote.
fn is_quote_or_footnote(content: &str) -> bool {
    content.starts_with('>') || footnote_marker(content).is_some()
}

fn is_underline(content: &str) -> bool {
    !content.is_empty() && ["=", "-"].iter().any(|c| content.replace(c, "").is_empty())
}

fn is_rule(content: &str) -> bool {
    static RULE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$")
            .expect("a valid pattern")
    });
    RULE.is_match(content)
}

/// The markers of `line`. `open`: the quotes of the paragraph that the line before belongs to;
/// `items`: those that the line before stands in; `table`: the one it belongs to; `following`: the
/// line below it.
fn markers(
    line: &str,
    open: Option<usize>,
    items: &Items,
    table: Option<Table>,
    following: Option<&str>,
) -> Markers {
    static ITEM: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:[-*+]|([0-9]{1,9})[.)])(?:[ \t]|$)").expect("a valid pattern")
    });
    let mut out = Markers {
        quotes: Vec::new(),
        starts: false,
        end: 0,
        column: 0,
        columns: Vec::new(),
        items: items.clone(),
    };
    // The columns, counted from the start of the line, behind the last marker and behind the last `>`.
    let (mut behind, mut base) = (0, 0);
    loop {
        let content = line[out.end..].trim_start_matches([' ', '\t']);
        let at = line.len() - content.len();
        let column = indent_to(behind, &line[out.end..at]);
        out.column = column - base;
        let depth = out.quotes.len();
        if out.columns.len() == depth {
            out.columns.push(out.column);
        }
        if out.items.len() == depth {
            out.items.push(Vec::new());
        }
        let has_quote = out.items.len() > depth + 1;
        let around = &mut out.items[depth];
        let item = around.last().copied().unwrap_or(0);
        let open = open.filter(|_| !out.starts);
        // An open quote goes on at any `>` that is not left of its item.
        let in_quote = content.starts_with('>') && has_quote && out.column >= item;
        if open.is_some() && !content.is_empty() && !in_quote && out.column >= item + 4 {
            // So far to the right a paragraph goes on, whatever stands there.
            return out;
        }
        let holds = around.iter().rev().find(|item| **item <= out.column);
        let is_far = out.column >= holds.copied().unwrap_or(0) + 4;
        let ends_item = open == Some(depth) && is_quote_or_footnote(content);
        if (open.is_none() || ends_item) && !content.is_empty() && !in_quote && is_far {
            // Indented code, whatever stands there.
            around.retain(|item| *item <= out.column);
            out.items.truncate(depth + 1);
            return out;
        }
        let is_quote = content.starts_with('>');
        // In an open quote or list the line goes on with it. Elsewhere a table comes first, and the
        // marker is text of its header.
        let goes_on = if is_quote {
            in_quote
        } else {
            out.column < item
        };
        if is_quote && !goes_on && starts_table(&mut out, content, following) {
            return out;
        }
        let around = &mut out.items[depth];
        if is_quote {
            // Left of the item that holds the quote, it is another one.
            if out.column < item {
                out.starts = true;
                around.retain(|item| *item <= out.column);
                out.items.truncate(depth + 1);
            }
            out.quotes.push(at);
            out.end = at + 1;
            behind = column + 1;
            // One blank belongs to the `>`, also the first column of a tab.
            base = behind + usize::from(line[out.end..].starts_with([' ', '\t']));
            if line[out.end..].starts_with(' ') {
                out.end += 1;
                behind = base;
            }
            continue;
        }
        let found = ITEM.captures(content).filter(|found| {
            let number = found.get(1).and_then(|n| n.as_str().parse::<u32>().ok());
            let is_one = number.is_none_or(|n| n == 1);
            let is_empty = trim(&content[found[0].len()..]).is_empty();
            let in_text = open == Some(depth) && out.column >= item;
            // The item that holds the list of `item`.
            let outer = around.iter().rev().nth(1).copied().unwrap_or(0);
            let is_far = open.is_some() && out.column < item && out.column >= outer + 4;
            !is_rule(trim(content)) && !is_far && (!in_text || (is_one && !is_empty))
        });
        if !trim(content).is_empty() {
            around.retain(|item| *item <= out.column);
        }
        out.items.truncate(depth + 1);
        if found.is_none() && table.is_some_and(|table| table.holds(&out)) {
            // A footnote does not end a table.
            return out;
        }
        let footnote = footnote_marker(content);
        let is_marker = found.is_some() || footnote.is_some();
        if is_marker && !goes_on && starts_table(&mut out, content, following) {
            return out;
        }
        let around = &mut out.items[depth];
        // Behind fewer quotes it goes on with the paragraph.
        if let Some(len) = footnote.filter(|_| open.is_none_or(|open| open <= depth)) {
            // It holds the lines below it that are indented by 4 more than the item around it.
            let start = around.last().copied().unwrap_or(0) + 4;
            around.push(start);
            out.column = footnote_column(start, column + len, &content[len..]);
            out.starts = true;
            out.end = at + len;
            return out;
        }
        let Some(found) = found else {
            return out;
        };
        let marker = found[0].trim_end().len();
        let blanks = &content[marker..];
        let blanks = &blanks[..blanks.len() - blanks.trim_start_matches([' ', '\t']).len()];
        behind = column + marker;
        let width = indent_to(behind, blanks) - behind;
        let is_empty = marker + blanks.len() == content.len();
        // An empty item and one with indented code start one column behind the marker.
        let width = if is_empty || width > 4 { 1 } else { width };
        around.push(behind + width - base);
        out.starts = true;
        out.end = at + marker;
    }
}

#[cfg(test)]
mod tests;
