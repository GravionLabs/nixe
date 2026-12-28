//! The prose of a body for the scan of its tags: without comments, code blocks and code spans, also
//! those that span the lines of a paragraph.

use std::ops::Range;

use super::blocks::table::borders;
use super::blocks::{Blocks, Kind, Line};
use super::{find_backtick_run, scan_links, CodeLines, NoteMeta};

/// The prose lines of a body at their line offsets, those of code blocks empty.
#[derive(Default)]
pub(super) struct Prose {
    /// The lines without comments and code, the `>` of their quotes blanked and each border between
    /// the cells of a table a line break.
    pub text: String,
    /// `text` with its links blanked, of the same length.
    pub rest: String,
    /// Each paragraph and heading, from behind the markers of its first line.
    pub places: Vec<Range<usize>>,
    /// Each cell of a table. It holds no definition.
    pub cells: Vec<Range<usize>>,
    /// The paragraph that the next line may continue.
    open: Option<Range<usize>>,
    lines: Vec<ProseLine>,
}

struct ProseLine {
    /// Where it starts in the text.
    start: usize,
    /// The number of its quotes.
    quotes: usize,
    is_row: bool,
    left_out: LeftOut,
}

/// `(offset in the prose of a line, bytes left out of the line before it)` wherever the second one
/// changes.
type LeftOut = Vec<(usize, usize)>;

impl Prose {
    pub(super) fn new(body: &str) -> Self {
        let lines: Vec<&str> = body.lines().collect();
        let mut out = Self::default();
        let mut scan = Scan::default();
        let mut in_comment = false;
        // The length of the backticks of a code span that goes on in the next line.
        let mut in_code = None;
        for (n, line) in lines.iter().enumerate() {
            let was_in_comment = in_comment;
            let found = scan.next(line, lines.get(n + 1).copied(), in_comment);
            let mut masked = Masked::default();
            if let Some(found) = &found {
                if found.kind != Kind::Continues {
                    in_code = None;
                }
                if found.kind != Kind::Code || in_comment {
                    let closes = |run| scan.closes(run, &lines[n + 1..]);
                    let start = if in_comment { 0 } else { content(line, found) };
                    let borders = match found.kind {
                        Kind::Row => borders(&line[start..]).map(|at| start + at).collect(),
                        _ => Vec::new(),
                    };
                    masked = mask(line, start, &borders, &mut in_comment, &mut in_code, closes);
                }
                if found.kind == Kind::Code {
                    // Only the end of a comment counts there.
                    masked = Masked::default();
                }
            }
            let found = found.filter(|found| found.kind != Kind::Code);
            out.push(line, found.as_ref(), was_in_comment, masked);
        }
        out.places.extend(out.open.take());
        out
    }

    /// Adds `line`; `found` is `None` for one of a code block.
    fn push(&mut self, line: &str, found: Option<&Line>, in_comment: bool, masked: Masked) {
        if !self.lines.is_empty() {
            self.text.push('\n');
            self.rest.push('\n');
        }
        let start = self.text.len();
        self.text.push_str(&masked.plain);
        for (n, part) in masked.plain.split('\n').enumerate() {
            if n > 0 {
                self.rest.push('\n');
            }
            let rest = scan_links(part, &mut NoteMeta::default(), false);
            self.rest.push_str(&rest);
        }
        self.lines.push(ProseLine {
            start,
            quotes: found.map_or(0, |found| found.quotes.len()),
            is_row: found.is_some_and(|found| found.kind == Kind::Row),
            left_out: masked.left_out,
        });
        let mut place = start..self.text.len();
        if let Some(found) = found.filter(|_| !in_comment) {
            // Up to its content the line is the same in the prose.
            place.start += found.end;
            for at in &found.quotes {
                self.text.replace_range(start + at..start + at + 1, " ");
            }
            let at = content(line, found);
            if line[at..].starts_with('`') && self.text[start + at..].starts_with(' ') {
                // A code span is no blank between the parts of a link.
                self.text.replace_range(start + at..start + at + 1, "`");
            }
        }
        let kind = found.map_or(Kind::Ends, |found| found.kind);
        if let Some(open) = self.open.as_mut().filter(|_| kind == Kind::Continues) {
            open.end = place.end;
            return;
        }
        self.places.extend(self.open.take());
        match kind {
            Kind::Starts | Kind::Continues => self.open = Some(place),
            Kind::Alone | Kind::Comment => self.places.push(place),
            Kind::Row => {
                let mut at = place.start;
                for cell in self.text[place].split('\n') {
                    self.cells.push(at..at + cell.len());
                    at += cell.len() + 1;
                }
            }
            Kind::Ends | Kind::Code => {}
        }
    }

