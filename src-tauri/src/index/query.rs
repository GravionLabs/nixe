//! The syntax of a search query: words, phrases, `OR`, a leading minus and the operands `tag:`,
//! `path:`, `file:` and `root:`. Everything else is text: every word and phrase is quoted before
//! it reaches FTS5, so no input can break a `MATCH` expression.

/// A user query split into its parts.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Query {
    /// FTS5 `MATCH` expression; `None` when the query has no text terms.
    pub fts: Option<String>,
    /// Lower-cased words and phrases to highlight.
    pub terms: Vec<String>,
    /// `tag:` operands without `#`, case-folded.
    pub tags: Vec<String>,
    /// `path:` operands: a vault-relative prefix.
    pub paths: Vec<String>,
    /// `file:` operands, lower-cased: parts of the file name.
    pub files: Vec<String>,
    /// `root:` operands (#117): names of workspace roots, lower-cased. A search in one vault
    /// ignores them; a workspace search keeps only the notes of the named roots.
    pub roots: Vec<String>,
    /// The terms with a leading minus.
    pub not: Excluded,
}

/// What a note must not match.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Excluded {
    /// FTS5 `MATCH` expression of the excluded words and phrases: a note matching it is left out.
    pub fts: Option<String>,
    pub tags: Vec<String>,
    pub paths: Vec<String>,
    pub files: Vec<String>,
    pub roots: Vec<String>,
}

impl Query {
    /// Whether there is nothing to look for: excluded terms alone find nothing.
    pub fn is_empty(&self) -> bool {
        !self.has_note_terms() && self.roots.is_empty()
    }

    /// Whether there is something to look for in one vault, where `root:` says nothing.
    pub(super) fn has_note_terms(&self) -> bool {
        self.fts.is_some()
            || !self.tags.is_empty()
            || !self.paths.is_empty()
            || !self.files.is_empty()
    }

    /// Whether the `root:` operands keep the root `name`; without any, every root stays.
    pub(super) fn names_root(&self, name: &str) -> bool {
        let named = |roots: &[String]| roots.iter().any(|n| name.eq_ignore_ascii_case(n));
        (self.roots.is_empty() || named(&self.roots)) && !named(&self.not.roots)
    }

    /// Whether the `file:` operands keep the note at `path`.
    pub(super) fn keeps_file(&self, path: &str) -> bool {
        if self.files.is_empty() && self.not.files.is_empty() {
            return true;
        }
        let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
        self.files.iter().all(|f| name.contains(f))
            && !self.not.files.iter().any(|f| name.contains(f))
    }
}

struct Token {
    text: String,
    /// The token was written in quotes: a phrase, never an operator.
    quoted: bool,
    /// The token had a leading minus.
    negated: bool,
}

/// A word or phrase as it enters a `MATCH` expression and as it is highlighted.
struct Term {
    fts: String,
    highlight: String,
}

/// The word or phrase of a token; `None` for an operand and for a token without anything to find.
fn text_term(token: &Token) -> Option<Term> {
    if token.quoted {
        let words = token.text.split_whitespace().collect::<Vec<_>>().join(" ");
        return (!words.is_empty()).then(|| Term {
            fts: format!("\"{}\"", words.replace('"', "\"\"")),
            highlight: words.to_lowercase(),
        });
    }
    if ["tag:", "path:", "file:", "root:"]
        .iter()
        .any(|op| token.text.starts_with(op))
    {
        return None;
    }
    let word = token.text.replace('"', "");
    word.chars().any(char::is_alphanumeric).then(|| Term {
        fts: format!("\"{word}\"*"),
        highlight: word.to_lowercase(),
    })
}

