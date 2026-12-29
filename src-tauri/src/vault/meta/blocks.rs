//! The blocks of a note, line by line: which line goes on with the paragraph before, and which one
//! is code. A code span, a link, a definition or an HTML tag may go on in the next line of its
//! paragraph, but not in the next paragraph. The rules are those of the reader (`markdown-it`).

use std::sync::LazyLock;

use regex::Regex;

use super::code_lines::{closes_fence, footnote_marker, opens_fence, Fence};
use super::mask;
use super::targets::links::{definition_end, definition_may_go_on};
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
    /// It is empty, a rule or the line below the header of a table.
    Ends,
    /// The underline of a heading.
    Underline,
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
    /// A link definition that goes on in this number of lines.
    Definition(usize),
    /// Text that may turn out to be a definition, only in the look ahead of `definition_lines`.
    MaybeDefinition,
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
    /// The line before holds nothing but the marker of an item.
    empty_item: bool,
    /// The next line that is empty or may underline a heading, as the number of lines below it,
    /// and whether it may underline one; found once, so that many comment lines stay quick.
    underline: Option<(usize, bool)>,
}

/// The block that a line may end.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Before {
    Paragraph,
    /// A link definition, which any item ends.
    Definition,
    /// A quote whose `>` the line does not have, or a table.
    Other,
}

impl Blocks {
    /// What `line` is. `following`: the lines below it, which decide whether a table starts and how
    /// far a definition goes; `in_comment`: a comment of an earlier line is still open where it
    /// starts.
    pub(super) fn next(&mut self, line: &str, following: &[&str], in_comment: bool) -> Line {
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
            .goes_on(&place, is_inside, following.first().copied(), in_comment)
            .unwrap_or_else(|| self.starts(&mut place, following, in_comment));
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
            Open::Definition(lines) if lines > 0 => {
                self.open = Open::Definition(lines - 1);
                Some(Kind::Continues)
            }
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
            Open::Paragraph | Open::MaybeDefinition => {
                let is_paragraph = matches!(open, Open::Paragraph);
                if is_paragraph && is_in_item && !is_far && is_underline(content) {
                    return Some(Kind::Underline);
                }
                let before = match is_paragraph {
                    true => Before::Paragraph,
                    false => Before::Definition,
                };
                let ends = if !is_inside {
                    // The reader looks at the line again for each quote inside of the first one
                    // that it does not stand in, and no longer knows its indent there.
                    let is_nested = self.containers.quotes() > place.quotes.len() + 1;
                    self.ends(Before::Other, place, in_comment)
                        || (is_nested && starts_block(content, in_comment))
                } else {
                    !is_far
                        && (self.ends(before, place, in_comment)
                            || is_header(place, following, &self.containers))
                };
                (!ends).then(|| {
                    self.open = open;
                    Kind::Continues
                })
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
            return before != Before::Paragraph || is_left || marker.interrupts;
        }
        starts_block(content, in_comment)
            || (before != Before::Other && footnote_marker(content).is_some())
            || (before == Before::Definition && is_html_block(content))
    }

    /// The kind of a line that starts a block at `place`, which moves behind its markers.
    fn starts(&mut self, place: &mut Place, following: &[&str], in_comment: bool) -> Kind {
        self.containers.leave_quotes(place.quotes.len());
        let mut left = self.containers.leave_items(place.column);
        let below = following.first().copied();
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
            if !is_far && !is_next && is_header(place, below, &self.containers) {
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
                return self.text(content, following, in_comment);
            }
        }
    }

    /// The kind of a line that starts with `content`, which is no marker and no code.
    fn text(&mut self, content: &str, following: &[&str], in_comment: bool) -> Kind {
        if !in_comment && content.starts_with("<!--") {
            if !content.contains("-->") {
                self.open = Open::Html;
            }
            Kind::OpensHtml
        } else if is_heading(content) {
            Kind::Alone
        } else if content.starts_with("%%")
            && trim(&mask(content, &mut false).plain).is_empty()
            // The reader tries the underlined heading before the comment block.
            && !self.is_underlined(content, following, in_comment)
        {
            self.in_comment = true;
            Kind::Ends
        } else {
            self.open = match self.definition_lines(content, following, in_comment) {
                0 => Open::Paragraph,
                lines => Open::Definition(lines - 1),
            };
            Kind::Starts
        }
    }

    /// Whether the paragraph that would start with `content` ends in the underline of a heading.
    fn is_underlined(&mut self, content: &str, following: &[&str], in_comment: bool) -> bool {
        if !self.sees_underline(following) {
            return false;
        }
        let mut ahead = self.clone();
        ahead.open = Open::Paragraph;
        let mut open = in_comment;
        mask(content, &mut open);
        for (n, line) in following.iter().enumerate() {
            // As in `definition_lines`.
            let below = following.get(n + 1..n + 2).unwrap_or_default();
            let found = ahead.next(line, below, open);
            if found.kind != Kind::Continues {
                return found.kind == Kind::Underline;
            }
            mask(&line[found.end..], &mut open);
        }
        false
    }

    /// Whether a line that may underline a heading comes in `following` before an empty one.
    fn sees_underline(&mut self, following: &[&str]) -> bool {
        if let Some((below, is_one)) = self.underline {
            if below < following.len() {
                return is_one;
            }
        }
        let found = following.iter().enumerate().find_map(|(n, line)| {
            let content = trim(line.trim_start_matches([' ', '\t', '>']));
            let is_one = is_underline(content);
            (is_one || content.is_empty()).then_some((following.len() - n - 1, is_one))
        });
        self.underline = found.or(Some((0, false)));
        found.is_some_and(|(_, is_one)| is_one)
    }

    /// The number of lines of the link definition that starts with `content`, 0 when it is none.
    fn definition_lines(&self, content: &str, following: &[&str], in_comment: bool) -> usize {
        if !content.starts_with('[') {
            return 0;
        }
        let mut ahead = self.clone();
        ahead.open = Open::MaybeDefinition;
        let mut text = content.to_string();
        for (n, line) in following.iter().enumerate() {
            // Not at each line, as it reads the text from the start.
            if (n + 1).is_power_of_two() && !definition_may_go_on(&text) {
                break;
            }
            // One line below is enough for a table, and keeps this from looking ahead again.
            let below = following.get(n + 1..n + 2).unwrap_or_default();
            let found = ahead.next(line, below, in_comment);
            if found.kind != Kind::Continues {
                break;
            }
            text.push('\n');
            text.push_str(trim(&line[found.end..]));
        }
        definition_end(&text).map_or(0, |end| text[..end].matches('\n').count() + 1)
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
