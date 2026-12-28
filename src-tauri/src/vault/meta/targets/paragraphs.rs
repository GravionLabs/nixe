//! Which lines of the prose are read as one text: a link, a definition or an HTML tag may go on in
//! the next line of its paragraph, but not in the next paragraph.

use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;

use super::super::heading;

pub(super) struct Paragraphs {
    /// The prose with the `>` of its quotes blanked byte for byte.
    pub text: String,
    /// Each paragraph and heading, from behind the markers of its first line.
    pub places: Vec<Range<usize>>,
    /// The start of each line and the number of its quotes.
    lines: Vec<(usize, usize)>,
}

/// What stands in front of the content of a line.
struct Markers {
    /// The places of the `>`.
    quotes: Vec<usize>,
    /// The line starts an item of a list.
    item: bool,
    /// Where the content starts.
    end: usize,
}

/// The paragraph that the next line may continue.
struct Open {
    place: Range<usize>,
    quotes: usize,
    item: bool,
}

impl Paragraphs {
    pub(super) fn new(prose: &str) -> Self {
        static UNDERLINE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^\s*(?:=+|-+)\s*$").expect("a valid pattern"));
        let mut text = prose.as_bytes().to_vec();
        let (mut places, mut lines) = (Vec::new(), Vec::new());
        let mut open: Option<Open> = None;
        let mut start = 0;
        for raw in prose.split_inclusive('\n') {
            let line = raw.trim_end_matches('\n');
            let markers = markers(line, open.as_ref().is_some_and(|o| !o.item));
            for at in &markers.quotes {
                text[start + at] = b' ';
            }
            let quotes = markers.quotes.len();
            lines.push((start, quotes));
            let content = &line[markers.end..];
            let place = start + markers.end..start + line.len();
            start += raw.len();

            let interrupted = open.take_if(|o| markers.item || quotes > o.quotes);
            places.extend(interrupted.map(|o| o.place));
            // A line with fewer quotes still continues a paragraph.
            let mut continued = open.take();
            let is_heading = heading(content).is_some();
            let ends = content.trim().is_empty()
                || is_heading
                || is_rule(content)
                || (continued.is_some() && UNDERLINE.is_match(content));
            if ends {
                places.extend(continued.map(|o| o.place));
                if is_heading {
                    places.push(place);
                }
            } else if let Some(paragraph) = &mut continued {
                paragraph.place.end = place.end;
                open = continued;
            } else {
                open = Some(Open {
                    place,
                    quotes,
                    item: markers.item,
                });
            }
        }
        places.extend(open.map(|o| o.place));
        Self {
            // Only the ASCII char `>` is replaced.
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

fn is_rule(content: &str) -> bool {
    static RULE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$").expect("a valid pattern")
    });
    RULE.is_match(content)
}

/// `in_text`: the line before belongs to a paragraph outside of a list, which only an item with
/// the number 1 interrupts.
fn markers(line: &str, in_text: bool) -> Markers {
    static ITEM: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(?:[-*+]|([0-9]{1,9})[.)])[ \t]").expect("a valid pattern"));
    let mut out = Markers {
        quotes: Vec::new(),
        item: false,
        end: 0,
    };
    loop {
        let content = line[out.end..].trim_start();
        let at = line.len() - content.len();
        if in_text && !out.item && at - out.end >= 4 {
            // So far to the right a paragraph goes on, whatever stands there.
            return out;
        }
        if content.starts_with('>') {
            out.quotes.push(at);
            out.end = at + 1;
            continue;
        }
        let item = ITEM.captures(content).filter(|found| {
            let number = found.get(1).and_then(|n| n.as_str().parse::<u32>().ok());
            !is_rule(content) && (!in_text || out.item || number.is_none_or(|n| n == 1))
        });
        match item {
            Some(found) => {
                out.item = true;
                out.end = at + found[0].len();
            }
            None => return out,
        }
    }
}