    /// Whether `range` lies in one line, one paragraph or, in a table, one cell.
    pub(super) fn is_in_one(&self, range: &Range<usize>) -> bool {
        let next = self.places.partition_point(|p| p.start <= range.start);
        let in_paragraph = next > 0 && range.end <= self.places[next - 1].end;
        in_paragraph || !self.text[range.clone()].contains('\n')
    }

    /// Whether nothing but quotes stands before `at` in its line, which is no row of a table.
    pub(super) fn starts_line(&self, at: usize) -> bool {
        let line = &self.lines[self.line(at)];
        !line.is_row && self.text[line.start..at].trim().is_empty()
    }

    /// Whether `range` starts its line and all its lines have at least the quotes of the first.
    pub(super) fn is_block(&self, range: &Range<usize>) -> bool {
        let lines = &self.lines[self.line(range.start)..=self.line(range.end - 1)];
        self.starts_line(range.start) && lines.iter().all(|line| line.quotes >= lines[0].quotes)
    }

    /// The number of the line that holds `at`.
    pub(super) fn line(&self, at: usize) -> usize {
        self.lines.partition_point(|line| line.start <= at) - 1
    }

    /// Where the bytes `range` of the line `number` stand in that line of the note: several places
    /// when a comment stands between them.
    pub(super) fn places_in_note(&self, number: usize, range: &Range<usize>) -> Vec<Range<usize>> {
        let line = &self.lines[number];
        let range = range.start - line.start..range.end - line.start;
        let mut shift = 0;
        let mut from = range.start;
        let mut out = Vec::new();
        for (at, left_out) in &line.left_out {
            if *at >= range.end {
                break;
            }
            if *at > from {
                out.push(from + shift..at + shift);
                from = *at;
            }
            shift = *left_out;
        }
        out.push(from + shift..range.end + shift);
        out
    }
}

/// Where the content of `line` starts, without its indent.
fn content(line: &str, found: &Line) -> usize {
    line.len() - line[found.end..].trim_start_matches([' ', '\t']).len()
}

/// The blocks of a body, read line by line.
#[derive(Clone, Default)]
struct Scan {
    code: CodeLines,
    blocks: Blocks,
}

impl Scan {
    /// What `line` is, with `following` below it; `None` for one of fenced code.
    fn next(&mut self, line: &str, following: Option<&str>, in_comment: bool) -> Option<Line> {
        let was_open = self.code.is_open_at(line);
        if !was_open && (line.contains("```") || line.contains("~~~")) {
            // `CodeLines` knows no paragraphs: so far to the right no fence opens, nor
            // behind the number of an item that cannot interrupt one, nor behind a footnote in a table.
            let mut blocks = self.blocks.clone();
            let found = blocks.next(line, following, in_comment);
            let is_fence = line[content(line, &found)..].starts_with(['`', '~']);
            let is_text = matches!(found.kind, Kind::Continues | Kind::Row) && !is_fence;
            if found.is_far || found.kind == Kind::Code || is_text {
                self.blocks = blocks;
                // A block of a line before ended here.
                self.code = CodeLines::default();
                return Some(found);
            }
        }
        if self.code.is_code(line, in_comment) {
            if let Some((quotes, item)) = self.blocks.fence((!was_open).then_some(line)) {
                self.code.opened_in(quotes, item);
            }
            return None;
        }
        Some(self.blocks.next(line, following, in_comment))
    }

