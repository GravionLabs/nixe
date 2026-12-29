//! The syntax of a search query: words, phrases, `OR`, a leading minus and the operands `tag:`,
//! `path:`, `file:` and `root:`. Everything else is text: every word and phrase is quoted before
//! it reaches FTS5, so no input can break a `MATCH` expression.

/// What a query asks of a note: leaves, combined.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Expr {
    /// Every part; without parts, every note.
    All(Vec<Expr>),
    /// At least one of the parts.
    Any(Vec<Expr>),
    Not(Box<Expr>),
    Leaf(Leaf),
}

/// One question to the index.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Leaf {
    Text(Term),
    /// A `tag:` operand without `#`, case-folded.
    Tag(String),
    /// A `path:` operand: a vault-relative prefix.
    Path(String),
    /// A `file:` operand, lower-cased: a part of the file name.
    File(String),
    /// A `root:` operand (#117): the name of a workspace root, lower-cased.
    Root(String),
}

/// A word or phrase as it enters a `MATCH` expression and as it is highlighted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Term {
    pub fts: String,
    /// Lower-cased.
    pub highlight: String,
    /// A phrase without a word beside other words: it keeps every note, as FTS5 drops it from an
    /// implicit `AND`.
    pub ignored: bool,
}

impl Expr {
    /// The words and phrases the query looks for: those that are not below a "not".
    pub fn terms(&self) -> Vec<&Term> {
        match self {
            Expr::All(parts) | Expr::Any(parts) => parts.iter().flat_map(Expr::terms).collect(),
            Expr::Leaf(Leaf::Text(term)) => vec![term],
            Expr::Leaf(_) | Expr::Not(_) => Vec::new(),
        }
    }

    /// The expression for a search of one vault, where `root:` says nothing; `None` when nothing
    /// else is left.
    pub(super) fn without_roots(&self) -> Option<Expr> {
        let kept = |parts: &[Expr]| {
            let kept: Vec<Expr> = parts.iter().filter_map(Expr::without_roots).collect();
            (!kept.is_empty()).then_some(kept)
        };
        match self {
            Expr::All(parts) => kept(parts).map(Expr::All),
            Expr::Any(parts) => kept(parts).map(Expr::Any),
            Expr::Not(part) => part.without_roots().map(|p| Expr::Not(Box::new(p))),
            Expr::Leaf(Leaf::Root(_)) => None,
            Expr::Leaf(leaf) => Some(Expr::Leaf(leaf.clone())),
        }
    }
}

struct Token {
    text: String,
    /// The token was written in quotes: a phrase, never an operator.
    quoted: bool,
    /// The token had a leading minus.
    negated: bool,
}

/// The word or phrase of a token; `None` for an operand and for a token without anything to find.
fn text_term(token: &Token) -> Option<Term> {
    if token.quoted {
        let words = token.text.split_whitespace().collect::<Vec<_>>().join(" ");
        return (!words.is_empty()).then(|| Term {
            fts: format!("\"{}\"", words.replace('"', "\"\"")),
            highlight: words.to_lowercase(),
            ignored: false,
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
        ignored: false,
    })
}

/// Translates `input`: bare words match as prefixes (so results appear while typing), `"quoted
/// text"` matches exactly as a phrase, an upper-case `OR` between two of them asks for either, and
/// `tag:#name`, `path:folder/`, `file:name` and `root:name` (a workspace root;
/// `root:"two words"`) narrow the result. A leading minus excludes what follows it.
pub fn parse_query(input: &str) -> Expr {
    // Each group is one term, or the terms an `OR` joins; a note matches every group.
    let mut groups: Vec<Vec<Term>> = Vec::new();
    // A note is in one of the named roots, so they are alternatives; all else is asked together.
    let mut roots: Vec<Expr> = Vec::new();
    let mut narrowed: Vec<Expr> = Vec::new();
    let tokens = tokenize(input);
    let mut tokens = tokens.iter().peekable();
    // Whether the last token was a term that is looked for, so an `OR` can follow it.
    let mut after_term = false;
    while let Some(token) = tokens.next() {
        if after_term && !token.quoted && !token.negated && token.text == "OR" {
            let next = tokens.peek().filter(|t| !t.negated);
            if let (Some(term), Some(group)) = (next.and_then(|t| text_term(t)), groups.last_mut())
            {
                group.push(term);
                tokens.next();
                continue;
            }
        }
        after_term = false;
        let leaf = if let Some(term) = text_term(token) {
            if !token.negated {
                groups.push(vec![term]);
                after_term = true;
                continue;
            }
            Leaf::Text(term)
        } else {
            match (!token.quoted).then(|| operand(&token.text)).flatten() {
                Some(leaf) => leaf,
                None => continue,
            }
        };
        let is_root = matches!(leaf, Leaf::Root(_));
        let leaf = Expr::Leaf(leaf);
        if token.negated {
            narrowed.push(Expr::Not(Box::new(leaf)));
        } else if is_root {
            roots.push(leaf);
        } else {
            narrowed.push(leaf);
        }
    }
    ignore_wordless(&mut groups);
    let mut parts = Vec::new();
    if !roots.is_empty() {
        parts.push(any_of(roots));
    }
    parts.extend(groups.into_iter().map(|group| {
        any_of(
            group
                .into_iter()
                .map(|t| Expr::Leaf(Leaf::Text(t)))
                .collect(),
        )
    }));
    parts.extend(narrowed);
    Expr::All(parts)
}

/// The one part itself, or any of several.
fn any_of(mut parts: Vec<Expr>) -> Expr {
    match parts.len() {
        1 => parts.remove(0),
        _ => Expr::Any(parts),
    }
}

/// Marks the phrases FTS5 drops: those without a word, when the query has no `OR` and another term
/// has one. Alone, or in a query with an `OR`, such a phrase finds nothing.
fn ignore_wordless(groups: &mut [Vec<Term>]) {
    let has_word = |t: &Term| t.highlight.chars().any(char::is_alphanumeric);
    if groups.iter().any(|g| g.len() > 1) || !groups.iter().flatten().any(has_word) {
        return;
    }
    for term in groups.iter_mut().flatten() {
        term.ignored = !has_word(term);
    }
}

/// The leaf of `tag:`, `path:`, `file:` or `root:`; an empty operand says nothing.
fn operand(token: &str) -> Option<Leaf> {
    let (value, leaf): (String, fn(String) -> Leaf) = if let Some(tag) = token.strip_prefix("tag:")
    {
        let tag = tag.trim_start_matches('#').trim_end_matches('/');
        (super::tags::fold_case(tag), Leaf::Tag)
    } else if let Some(root) = token.strip_prefix("root:") {
        (root.trim().to_lowercase(), Leaf::Root)
    } else if let Some(path) = token.strip_prefix("path:") {
        let path = path.trim_start_matches("./").trim_start_matches('/');
        (path.to_string(), Leaf::Path)
    } else {
        let file = token.strip_prefix("file:")?;
        (file.to_lowercase(), Leaf::File)
    };
    (!value.is_empty()).then(|| leaf(value))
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
