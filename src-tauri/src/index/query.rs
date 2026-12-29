//! The syntax of a search query: words, phrases, `OR`, a leading minus, parentheses, the
//! operands `tag:`, `path:`, `file:` and `root:`, the property filters `[name]` and
//! `[name:value]`, the scopes `line:` and `section:` and the task operators `task:`,
//! `task-todo:` and `task-done:` and `/regular expressions/`. Everything else is text: every word
//! and phrase is quoted before it reaches FTS5, so no input can break a `MATCH` expression.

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
    /// A `/regular expression/` over the text of a note.
    Regex(Pattern),
    /// A `tag:` operand without `#`, case-folded.
    Tag(String),
    /// A `path:` operand: a vault-relative prefix.
    Path(String),
    /// A `file:` operand, lower-cased: a part of the file name.
    File(String),
    /// A `root:` operand (#117): the name of a workspace root, lower-cased.
    Root(String),
    /// A `[name]` or `[name:value]` filter on the frontmatter, both case-folded.
    Property {
        name: String,
        value: Option<String>,
    },
    /// `line:` or `section:`: one piece of the note satisfies `inner`, whose leaves are all
    /// [`Leaf::Text`] or [`Leaf::Regex`].
    Scoped {
        scope: Scope,
        inner: Box<Expr>,
    },
    /// `task:`, `task-todo:` or `task-done:`: the text of one task satisfies `inner`, whose leaves
    /// are all [`Leaf::Text`] or [`Leaf::Regex`]. An empty [`Expr::All`] asks for any task.
    Task {
        /// Open tasks only (`Some(false)`), done ones only (`Some(true)`) or both.
        done: Option<bool>,
        inner: Box<Expr>,
    },
}

