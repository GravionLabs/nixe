//! Which lines of the prose are read as one text: a link, a definition or an HTML tag may go on in
//! the next line of its paragraph, but not in the next paragraph.

use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;

use super::super::code_lines::indent_to;
use super::super::heading;
use super::super::tags::Source;

pub(super) struct Paragraphs {
    /// The prose with the `>` of its quotes blanked byte for byte.
    pub text: String,
    /// Each paragraph and heading, from behind the markers of its first line.
    pub places: Vec<Range<usize>>,
    /// The start of each line and the number of its quotes.
    lines: Vec<(usize, usize)>,
}

/// For each number of quotes the columns, counted from the last `>`, where the content of the open
/// list items starts, the outermost first.
type Items = Vec<Vec<usize>>;

/// What stands in front of the content of a line.
struct Markers {
    /// The places of the `>`.
    quotes: Vec<usize>,
    /// A quote or an item of a list starts here, which ends the paragraph before.
    starts: bool,
    /// Where the content starts, with its indent.
    end: usize,
    /// The column of the content, counted from the last `>`.
    column: usize,
    /// The items the line stands in, when it does not continue a paragraph.
    items: Items,
}

/// The paragraph that the next line may continue.
struct Open {
    place: Range<usize>,
    quotes: usize,
}

impl Paragraphs {
    /// `prose` has no comments and its code spans are blanked, so what a line is follows from
    /// `sources`, its lines as they stand in the note.
    pub(super) fn new(prose: &str, sources: &[Source]) -> Self {
        let mut text = prose.as_bytes().to_vec();
        let (mut places, mut lines) = (Vec::new(), Vec::new());
        let mut open: Option<Open> = None;
        let mut items: Items = vec![Vec::new()];
        // A comment that no paragraph holds: its lines are no Markdown.
        let mut in_block = false;
        let mut start = 0;
        for (raw, source) in prose.split_inclusive('\n').zip(sources) {
            let line_start = start;
            let line = raw.trim_end_matches('\n');
            let end = start + line.len();
            start += raw.len();
            in_block &= source.in_comment;
            if in_block {
                lines.push((line_start, 0));
                places.push(line_start..end);
                continue;
            }

            let markers = markers(source.line, open.as_ref().map(|o| o.quotes), &items);
            let quotes = markers.quotes.len();
            lines.push((line_start, quotes));
            let content = trim(&source.line[markers.end..]);
            let mut place = line_start..end;
            if !source.in_comment {
                // Up to its content the line is the same in the prose.
                place.start += markers.end;
                for at in &markers.quotes {
                    text[line_start + at] = b' ';
                }
                let at = source.line.len() - source.line[markers.end..].trim_start().len();
                if content.starts_with('`') && text.get(line_start + at) == Some(&b' ') {
                    // A code span is no blank between the parts of a link.
                    text[line_start + at] = b'`';
                }
            }

            let interrupted = open.take_if(|o| markers.starts || quotes > o.quotes);
            places.extend(interrupted.map(|o| o.place));
            // A line with fewer quotes still continues a paragraph.
            let mut continued = open.take();
            let around = if continued.is_some() {
                &items
            } else {
                &markers.items
            };
            let item = around.get(quotes).and_then(|i| i.last()).copied();
            let item = item.unwrap_or(0);
            // Further to the right nothing but text stands.
            let is_text = markers.column >= item + 4;
            let is_heading = !is_text && heading(content).is_some();
            let is_underline = continued.as_ref().is_some_and(|o| o.quotes == quotes)
                && markers.column >= item
                && is_underline(content);
            let ends = content.is_empty()
                || is_heading
                || (!is_text && (is_rule(content) || is_underline));
            if ends {
                places.extend(continued.map(|o| o.place));
                if is_heading {
                    places.push(place);
                }
            } else if let Some(paragraph) = &mut continued {
                paragraph.place.end = place.end;
                open = continued;
                continue;
            } else if content.starts_with("%%") && trim(&prose[place.clone()]).is_empty() {
                in_block = true;
            } else {
                open = Some(Open { place, quotes });
            }
            items = markers.items;
        }
        places.extend(open.map(|o| o.place));
        Self {
            // Only ASCII chars are replaced.
            text: String::from_utf8(text).unwrap_or_else(|_| prose.to_string()),
            places,
            lines,
        }
    }

    /// Whether `range` lies in one line or one paragraph.
    pub(super) fn is_in_one(&self, range: &Range<usize>) -> bool {
        let next = self.places.partition_point(|p| p.start <= range.start);
        let in_paragraph = next > 0 && range.end <= self.places[next - 1].end;
        in_paragraph || !self.text[range.clone()].contains('\n')
    }

    /// Whether nothing but quotes stands before `at` in its line.
    pub(super) fn starts_line(&self, at: usize) -> bool {
        let (line_start, _) = self.lines[self.line(at)];
        self.text[line_start..at].trim().is_empty()
    }

    /// Whether `range` starts its line and all its lines have at least the quotes of the first.
    pub(super) fn is_block(&self, range: &Range<usize>) -> bool {
        let lines = &self.lines[self.line(range.start)..=self.line(range.end - 1)];
        self.starts_line(range.start) && lines.iter().all(|(_, quotes)| *quotes >= lines[0].1)
    }

    /// The number of the line that holds `at`.
    fn line(&self, at: usize) -> usize {
        self.lines.partition_point(|(start, _)| *start <= at) - 1
    }
}

/// `text` without the blanks around it; other white space is text.
fn trim(text: &str) -> &str {
    text.trim_matches([' ', '\t'])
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
/// `items`: those that the line before stands in.
fn markers(line: &str, open: Option<usize>, items: &Items) -> Markers {
    static ITEM: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:[-*+]|([0-9]{1,9})[.)])(?:[ \t]|$)").expect("a valid pattern")
    });
    let mut out = Markers {
        quotes: Vec::new(),
        starts: false,
        end: 0,
        column: 0,
        items: items.clone(),
    };
    // The column behind the last marker.
    let mut behind = 0;
    loop {
        let content = line[out.end..].trim_start_matches([' ', '\t']);
        let at = line.len() - content.len();
        out.column = indent_to(behind, &line[out.end..at]);
        let depth = out.quotes.len();
        if out.items.len() == depth {
            out.items.push(Vec::new());
        }
        let around = &mut out.items[depth];
        let item = around.last().copied().unwrap_or(0);
        let open = open.filter(|_| !out.starts);
        if open.is_some() && out.column >= item + 4 {
            // So far to the right a paragraph goes on, whatever stands there.
            return out;
        }
        if content.starts_with('>') {
            // Left of the item that holds the quote, it is another one.
            if out.column < item {
                out.starts = true;
                around.retain(|item| *item <= out.column);
                out.items.truncate(depth + 1);
            }
            out.quotes.push(at);
            out.end = at + 1;
            behind = 0;
            if line[out.end..].starts_with(' ') {
                out.end += 1;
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
        let around = &mut out.items[depth];
        let Some(found) = found else {
            return out;
        };
        let marker = found[0].trim_end().len();
        let blanks = &content[marker..];
        let blanks = &blanks[..blanks.len() - blanks.trim_start_matches([' ', '\t']).len()];
        behind = out.column + marker;
        let width = indent_to(behind, blanks) - behind;
        let is_empty = marker + blanks.len() == content.len();
        // An empty item and one with indented code start one column behind the marker.
        let width = if is_empty || width > 4 { 1 } else { width };
        around.push(behind + width);
        out.starts = true;
        out.end = at + marker;
    }
}
