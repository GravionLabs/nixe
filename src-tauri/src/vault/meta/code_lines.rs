//! Which lines of a note are code: the one fence scanner of the index, the mentions
//! (`super::prose_lines`), the rename rewrite (`vault::relink`) and the site export
//! (`site::comments`). Each of them reads a note line by line and asks `CodeLines`.

/// The open code block, if any, while a note is read line by line.
#[derive(Clone, Default)]
pub(crate) struct CodeLines {
    fence: Option<Fence>,
    nested: Option<NestedFence>,
}

impl CodeLines {
    /// Whether `line` (with or without its line break) belongs to a fenced code block, its
    /// opening and closing lines included; also one in a quote, a list item or a footnote. Code holds no
    /// links and no `%%comments%%`. `in_comment`: a comment of an earlier line is still open,
    /// so this line opens no block.
    pub(crate) fn is_code(&mut self, line: &str, in_comment: bool) -> bool {
        let line = line.trim_end_matches(['\n', '\r']);
        if let Some(open) = &self.fence {
            if closes_fence(line, open) {
                self.fence = None;
            }
            return true;
        }
        if in_comment {
            return false;
        }
        match self.nested.as_ref().map(|open| open.place(line)) {
            Some(NestedLine::Inside) => return true,
            Some(NestedLine::Closes) => {
                self.nested = None;
                return true;
            }
            Some(NestedLine::Outside) | None => self.nested = None,
        }
        self.fence = opens_fence(line);
        if self.fence.is_some() {
            return true;
        }
        self.nested = NestedFence::open(line);
        self.nested.is_some()
    }

    /// Whether `line` stands in a block that a line before it opened.
    pub(super) fn is_open_at(&self, line: &str) -> bool {
        let nested = self.nested.as_ref().map(|open| open.place(line));
        self.fence.is_some() || !matches!(nested, None | Some(NestedLine::Outside))
    }

    /// Puts the block that the last line opened behind `quotes`, in the item or footnote whose
    /// content starts at the column `item`. A single line does not show the list it stands in.
    pub(super) fn opened_in(&mut self, quotes: usize, item: usize) {
        let nested = self.nested.take().map(|open| open.fence);
        self.nested = self.fence.take().or(nested).map(|fence| NestedFence {
            fence,
            quotes,
            min_indent: item,
            content: item,
        });
    }
}

#[derive(Clone)]
pub(crate) struct Fence {
    marker: u8,
    len: usize,
}

/// A fence inside a quote, a list item or a footnote, which `opens_fence` does not see.
#[derive(Clone)]
struct NestedFence {
    fence: Fence,
    quotes: usize,
    /// A line with a smaller indent is no longer in the list item or the footnote.
    min_indent: usize,
    /// The column where the content of the quote, the list item or the footnote starts.
    content: usize,
}

/// Where a line stands relative to an open `NestedFence`.
enum NestedLine {
    Inside,
    Closes,
    Outside,
}

impl NestedFence {
    /// The fence that `line` opens after its quote, list and footnote markers.
    fn open(line: &str) -> Option<Self> {
        let mut rest = line;
        let mut quotes = 0;
        let mut column = 0;
        let mut after_marker = false;
        // The column of the lines of the footnote that starts right before `rest`.
        let mut footnote = None;
        loop {
            let content = rest.trim_start();
            if let Some(inner) = content.strip_prefix('>') {
                quotes += 1;
                (rest, column) = behind_quote(inner);
                after_marker = false;
                footnote = None;
                continue;
            }
            let before = column;
            column = indent_to(column, &rest[..rest.len() - content.len()]);
            // Five columns after a list marker start indented code.
            if after_marker && column > before + 4 {
                return None;
            }
            // The opening line of a continued item may be indented by up to 3 more than it.
            let known = footnote.take().or(after_marker.then_some(column));
            let item = known.unwrap_or(column.saturating_sub(3));
            if let Some(len) = footnote_marker(content) {
                let start = item + 4;
                column = footnote_column(start, column + len, &content[len..]);
                if column >= start + 4 {
                    // Indented code.
                    return None;
                }
                footnote = Some(start);
                rest = content[len..].trim_start();
                after_marker = false;
                continue;
            }
            let Some(len) = list_marker(content) else {
                let fence = opens_fence(content)?;
                return Some(Self {
                    fence,
                    quotes,
                    min_indent: item,
                    content: known.unwrap_or(column),
                });
            };
            column += len;
            rest = &content[len..];
            after_marker = true;
        }
    }