/// The pieces of a note a [`Leaf::Scoped`] asks about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Line,
    /// A heading with the text up to the next one; see `meta::sections`.
    Section,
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
    /// The words and phrases the query looks for, also inside `line:`, `section:` and `task:`:
    /// those that are not below a "not".
    pub fn terms(&self) -> Vec<&Term> {
        self.leaves()
            .into_iter()
            .flat_map(|leaf| match leaf {
                Leaf::Text(term) => vec![term],
                Leaf::Scoped { inner, .. } | Leaf::Task { inner, .. } => inner.terms(),
                _ => Vec::new(),
            })
            .collect()
    }

    /// The expressions the query looks for, also inside `line:`, `section:` and `task:`: those
    /// that are not below a "not".
    pub fn patterns(&self) -> Vec<&Pattern> {
        self.leaves()
            .into_iter()
            .flat_map(|leaf| match leaf {
                Leaf::Regex(pattern) => vec![pattern],
                Leaf::Scoped { inner, .. } | Leaf::Task { inner, .. } => inner.patterns(),
                _ => Vec::new(),
            })
            .collect()
    }

    /// Whether any leaf is an expression, also below a "not".
    pub(super) fn has_pattern(&self) -> bool {
        self.any_leaf(&|leaf| matches!(leaf, Leaf::Regex(_)))
    }

    /// Why the first expression that cannot be searched for is none, also below a "not".
    pub(super) fn pattern_error(&self) -> Option<&str> {
        match self {
            Expr::All(parts) | Expr::Any(parts) => parts.iter().find_map(Expr::pattern_error),
            Expr::Not(part) => part.pattern_error(),
            Expr::Leaf(Leaf::Regex(pattern)) => pattern.error(),
            Expr::Leaf(Leaf::Scoped { inner, .. } | Leaf::Task { inner, .. }) => {
                inner.pattern_error()
            }
            Expr::Leaf(_) => None,
        }
    }

    fn any_leaf(&self, is: &dyn Fn(&Leaf) -> bool) -> bool {
        match self {
            Expr::All(parts) | Expr::Any(parts) => parts.iter().any(|p| p.any_leaf(is)),
            Expr::Not(part) => part.any_leaf(is),
            Expr::Leaf(Leaf::Scoped { inner, .. } | Leaf::Task { inner, .. }) => inner.any_leaf(is),
            Expr::Leaf(leaf) => is(leaf),
        }
    }

    /// The leaves that are not below a "not".
    pub fn leaves(&self) -> Vec<&Leaf> {
        match self {
            Expr::All(parts) | Expr::Any(parts) => parts.iter().flat_map(Expr::leaves).collect(),
            Expr::Leaf(leaf) => vec![leaf],
            Expr::Not(_) => Vec::new(),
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

mod pattern;
mod tokens;

pub use pattern::Pattern;
use tokens::{tokenize, Lead, Token, Word};

/// Groups nested deeper than this are not opened: their parentheses say nothing.
const MAX_DEPTH: usize = 64;

type Tokens = std::iter::Peekable<std::vec::IntoIter<Token>>;

/// The word or phrase of a token; `None` for an operand and for a token without anything to find.
fn text_term(token: &Word) -> Option<Term> {
    if token.quoted {
        let words = token.text.split_whitespace().collect::<Vec<_>>().join(" ");
        return (!words.is_empty()).then(|| Term {
            fts: format!("\"{}\"", words.replace('"', "\"\"")),
            highlight: words.to_lowercase(),
            ignored: false,
        });
    }
    let is_operand = |op: &&str| token.text.starts_with(*op);
    if !token.literal && ["tag:", "path:", "file:", "root:"].iter().any(is_operand) {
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
/// text"` matches exactly as a phrase, an upper-case `OR` between two terms or groups asks for
/// either, parentheses group, and `tag:#name`, `path:folder/`, `file:name` and `root:name` (a
/// workspace root; `root:"two words"`) narrow the result, as `[property]` and `[property:value]`
/// do. `line:` and `section:` before a word, a phrase or a group ask for one line or section that
/// satisfies it, where operands are text. `task:`, `task-todo:` (open) and `task-done:` (done) do the
/// same for the text of one task, and `""` asks for any. A term between two slashes is a regular
/// expression. A leading minus excludes what follows it.
/// A group that is not closed ends with the query.
pub fn parse_query(input: &str) -> Expr {
    let mut tokens = tokenize(input).into_iter().peekable();
    let mut has_or = false;
    let mut expr = Expr::All(sequence(&mut tokens, &mut has_or));
    // FTS5 drops a phrase without a word from an implicit `AND`, but not beside an `OR`.
    let has_word = |t: &Term| t.highlight.chars().any(char::is_alphanumeric);
    if !has_or && expr.terms().into_iter().any(has_word) {
        ignore_wordless(&mut expr);
    }
    expr
}

/// The parts of a group, or of the whole query, up to its end; a note matches all of them.
fn sequence(tokens: &mut Tokens, has_or: &mut bool) -> Vec<Expr> {
    // Each chain is one term or group, or those an `OR` joins.
    let mut chains: Vec<Vec<Expr>> = Vec::new();
    // Whether the last one can be joined, so an `OR` can follow it.
    let mut joinable = false;
    while let Some(token) = tokens.next() {
        match &token {
            Token::Close => break,
            Token::Word(word)
                if joinable
                    && !word.quoted
                    && !word.regex
                    && !word.negated
                    && word.lead.is_none()
                    && word.text == "OR" =>
            {
                let next = tokens.next_if(|t| {
                    matches!(
                        t,
                        Token::Open { negated: false, .. }
                            | Token::Filter { negated: false, .. }
                            | Token::Word(Word { negated: false, .. })
                    )
                });
                if let Some(next) = next {
                    let other = part(next, tokens, has_or);
                    match (other, chains.last_mut()) {
                        (Some(other), Some(chain)) => {
                            chain.push(other);
                            *has_or = true;
                        }
                        // Nothing to join: the `OR` is a word.
                        _ => {
                            chains.extend(part(token, tokens, has_or).map(|p| vec![p]));
                            joinable = false;
                        }
                    }
                    continue;
                }
            }
            _ => {}
        }
        let negated = matches!(
            token,
            Token::Open { negated: true, .. }
                | Token::Filter { negated: true, .. }
                | Token::Word(Word { negated: true, .. })
        );
        let found = part(token, tokens, has_or);
        joinable = found.is_some() && !negated;
        chains.extend(found.map(|p| vec![p]));
    }
    // A note is in one of the named roots, so they are alternatives; all else is asked together.
    let mut roots = Vec::new();
    let mut texts = Vec::new();
    let mut narrowed = Vec::new();
    for mut chain in chains {
        if chain
            .iter()
            .all(|e| only(e, |l| matches!(l, Leaf::Root(_))))
        {
            roots.append(&mut chain);
            continue;
        }
        let joined = any_of(chain);
        if only(&joined, |l| matches!(l, Leaf::Text(_))) {
            texts.push(joined);
        } else {
            narrowed.push(joined);
        }
    }
    let mut parts = Vec::new();
    if !roots.is_empty() {
        parts.push(any_of(roots));
    }
    parts.extend(texts);
    parts.extend(narrowed);
    // An expression reads the text of every note that is left, so all other parts narrow first.
    parts.sort_by_key(Expr::has_pattern);
    parts
}

/// What the term or group starting with `token` asks; `None` when it says nothing.
fn part(token: Token, tokens: &mut Tokens, has_or: &mut bool) -> Option<Expr> {
    let (expr, negated) = match token {
        Token::Open { negated, lead } => {
            let mut parts = sequence(tokens, has_or);
            let expr = match parts.len() {
                0 => return None,
                1 => parts.remove(0),
                _ => Expr::All(parts),
            };
            (led(lead, expr), negated)
        }
        Token::Word(word) => {
            let any_task = matches!(word.lead, Some(Lead::Task(_)))
                && word.quoted
                && word.text.trim().is_empty();
            let expr = if any_task {
                Expr::All(Vec::new())
            } else if word.regex {
                Expr::Leaf(Leaf::Regex(Pattern::new(&word.text)))
            } else {
                Expr::Leaf(match text_term(&word) {
                    Some(term) => Leaf::Text(term),
                    None => (!word.quoted && !word.literal)
                        .then(|| operand(&word.text))
                        .flatten()?,
                })
            };
            (led(word.lead, expr), word.negated)
        }
        Token::Filter { leaf, negated } => (Expr::Leaf(leaf), negated),
        Token::Close => return None,
    };
    Some(if negated {
        Expr::Not(Box::new(expr))
    } else {
        expr
    })
}

/// `expr` asked of one line, section or task, when an operator leads it.
fn led(lead: Option<Lead>, expr: Expr) -> Expr {
    let inner = |expr| Box::new(expr);
    Expr::Leaf(match lead {
        Some(Lead::Piece(scope)) => Leaf::Scoped {
            scope,
            inner: inner(expr),
        },
        Some(Lead::Task(done)) => Leaf::Task {
            done,
            inner: inner(expr),
        },
        None => return expr,
    })
}

/// Whether `expr` is a leaf of one kind, or alternatives of it.
fn only(expr: &Expr, kind: fn(&Leaf) -> bool) -> bool {
    match expr {
        Expr::Leaf(leaf) => kind(leaf),
        Expr::Any(parts) => parts.iter().all(|p| only(p, kind)),
        Expr::All(_) | Expr::Not(_) => false,
    }
}

/// The one part itself, or any of several.
fn any_of(mut parts: Vec<Expr>) -> Expr {
    match parts.len() {
        1 => parts.remove(0),
        _ => Expr::Any(parts),
    }
}

/// Marks the phrases FTS5 drops: those without a word that are not below a "not".
fn ignore_wordless(expr: &mut Expr) {
    match expr {
        Expr::All(parts) | Expr::Any(parts) => parts.iter_mut().for_each(ignore_wordless),
        Expr::Leaf(Leaf::Text(term)) => {
            term.ignored = !term.highlight.chars().any(char::is_alphanumeric);
        }
        Expr::Leaf(Leaf::Scoped { inner, .. } | Leaf::Task { inner, .. }) => ignore_wordless(inner),
        Expr::Leaf(_) | Expr::Not(_) => {}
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