    /// Whether a run of exactly `run` backticks stands in the `lines` that go on with the paragraph.
    /// A length that has none is asked for only once in a paragraph.
    fn closes(&self, run: usize, lines: &[&str]) -> bool {
        let mut ahead = self.clone();
        for (n, line) in lines.iter().enumerate() {
            match ahead.next(line, lines.get(n + 1).copied(), false) {
                Some(found) if found.kind == Kind::Continues => {
                    if find_backtick_run(&line[found.end..], run).is_some() {
                        return true;
                    }
                }
                _ => return false,
            }
        }
        false
    }
}

/// A line without its comments and code spans, see [`mask`].
#[derive(Default)]
struct Masked {
    /// A code span is one space; the part of one that spans lines is a backtick.
    plain: String,
    left_out: LeftOut,
}

impl Masked {
    /// Appends `part` for what starts at `at` in the line.
    fn push(&mut self, part: &str, at: usize) {
        let left_out = at - self.plain.len();
        if self.left_out.last().map_or(0, |(_, n)| *n) != left_out {
            self.left_out.push((self.plain.len(), left_out));
        }
        self.plain.push_str(part);
    }
}

/// One pass over a line; up to `start` it stays. `borders`: the places of the `|` between the cells
/// of a row; a code span ends with its cell, a comment may go on in the next. `in_comment` and
/// `in_code` carry a comment and a code span across lines; `closes` says whether a run of backticks
/// closes in a later line.
fn mask(
    line: &str,
    start: usize,
    borders: &[usize],
    in_comment: &mut bool,
    in_code: &mut Option<usize>,
    closes: impl Fn(usize) -> bool,
) -> Masked {
    let mut out = Masked::default();
    out.push(&line[..start], 0);
    let mut from = start;
    for &border in borders {
        mask_part(&mut out, line, from..border, in_comment, in_code, &closes);
        out.push("\n", border);
        from = border + 1;
    }
    mask_part(
        &mut out,
        line,
        from..line.len(),
        in_comment,
        in_code,
        &closes,
    );
    out
}

/// Appends the bytes `part` of `line` to `out`, see [`mask`].
fn mask_part(
    out: &mut Masked,
    line: &str,
    part: Range<usize>,
    in_comment: &mut bool,
    in_code: &mut Option<usize>,
    closes: &impl Fn(usize) -> bool,
) {
    let line = &line[..part.end];
    let mut i = part.start;
    if let Some(run) = *in_code {
        out.push("`", i);
        match find_backtick_run(&line[i..], run) {
            Some(close) => {
                *in_code = None;
                i += close + run;
            }
            None => return,
        }
    }
    while i < line.len() {
        let rest = &line[i..];
        if *in_comment {
            let Some(end) = rest.find("%%") else { break };
            *in_comment = false;
            i += end + 2;
        } else if rest.starts_with('`') {
            let run = rest.bytes().take_while(|b| *b == b'`').count();
            if let Some(close) = find_backtick_run(&rest[run..], run) {
                out.push(" ", i);
                i += run + close + run;
            } else if closes(run) {
                out.push("`", i);
                *in_code = Some(run);
                break;
            } else {
                out.push(&rest[..run], i);
                i += run;
            }
        } else if rest.starts_with("%%") {
            *in_comment = true;
            i += 2;
        } else {
            // An escaped backtick starts no code span.
            let is_escape = rest.starts_with("\\`") || rest.starts_with(r"\\");
            let first = rest.chars().next().map_or(1, char::len_utf8);
            let len = if is_escape { 2 } else { first };
            out.push(&rest[..len], i);
            i += len;
        }
    }
}
