//! The blocks of a note, line by line: which line goes on with the paragraph before, and which one
//! is code. A code span, a link, a definition or an HTML tag may go on in the next line of its
//! paragraph, but not in the next paragraph. The rules are those of the reader (`markdown-it`).

use std::sync::LazyLock;

use regex::Regex;

use super::code_lines::{closes_fence, footnote_marker, opens_fence, Fence};
use super::mask;
use super::targets::links::definitions;
use containers::{list_marker, Containers, Item, Place};
use table::{is_header, is_html_block};

mod containers;
pub(super) mod table;

/// What a line is.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    /// It starts a paragraph.
    Starts,
    /// It goes on with the paragraph of the line before.
    Continues,
    /// A heading: a text of its own.
    Alone,
    /// It starts with an HTML comment, which may go on in the next lines, also behind an empty one.
    OpensHtml,
    /// It goes on with the HTML comment of the line before.
    Html,
    /// A row of a table: each cell is a text of its own that is no definition.
    Row,
    /// It is empty, a rule, the underline of a heading or the line below the header of a table.
    Ends,
    /// Fenced or indented code.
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
}

/// The block in the innermost container that the next line may go on with.
#[derive(Clone, Default)]
enum Open {
    #[default]
    Nothing,
    Paragraph,
    Fence(Fence),
    /// An HTML comment that starts its line.
    Html,
    /// The header of a table, so the next line is the one below it.
    Header,
    Table,
}

/// The state behind a line.
#[derive(Clone, Default)]
pub(super) struct Blocks {
    containers: Containers,
    open: Open,
    /// In a `%%comment%%` that no paragraph holds.
    in_comment: bool,
    /// The open paragraph from its last definition on, when it starts with a `[`.
    definition: String,
    /// The line before holds nothing but the marker of an item.
    empty_item: bool,
}

/// The block that a line may end.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Before {
    Paragraph,
    /// A quote whose `>` the line does not have, or a table.
    Other,
}

impl Blocks {
    /// What `line` is. `following`: the line below it, which decides whether a table starts;
    /// `in_comment`: a comment of an earlier line is still open where it starts.
    pub(super) fn next(&mut self, line: &str, following: Option<&str>, in_comment: bool) -> Line {
        self.in_comment &= in_comment;
        if self.in_comment {
            return Line {
                kind: Kind::Comment,
                quotes: Vec::new(),
                end: 0,
            };
        }
        let (mut place, is_inside) = self.containers.walk(line);
        let kind = self
            .goes_on(&place, is_inside, following, in_comment)
            .unwrap_or_else(|| self.starts(&mut place, following, in_comment));
        self.read_definition(kind, place.content());
        Line {
            kind,
            end: place.start,
            quotes: place.quotes,
        }
    }

    /// The kind of a line that goes on with the open block or ends it as a part of it; `None` when
    /// it starts a block of its own. `is_inside`: it has every open quote.
    fn goes_on(
        &mut self,
        place: &Place,
        is_inside: bool,
        following: Option<&str>,
        in_comment: bool,
    ) -> Option<Kind> {
        let content = place.content();
        let empty_item = std::mem::take(&mut self.empty_item);
        let item = self.containers.item(place.quotes.len()).column;
        let is_in_item = is_inside && (content.is_empty() || place.column >= item);
        let is_far = place.column >= item + 4;
        let open = std::mem::take(&mut self.open);
        match open {
            Open::Fence(fence) if is_in_item => {
                if is_far || !closes_fence(content, &fence) {
                    self.open = Open::Fence(fence);
                }
                return Some(Kind::Code);
            }
            Open::Html if is_in_item => {
                if !content.contains("-->") {
                    self.open = Open::Html;
                }
                return Some(Kind::Html);
            }
            Open::Header => {
                self.open = Open::Table;
                return Some(Kind::Ends);
            }
            _ => {}
        }
        if content.is_empty() {
            self.containers.leave_quotes(place.quotes.len());
            if empty_item && is_inside {
                // An item starts with at most one empty line.
                self.containers.close_item();
            }
            return Some(Kind::Ends);
        }
        match open {
            Open::Table => {
                let holds = is_in_item
                    && !is_far
                    && !self.ends(Before::Other, place, in_comment)
                    && !is_html_block(content);
                holds.then(|| {
                    self.open = Open::Table;
                    Kind::Row
                })
            }
            Open::Paragraph => {
                let is_mark = is_underline(content);
                if is_in_item && !is_far && is_mark && !self.ends_with_definition(content) {
                    return Some(Kind::Ends);
                }
                let ends = if !is_inside {
                    // The reader looks at the line again for each quote inside of the first one
                    // that it does not stand in, and no longer knows its indent there.
                    let is_nested = self.containers.quotes() > place.quotes.len() + 1;
                    self.ends(Before::Other, place, in_comment)
                        || (is_nested && starts_block(content, in_comment))
                } else {
                    !is_far
                        && (self.ends(Before::Paragraph, place, in_comment)
                            || is_header(place, following, &self.containers))
                };
                let may_leave = !is_in_item || is_far || is_mark || list_marker(content).is_some();
                if ends || (may_leave && self.ends_with_definition(content)) {
                    return None;
                }
                self.open = Open::Paragraph;
                Some(Kind::Continues)
            }
            _ => None,
        }
    }