    /// The fence ends at its closing line, or where the quote, the list item or the footnote ends.
    fn place(&self, line: &str) -> NestedLine {
        let (mut rest, mut column) = (line, 0);
        // A `>` beyond the quotes of the fence belongs to the code.
        for _ in 0..self.quotes {
            let Some(inner) = rest.trim_start().strip_prefix('>') else {
                return NestedLine::Outside;
            };
            (rest, column) = behind_quote(inner);
        }
        let content = rest.trim_start();
        let indent = indent_to(column, &rest[..rest.len() - content.len()]);
        if !content.is_empty() && indent < self.min_indent {
            NestedLine::Outside
        } else if indent < self.content + 4 && closes_fence(content, &self.fence) {
            NestedLine::Closes
        } else {
            NestedLine::Inside
        }
    }
}

/// What follows the blank that belongs to a `>`, and its column behind it. A tab reaches further
/// than that blank.
fn behind_quote(inner: &str) -> (&str, usize) {
    match inner.strip_prefix('\t') {
        Some(rest) => (rest, 2),
        None => (inner.strip_prefix(' ').unwrap_or(inner), 0),
    }
}

/// The column after `whitespace` that starts at `column`, with tab stops of 4.
pub(super) fn indent_to(column: usize, whitespace: &str) -> usize {
    whitespace.chars().fold(column, |at, c| match c {
        '\t' => (at / 4 + 1) * 4,
        _ => at + 1,
    })
}

/// The length of the marker `[^label]:` that `content` starts with.
pub(super) fn footnote_marker(content: &str) -> Option<usize> {
    let label = content.strip_prefix("[^")?;
    let end = label.find([']', ' ', '\t'])?;
    (end > 0 && label[end..].starts_with("]:")).then_some(end + 4)
}

/// The column of the text `inner` behind a footnote marker that ends at the column `behind`.
/// `start`: the column of the lines of the footnote.
pub(super) fn footnote_column(start: usize, behind: usize, inner: &str) -> usize {
    let blanks = &inner[..inner.len() - inner.trim_start_matches([' ', '\t']).len()];
    let blanks = indent_to(behind, blanks) - behind;
    // Fewer blanks count from the indent of the footnote on, more from the marker on.
    if blanks < start {
        start + blanks
    } else {
        blanks
    }
}

/// The length of the list marker that `content` starts with, when whitespace follows it.
fn list_marker(content: &str) -> Option<usize> {
    let digits = content.bytes().take_while(u8::is_ascii_digit).count();
    let marker = content.as_bytes().get(digits)?;
    let matches = match digits {
        0 => matches!(marker, b'-' | b'*' | b'+'),
        _ => matches!(marker, b'.' | b')'),
    };
    (matches && content[digits + 1..].starts_with([' ', '\t'])).then_some(digits + 1)
}

fn fence_start(line: &str) -> Option<(u8, usize, &str)> {
    let trimmed = line.trim_start_matches(' ');
    if line.len() - trimmed.len() > 3 {
        return None;
    }
    let marker = *trimmed.as_bytes().first()?;
    if marker != b'`' && marker != b'~' {
        return None;
    }
    let len = trimmed.bytes().take_while(|b| *b == marker).count();
    (len >= 3).then(|| (marker, len, &trimmed[len..]))
}

pub(crate) fn opens_fence(line: &str) -> Option<Fence> {
    let (marker, len, info) = fence_start(line)?;
    // An info string with a backtick makes it an inline code span instead of a fence.
    if marker == b'`' && info.contains('`') {
        return None;
    }
    Some(Fence { marker, len })
}

pub(crate) fn closes_fence(line: &str, open: &Fence) -> bool {
    fence_start(line).is_some_and(|(marker, len, rest)| {
        marker == open.marker && len >= open.len && rest.trim().is_empty()
    })
}

#[cfg(test)]
pub(crate) mod cases;
