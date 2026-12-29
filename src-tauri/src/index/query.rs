//! The syntax of a search query: words, phrases, `OR`, a leading minus, parentheses, the
//! operands `tag:`, `path:`, `file:` and `root:` and the property filters `[name]` and
//! `[name:value]`. Everything else is text: every word and phrase is quoted before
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
    /// A `[name]` or `[name:value]` filter on the frontmatter, both case-folded.
    Property {
        name: String,
        value: Option<String>,
    },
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

/// Groups nested deeper than this are not opened: their parentheses say nothing.
const MAX_DEPTH: usize = 64;

enum Token {
    /// The start of a group; `negated` when a minus leads it.
    Open {
        negated: bool,
    },
    /// The end of the last open group.
    Close,
    /// A property filter; `negated` when a minus leads it.
    Filter {
        leaf: Leaf,
        negated: bool,
    },
    Word(Word),
}

struct Word {
    text: String,
    /// The word was written in quotes: a phrase, never an operator.
    quoted: bool,
    /// The word had a leading minus.
    negated: bool,
}

/// An opening parenthesis that no closing one has answered yet.
enum Paren {
    Group,
    /// Below [`MAX_DEPTH`] groups.
    Dropped,
    /// Inside a word, such as `f(x)`: its closing parenthesis is text too.
    Text,
}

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
/// text"` matches exactly as a phrase, an upper-case `OR` between two terms or groups asks for
/// either, parentheses group, and `tag:#name`, `path:folder/`, `file:name` and `root:name` (a
/// workspace root; `root:"two words"`) narrow the result, as `[property]` and `[property:value]`
/// do. A leading minus excludes what follows it.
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
            Token::Word(word) if joinable && !word.quoted && !word.negated && word.text == "OR" => {
                let next = tokens.next_if(|t| {
                    matches!(
                        t,
                        Token::Open { negated: false }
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
            Token::Open { negated: true }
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
    parts
}

/// What the term or group starting with `token` asks; `None` when it says nothing.
fn part(token: Token, tokens: &mut Tokens, has_or: &mut bool) -> Option<Expr> {
    let (expr, negated) = match token {
        Token::Open { negated } => {
            let mut parts = sequence(tokens, has_or);
            let expr = match parts.len() {
                0 => return None,
                1 => parts.remove(0),
                _ => Expr::All(parts),
            };
            (expr, negated)
        }
        Token::Word(word) => {
            let leaf = match text_term(&word) {
                Some(term) => Leaf::Text(term),
                None => (!word.quoted).then(|| operand(&word.text)).flatten()?,
            };
            (Expr::Leaf(leaf), word.negated)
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

/// A NUL counts as whitespace: FTS5 would read it as the end of the expression.
fn separates(c: char) -> bool {
    c.is_whitespace() || c == '\0'
}

type Chars<'a> = std::iter::Peekable<std::str::Chars<'a>>;

/// The property filter after a `[`, which `chars` then has passed; `None` when the bracket stays
/// text. A filter has a name, no `[` outside quotes, and a blank, `)` or the end after its `]`.
fn property(chars: &mut Chars) -> Option<Leaf> {
    let mut rest = chars.clone();
    let (name, end) = filter_part(&mut rest, false)?;
    let value = match end {
        ':' => filter_part(&mut rest, true)?.0,
        _ => String::new(),
    };
    if name.is_empty() || rest.peek().is_some_and(|&c| !separates(c) && c != ')') {
        return None;
    }
    *chars = rest;
    Some(Leaf::Property {
        name: super::tags::fold_case(&name),
        value: (!value.is_empty()).then(|| super::tags::fold_case(&value)),
    })
}

/// The name or the value of a filter, without the blanks around it, and the character that ends it:
/// `]`, or the first `:` after a name. A value in quotes may hold `]`, `:` and `[`.
fn filter_part(chars: &mut Chars, is_value: bool) -> Option<(String, char)> {
    let mut text = String::new();
    while let Some(c) = chars.next() {
        match c {
            ']' => return Some((text.trim().to_string(), c)),
            ':' if !is_value => return Some((text.trim().to_string(), c)),
            '[' | '\0' => return None,
            '"' if is_value && text.trim().is_empty() => {
                let mut quoted = String::new();
                loop {
                    match chars.next()? {
                        '"' => break,
                        '\0' => return None,
                        c => quoted.push(c),
                    }
                }
                while chars.next_if(|c| c.is_whitespace()).is_some() {}
                return (chars.next()? == ']').then_some((quoted, ']'));
            }
            _ => text.push(c),
        }
    }
    None
}

/// Splits on whitespace; a `"…"` text (also directly after an operator or a minus) is one word.
/// A `(` groups and a `[` opens a property filter at the start of a term only, and a `)` ends a
/// group unless it answers a `(` inside a word.
fn tokenize(input: &str) -> Vec<Token> {
    let mut out = Vec::new();
    let mut parens: Vec<Paren> = Vec::new();
    let mut depth = 0;
    let mut at_start = true;
    let mut chars = input.chars().peekable();
    while let Some(&c) = chars.peek() {
        if separates(c) {
            chars.next();
            at_start = true;
            continue;
        }
        if c == ')' && matches!(parens.last(), Some(Paren::Group | Paren::Dropped)) {
            chars.next();
            at_start = false;
            if let Some(Paren::Group) = parens.pop() {
                depth -= 1;
                out.push(Token::Close);
            }
            continue;
        }
        let negated = c == '-';
        if negated {
            chars.next();
            // A minus right before the end of a group excludes nothing.
            if chars.peek() == Some(&')')
                && matches!(parens.last(), Some(Paren::Group | Paren::Dropped))
            {
                continue;
            }
        }
        if (at_start || negated) && chars.next_if_eq(&'(').is_some() {
            if depth < MAX_DEPTH {
                depth += 1;
                parens.push(Paren::Group);
                out.push(Token::Open { negated });
            } else {
                parens.push(Paren::Dropped);
            }
            at_start = true;
            continue;
        }
        let starts_term = at_start || negated;
        at_start = false;
        if starts_term && chars.peek() == Some(&'[') {
            let mut rest = chars.clone();
            rest.next();
            if let Some(leaf) = property(&mut rest) {
                chars = rest;
                out.push(Token::Filter { leaf, negated });
                continue;
            }
        }
        let quoted = chars.next_if_eq(&'"').is_some();
        let mut text = String::new();
        if quoted {
            text.extend(chars.by_ref().take_while(|&c| c != '"' && c != '\0'));
        } else {
            while let Some(&c) = chars.peek() {
                if separates(c) {
                    break;
                }
                match (c, parens.last()) {
                    ('(', _) => parens.push(Paren::Text),
                    (')', Some(Paren::Text)) => {
                        parens.pop();
                    }
                    (')', Some(_)) => break,
                    _ => {}
                }
                chars.next();
                if c == '"' && text.ends_with(':') {
                    // `root:"two words"`: the quoted text belongs to the operator.
                    text.extend(chars.by_ref().take_while(|&c| c != '"' && c != '\0'));
                    break;
                }
                text.push(c);
            }
        }
        out.push(Token::Word(Word {
            text,
            quoted,
            negated,
        }));
    }
    out
}