    /// Whether the line at `place` ends the block `before`, which stands in the innermost item there.
    fn ends(&self, before: Before, place: &Place, in_comment: bool) -> bool {
        let content = place.content();
        let item = self.containers.item(place.quotes.len());
        if place.column >= item.column + 4 {
            return false;
        }
        if let Some(marker) = list_marker(content).filter(|_| !is_rule(content)) {
            let is_left = place.column < item.column;
            if is_left && item.list.is_some_and(|list| place.column >= list + 4) {
                return false;
            }
            return before == Before::Other || is_left || marker.interrupts;
        }
        starts_block(content, in_comment)
            || (before == Before::Paragraph && footnote_marker(content).is_some())
    }

    /// The kind of a line that starts a block at `place`, which moves behind its markers.
    fn starts(&mut self, place: &mut Place, following: Option<&str>, in_comment: bool) -> Kind {
        self.containers.leave_quotes(place.quotes.len());
        let mut left = self.containers.leave_items(place.column);
        loop {
            let content = place.content();
            if content.is_empty() {
                return Kind::Ends;
            }
            let item = self.containers.item(place.quotes.len());
            let is_far = place.column >= item.column + 4;
            let marker = list_marker(content).filter(|_| !is_far && !is_rule(content));
            // The next item of an open list comes before a table.
            let last = left.take().and_then(|item| item.marker);
            let is_next = marker.is_some_and(|marker| last == Some(marker.sign));
            if !is_far && !is_next && is_header(place, following, &self.containers) {
                self.open = Open::Header;
                return Kind::Row;
            }
            if is_far {
                return Kind::Code;
            }
            if let Some(fence) = opens_fence(content).filter(|_| !in_comment) {
                self.open = Open::Fence(fence);
                return Kind::Code;
            }
            if content.starts_with('>') {
                place.enter_quote();
                self.containers.push_quote();
            } else if is_rule(content) {
                return Kind::Ends;
            } else if let Some(marker) = marker {
                self.empty_item = marker.is_empty;
                self.containers.push(Item {
                    column: place.enter_item(marker.len),
                    list: Some(item.column),
                    marker: Some(marker.sign),
                });
            } else if let Some(len) = footnote_marker(content) {
                // It holds the lines below it that are indented by 4 more than the item around it.
                let column = item.column + 4;
                place.enter_footnote(len, column);
                self.containers.push(Item {
                    column,
                    marker: None,
                    ..item
                });
            } else {
                return self.text(content, in_comment);
            }
        }
    }

    /// The kind of a line that starts with `content`, which is no marker and no code.
    fn text(&mut self, content: &str, in_comment: bool) -> Kind {
        if !in_comment && content.starts_with("<!--") {
            if !content.contains("-->") {
                self.open = Open::Html;
            }
            Kind::OpensHtml
        } else if is_heading(content) {
            Kind::Alone
        } else if content.starts_with("%%") && trim(&mask(content, &mut false).plain).is_empty() {
            self.in_comment = true;
            Kind::Ends
        } else {
            self.open = Open::Paragraph;
            Kind::Starts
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
            && (content.starts_with('[')
                || !is_definitions(&format!("{}\n{content}", self.definition)))
    }
}

/// Whether `content` starts a block that ends any other one. `in_comment`: neither code nor HTML
/// starts in a comment.
fn starts_block(content: &str, in_comment: bool) -> bool {
    list_marker(content).is_some()
        || content.starts_with('>')
        || is_rule(content)
        || is_heading(content)
        || (!in_comment && (opens_fence(content).is_some() || content.starts_with("<!--")))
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

#[cfg(test)]
mod tests;
