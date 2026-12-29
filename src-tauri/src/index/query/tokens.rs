//! The tokens of a search query: words, the parentheses of groups, scopes and task operators, and
//! property filters.

use super::{Leaf, Scope, MAX_DEPTH};
use crate::index::tags::fold_case;

pub(super) enum Token {
    /// The start of a group; `negated` when a minus leads it, `lead` when an operator does.
    Open {
        negated: bool,
        lead: Option<Lead>,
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

pub(super) struct Word {
    pub(super) text: String,
    /// The word was written in quotes: a phrase, never an operator.
    pub(super) quoted: bool,
    /// The word was written between slashes: a regular expression, without them.
    pub(super) regex: bool,
    /// The word had a leading minus.
    pub(super) negated: bool,
    /// The operator the word stands behind, without parentheses.
    pub(super) lead: Option<Lead>,
    /// The word stands behind or inside them: an operand is text.
    pub(super) literal: bool,
}

/// An operator that leads a word, a phrase or a group.
#[derive(Clone, Copy)]
pub(super) enum Lead {
    /// `line:` or `section:`.
    Piece(Scope),
    /// `task:` (`None`), `task-todo:` (`Some(false)`) or `task-done:` (`Some(true)`).
    Task(Option<bool>),
}

/// An opening parenthesis that no closing one has answered yet.
enum Paren {
    Group,
    /// The group of an operator, such as `line:(` or `task:(`.
    Scope,
    /// Below [`MAX_DEPTH`] groups.
    Dropped,
    /// Inside a word, such as `f(x)`: its closing parenthesis is text too.
    Text,
}

type Chars<'a> = std::iter::Peekable<std::str::Chars<'a>>;

/// A NUL counts as whitespace: FTS5 would read it as the end of the expression.
fn separates(c: char) -> bool {
    c.is_whitespace() || c == '\0'
}

/// The operator of [`Lead`] at `chars`, which then has passed it; `None` before a blank, the end
/// or, inside a group, its `)`: there it is a word.
fn lead_operator(chars: &mut Chars, in_group: bool) -> Option<Lead> {
    [
        ("line:", Lead::Piece(Scope::Line)),
        ("section:", Lead::Piece(Scope::Section)),
        ("task:", Lead::Task(None)),
        ("task-todo:", Lead::Task(Some(false))),
        ("task-done:", Lead::Task(Some(true))),
    ]
    .into_iter()
    .find_map(|(name, lead)| {
        let mut rest = chars.clone();
        if !name.chars().all(|c| rest.next_if_eq(&c).is_some()) {
            return None;
        }
        let &next = rest.peek()?;
        if separates(next) || (next == ')' && in_group) {
            return None;
        }
        *chars = rest;
        Some(lead)
    })
}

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
        name: fold_case(&name),
        value: (!value.is_empty()).then(|| fold_case(&value)),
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

/// The expression between the `/` at `chars`, which then has passed it, and the next `/` without a
/// backslash; `None`, and the slash stays text, unless a blank, `)` or the end follows that one.
fn expression(chars: &mut Chars) -> Option<String> {
    let mut rest = chars.clone();
    rest.next_if_eq(&'/')?;
    let mut pattern = String::new();
    loop {
        match rest.next()? {
            '/' => break,
            '\0' => return None,
            '\\' => {
                pattern.push('\\');
                pattern.push(rest.next_if(|&c| c != '\0')?);
            }
            c => pattern.push(c),
        }
    }
    if rest.peek().is_some_and(|&c| !separates(c) && c != ')') {
        return None;
    }
    *chars = rest;
    Some(pattern)
}

/// Splits on whitespace; a `"…"` text (also directly after an operator or a minus) is one word.
/// A `(` groups and a `[` opens a property filter at the start of a term only, and a `)` ends a
/// group unless it answers a `(` inside a word. A `/` at the start of a term may open an
/// [`expression`], which holds blanks, quotes and parentheses. The operators of [`Lead`] at the start of a term
/// lead what follows; inside them there is no filter and no further such operator.
pub(super) fn tokenize(input: &str) -> Vec<Token> {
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
        if c == ')'
            && matches!(
                parens.last(),
                Some(Paren::Group | Paren::Scope | Paren::Dropped)
            )
        {
            chars.next();
            at_start = false;
            if let Some(Paren::Group | Paren::Scope) = parens.pop() {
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
                && matches!(
                    parens.last(),
                    Some(Paren::Group | Paren::Scope | Paren::Dropped)
                )
            {
                continue;
            }
        }
        let in_scope = parens.iter().any(|p| matches!(p, Paren::Scope));
        let in_group = matches!(
            parens.last(),
            Some(Paren::Group | Paren::Scope | Paren::Dropped)
        );
        let lead = ((at_start || negated) && !in_scope)
            .then(|| lead_operator(&mut chars, in_group))
            .flatten();
        if (at_start || negated || lead.is_some()) && chars.next_if_eq(&'(').is_some() {
            if depth < MAX_DEPTH {
                depth += 1;
                parens.push(match lead {
                    Some(_) => Paren::Scope,
                    None => Paren::Group,
                });
                out.push(Token::Open { negated, lead });
            } else {
                parens.push(Paren::Dropped);
            }
            at_start = true;
            continue;
        }
        let starts_term = at_start || negated;
        at_start = false;
        let literal = in_scope || lead.is_some();
        if starts_term && !literal && chars.peek() == Some(&'[') {
            let mut rest = chars.clone();
            rest.next();
            if let Some(leaf) = property(&mut rest) {
                chars = rest;
                out.push(Token::Filter { leaf, negated });
                continue;
            }
        }
        if starts_term {
            if let Some(text) = expression(&mut chars) {
                out.push(Token::Word(Word {
                    text,
                    quoted: false,
                    regex: true,
                    negated,
                    lead,
                    literal,
                }));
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
            regex: false,
            negated,
            lead,
            literal,
        }));
    }
    out
}
