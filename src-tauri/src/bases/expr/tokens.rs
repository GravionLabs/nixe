//! The tokens of an expression.

/// Most tokens of one expression; also bounds the depth of the tree.
const MAX_TOKENS: usize = 500;

/// Every symbol; the longer ones first.
const SYMBOLS: &[&str] = &[
    "||", "&&", "==", "!=", "<=", ">=", "<", ">", "+", "-", "*", "/", "%", "!", "(", ")", "[", "]",
    ",", ".",
];

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Token {
    Text(String),
    Number(f64),
    Name(String),
    Symbol(&'static str),
    /// A regular expression and its flags.
    Pattern(String, String),
}

pub(super) fn describe(token: &Token) -> String {
    match token {
        Token::Text(s) => format!("\"{s}\""),
        Token::Number(n) => format!("`{n}`"),
        Token::Name(s) => format!("`{s}`"),
        Token::Symbol(s) => format!("`{s}`"),
        Token::Pattern(source, flags) => format!("`/{source}/{flags}`"),
    }
}

pub(super) fn tokens(source: &str) -> Result<Vec<Token>, String> {
    let mut out = Vec::new();
    let mut rest = source.trim_start();
    while let Some(c) = rest.chars().next() {
        let used = if c == '"' || c == '\'' {
            let (text, used) = string(rest, c)?;
            out.push(Token::Text(text));
            used
        } else if c.is_ascii_digit() {
            let mut end = digits(rest, 0);
            if rest[end..].starts_with('.') && digits(rest, end + 1) > end + 1 {
                end = digits(rest, end + 1);
            }
            let number = rest[..end]
                .parse()
                .map_err(|_| format!("syntax error: invalid number `{}`", &rest[..end]))?;
            out.push(Token::Number(number));
            end
        } else if c.is_alphabetic() || c == '_' || c == '$' {
            let end = rest
                .find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$'))
                .unwrap_or(rest.len());
            out.push(Token::Name(rest[..end].to_string()));
            end
        } else if c == '/' && value_expected(out.last()) {
            let end = pattern_end(rest)?;
            let flags = rest[end..]
                .find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$'))
                .map_or(rest.len(), |length| end + length);
            out.push(Token::Pattern(
                rest[1..end - 1].to_string(),
                rest[end..flags].to_string(),
            ));
            flags
        } else if let Some(symbol) = SYMBOLS.iter().find(|s| rest.starts_with(**s)) {
            out.push(Token::Symbol(symbol));
            symbol.len()
        } else {
            return Err(format!("syntax error: unexpected `{c}`"));
        };
        if out.len() > MAX_TOKENS {
            return Err("syntax error: the expression is too long".into());
        }
        rest = rest[used..].trim_start();
    }
    Ok(out)
}

/// Whether a value follows the token `last`, so that a `/` starts a pattern; else it divides.
fn value_expected(last: Option<&Token>) -> bool {
    match last {
        None => true,
        Some(Token::Symbol(symbol)) => !matches!(*symbol, ")" | "]"),
        Some(_) => false,
    }
}

/// The position behind the `/` that closes the pattern at the start of `s`: not one after a `\`
/// or inside `[…]`.
fn pattern_end(s: &str) -> Result<usize, String> {
    let mut in_class = false;
    let mut chars = s.char_indices().skip(1);
    while let Some((i, c)) = chars.next() {
        match c {
            '\\' => drop(chars.next()),
            '[' => in_class = true,
            ']' => in_class = false,
            '/' if !in_class => return Ok(i + 1),
            _ => {}
        }
    }
    Err("syntax error: a pattern is not closed".into())
}

/// The end of the run of digits that starts at `from`.
fn digits(s: &str, from: usize) -> usize {
    from + s[from..].bytes().take_while(u8::is_ascii_digit).count()
}

/// The string literal at the start of `s`, and the bytes it takes.
fn string(s: &str, quote: char) -> Result<(String, usize), String> {
    let mut out = String::new();
    let mut chars = s.char_indices().skip(1);
    while let Some((i, c)) = chars.next() {
        if c == quote {
            return Ok((out, i + 1));
        }
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some((_, 'n')) => out.push('\n'),
            Some((_, 't')) => out.push('\t'),
            Some((_, other)) => out.push(other),
            None => break,
        }
    }
    Err("syntax error: a string is not closed".into())
}