/// Translates `input`: bare words match as prefixes (so results appear while typing), `"quoted
/// text"` matches exactly as a phrase, an upper-case `OR` between two of them asks for either, and
/// `tag:#name`, `path:folder/`, `file:name` and `root:name` (a workspace root;
/// `root:"two words"`) narrow the result. A leading minus excludes what follows it.
pub fn parse_query(input: &str) -> Query {
    let mut q = Query::default();
    // Each group is one term, or the terms an `OR` joins; a note matches every group.
    let mut groups: Vec<Vec<String>> = Vec::new();
    let mut excluded: Vec<String> = Vec::new();
    let tokens = tokenize(input);
    let mut tokens = tokens.iter().peekable();
    // Whether the last token was a term that is looked for, so an `OR` can follow it.
    let mut after_term = false;
    while let Some(token) = tokens.next() {
        if after_term && !token.quoted && !token.negated && token.text == "OR" {
            let next = tokens.peek().filter(|t| !t.negated);
            if let (Some(term), Some(group)) = (next.and_then(|t| text_term(t)), groups.last_mut())
            {
                group.push(term.fts);
                q.terms.push(term.highlight);
                tokens.next();
                continue;
            }
        }
        after_term = false;
        if let Some(term) = text_term(token) {
            if token.negated {
                excluded.push(term.fts);
            } else {
                groups.push(vec![term.fts]);
                q.terms.push(term.highlight);
                after_term = true;
            }
        } else if !token.quoted {
            operand(&mut q, &token.text, token.negated);
        }
    }
    q.fts = match_all(&groups);
    q.not.fts = (!excluded.is_empty()).then(|| excluded.join(" OR "));
    q
}

/// Adds the operand of `tag:`, `path:`, `file:` or `root:`; an empty one says nothing.
fn operand(q: &mut Query, token: &str, negated: bool) {
    let (list, value) = if let Some(tag) = token.strip_prefix("tag:") {
        let tag = tag.trim_start_matches('#').trim_end_matches('/');
        let list = if negated {
            &mut q.not.tags
        } else {
            &mut q.tags
        };
        (list, super::tags::fold_case(tag))
    } else if let Some(root) = token.strip_prefix("root:") {
        let list = if negated {
            &mut q.not.roots
        } else {
            &mut q.roots
        };
        (list, root.trim().to_lowercase())
    } else if let Some(path) = token.strip_prefix("path:") {
        let path = path.trim_start_matches("./").trim_start_matches('/');
        let list = if negated {
            &mut q.not.paths
        } else {
            &mut q.paths
        };
        (list, path.to_string())
    } else if let Some(file) = token.strip_prefix("file:") {
        let list = if negated {
            &mut q.not.files
        } else {
            &mut q.files
        };
        (list, file.to_lowercase())
    } else {
        return;
    };
    if !value.is_empty() {
        list.push(value);
    }
}

/// The `MATCH` expression that asks for every group.
fn match_all(groups: &[Vec<String>]) -> Option<String> {
    if groups.is_empty() {
        return None;
    }
    // FTS5 takes no implicit AND next to parentheses, so a query with an OR writes it out.
    let and = if groups.iter().any(|g| g.len() > 1) {
        " AND "
    } else {
        " "
    };
    let parts: Vec<String> = groups
        .iter()
        .map(|g| match g.as_slice() {
            [one] => one.clone(),
            many => format!("({})", many.join(" OR ")),
        })
        .collect();
    Some(parts.join(and))
}

/// Splits on whitespace; a `"…"` group (also directly after an operator or a minus) is one token.
/// A NUL counts as whitespace: FTS5 would read it as the end of the expression.
fn tokenize(input: &str) -> Vec<Token> {
    let separates = |c: char| c.is_whitespace() || c == '\0';
    let mut out = Vec::new();
    let mut chars = input.chars().peekable();
    while let Some(&c) = chars.peek() {
        if separates(c) {
            chars.next();
            continue;
        }
        let negated = c == '-';
        if negated {
            chars.next();
        }
        let quoted = chars.next_if_eq(&'"').is_some();
        let mut text = String::new();
        if quoted {
            text.extend(chars.by_ref().take_while(|&c| c != '"' && c != '\0'));
        } else {
            while let Some(c) = chars.next_if(|&c| !separates(c)) {
                if c == '"' && text.ends_with(':') {
                    // `root:"two words"`: the quoted text belongs to the operator.
                    text.extend(chars.by_ref().take_while(|&c| c != '"' && c != '\0'));
                    break;
                }
                text.push(c);
            }
        }
        out.push(Token {
            text,
            quoted,
            negated,
        });
    }
    out
}
