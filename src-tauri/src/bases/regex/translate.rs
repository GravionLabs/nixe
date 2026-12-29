//! A pattern of JavaScript in the syntax of the crate `regex`. Every character that stands for
//! itself is written as its number, so that nothing of it has a meaning of its own there (`[[]`,
//! `&&`, `--`, `\<`); what the crate reads in another way than JavaScript is written out.

use std::iter::Peekable;
use std::str::Chars;

const DIGIT: &str = "0-9";
const WORD: &str = "0-9A-Za-z_";
const SPACE: &str =
    r"\t-\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";
const LINE_ENDS: &str = r"\n\r\x{2028}\x{2029}";
/// Any character, and none.
const ANY: &str = r"[\x{0}-\x{10FFFF}]";
const NONE: &str = r"[^\x{0}-\x{10FFFF}]";

/// What an escape stands for.
enum Escaped {
    Char(char),
    /// A class of characters: whether it is negated, and its ranges.
    Class(bool, &'static str),
    /// `\p{…}` or `\P{…}`, as it is written.
    Property(String),
    /// `\b` or `\B`, outside of a class.
    Boundary(char),
}

struct Translator<'a> {
    rest: Peekable<Chars<'a>>,
    out: String,
    /// The flags `s` and `u`.
    dot_all: bool,
    unicode: bool,
}

/// The pattern `source` with the flags `s` and `u` for the crate; the others are its options.
pub(super) fn translate(source: &str, dot_all: bool, unicode: bool) -> Result<String, String> {
    if source.is_empty() {
        return Err("the pattern is empty".into());
    }
    let mut translator = Translator {
        rest: source.chars().peekable(),
        out: String::new(),
        dot_all,
        unicode,
    };
    translator.pattern()?;
    Ok(translator.out)
}

fn invalid(what: &str) -> String {
    format!("invalid pattern: {what}")
}

fn unsupported(what: &str) -> String {
    format!("{what} is not supported in a pattern")
}

fn number(c: char) -> String {
    format!(r"\x{{{:X}}}", u32::from(c))
}

impl Translator<'_> {
    fn pattern(&mut self) -> Result<(), String> {
        // Whether there is something a quantifier can repeat.
        let mut repeatable = false;
        while let Some(c) = self.rest.next() {
            let quantifier = match c {
                '*' | '+' | '?' => Some(c.to_string()),
                '{' => self.counts(),
                _ => None,
            };
            if let Some(quantifier) = quantifier {
                if !repeatable {
                    return Err(invalid(&format!("nothing to repeat before `{quantifier}`")));
                }
                self.out.push_str(&quantifier);
                // As few as possible.
                self.out.extend(self.rest.next_if_eq(&'?'));
                repeatable = false;
                continue;
            }
            repeatable = !matches!(c, '^' | '$' | '|' | '(');
            match c {
                '^' | '$' | '|' | ')' => self.out.push(c),
                '(' => self.group()?,
                '[' => self.class()?,
                '.' if self.dot_all => self.out.push_str(ANY),
                '.' => self.out.push_str(&format!("[^{LINE_ENDS}]")),
                '\\' => match self.escape(false)? {
                    Escaped::Char(c) => self.out.push_str(&number(c)),
                    // With the flag `i` other characters would count as `s` and `k`.
                    Escaped::Class(negated, ranges) => {
                        let not = if negated { "^" } else { "" };
                        self.out.push_str(&format!("(?-i:[{not}{ranges}])"));
                    }
                    Escaped::Property(property) => self.out.push_str(&property),
                    Escaped::Boundary(c) => {
                        self.out.push_str(&format!(r"(?-u:\{c})"));
                        repeatable = false;
                    }
                },
                '{' | '}' | ']' if self.unicode => {
                    return Err(invalid(&format!("`{c}` needs a `\\` before it")));
                }
                c => self.out.push_str(&number(c)),
            }
        }
        Ok(())
    }

    /// What follows a `{` when it is a quantifier: `n}`, `n,}` or `n,m}`.
    fn counts(&mut self) -> Option<String> {
        let mut ahead = self.rest.clone();
        let mut counts = String::from("{");
        loop {
            let c = ahead.next()?;
            let after_digit = counts.ends_with(|c: char| c.is_ascii_digit());
            let comma = counts.contains(',');
            counts.push(c);
            match c {
                '0'..='9' => {}
                ',' if after_digit && !comma => {}
                '}' if after_digit || comma => break,
                _ => return None,
            }
        }
        self.rest = ahead;
        Some(counts)
    }

    /// What follows a `(`.
    fn group(&mut self) -> Result<(), String> {
        if self.rest.next_if_eq(&'?').is_none() {
            self.out.push('(');
            return Ok(());
        }
        match self.rest.next() {
            Some(':') => self.out.push_str("(?:"),
            Some(c @ ('=' | '!')) => return Err(unsupported(&format!("look-ahead `(?{c}`"))),
            Some('<') => match self.rest.peek() {
                Some(c @ ('=' | '!')) => {
                    return Err(unsupported(&format!("look-behind `(?<{c}`")));
                }
                // The crate checks the name.
                _ => {
                    self.out.push_str("(?<");
                    loop {
                        match self.rest.next() {
                            Some('>') => break self.out.push('>'),
                            Some(c) if c.is_alphanumeric() || c == '_' => self.out.push(c),
                            _ => return Err(invalid("wrong name of a group")),
                        }
                    }
                }
            },
            Some(c) => return Err(unsupported(&format!("the group `(?{c}`"))),
            None => return Err(invalid("a group is not closed")),
        }
        Ok(())
    }

    /// What follows a `[`.
    fn class(&mut self) -> Result<(), String> {
        let negated = self.rest.next_if_eq(&'^').is_some();
        if self.rest.next_if_eq(&']').is_some() {
            self.out.push_str(if negated { ANY } else { NONE });
            return Ok(());
        }
        self.out.push_str(if negated { "[^" } else { "[" });
        while self.rest.next_if_eq(&']').is_none() {
            let from = self.class_item()?;
            let mut ahead = self.rest.clone();
            let ranged = ahead.next() == Some('-') && ahead.peek().is_some_and(|c| *c != ']');
            if !ranged {
                self.push_item(&from);
                continue;
            }
            self.rest = ahead;
            let to = self.class_item()?;
            if let (Escaped::Char(from), Escaped::Char(to)) = (&from, &to) {
                if from > to {
                    return Err(invalid(&format!("the range `{from}-{to}` is out of order")));
                }
                let range = format!("{}-{}", number(*from), number(*to));
                self.out.push_str(&range);
                continue;
            }
            if self.unicode {
                return Err(invalid("a range needs a character at both ends"));
            }
            // The `-` next to a class such as `\d` stands for itself.
            for item in [from, Escaped::Char('-'), to] {
                self.push_item(&item);
            }
        }
        self.out.push(']');
        Ok(())
    }

    /// One character or escape of a class.
    fn class_item(&mut self) -> Result<Escaped, String> {
        match self.rest.next() {
            Some('\\') => self.escape(true),
            Some(c) => Ok(Escaped::Char(c)),
            None => Err(invalid("a class is not closed")),
        }
    }

    fn push_item(&mut self, item: &Escaped) {
        match item {
            Escaped::Char(c) | Escaped::Boundary(c) => self.out.push_str(&number(*c)),
            Escaped::Class(false, ranges) => self.out.push_str(ranges),
            Escaped::Class(true, ranges) => self.out.push_str(&format!("[^{ranges}]")),
            Escaped::Property(property) => self.out.push_str(property),
        }
    }

    /// What follows a `\`, inside or outside of a class.
    fn escape(&mut self, in_class: bool) -> Result<Escaped, String> {
        let Some(c) = self.rest.next() else {
            return Err(invalid("nothing follows the last `\\`"));
        };
        Ok(match c {
            'd' | 'D' => Escaped::Class(c == 'D', DIGIT),
            'w' | 'W' => Escaped::Class(c == 'W', WORD),
            's' | 'S' => Escaped::Class(c == 'S', SPACE),
            'b' if in_class => Escaped::Char('\u{8}'),
            'b' | 'B' if !in_class => Escaped::Boundary(c),
            'n' => Escaped::Char('\n'),
            'r' => Escaped::Char('\r'),
            't' => Escaped::Char('\t'),
            'v' => Escaped::Char('\u{B}'),
            'f' => Escaped::Char('\u{C}'),
            '0' if !self.rest.peek().is_some_and(char::is_ascii_digit) => Escaped::Char('\0'),
            '1'..='9' if !in_class => {
                return Err(unsupported(&format!("the reference `\\{c}` to a group")));
            }
            'k' if !in_class => return Err(unsupported("the reference `\\k` to a group")),
            '0'..='9' => return Err(unsupported(&format!("the escape `\\{c}` of a number"))),
            'c' => match self.rest.next() {
                Some(letter) if letter.is_ascii_alphabetic() => {
                    Escaped::Char(char::from(letter as u8 % 32))
                }
                _ => return Err(invalid("`\\c` needs a letter")),
            },
            'x' => Escaped::Char(
                self.code(2)
                    .and_then(char::from_u32)
                    .ok_or_else(|| invalid("`\\x` needs two hexadecimal digits"))?,
            ),
            'u' => Escaped::Char(self.unicode_escape().ok_or_else(|| {
                invalid("`\\u` needs the four hexadecimal digits of a character")
            })?),
            'p' | 'P' => self.property(c)?,
            c if self.unicode && (c.is_alphanumeric() || c == '_') => {
                return Err(invalid(&format!("unknown escape `\\{c}`")));
            }
            c => Escaped::Char(c),
        })
    }

    /// The number of `digits` hexadecimal digits.
    fn code(&mut self, digits: usize) -> Option<u32> {
        (0..digits).try_fold(0, |code, _| {
            Some(code * 16 + self.rest.next()?.to_digit(16)?)
        })
    }

    /// What follows `\u`: `XXXX`, two of them for a character beyond these, or `{…}`.
    fn unicode_escape(&mut self) -> Option<char> {
        if self.rest.next_if_eq(&'{').is_some() {
            let mut code: Option<u32> = None;
            while self.rest.next_if_eq(&'}').is_none() {
                let digit = self.rest.next()?.to_digit(16)?;
                code = Some(code.unwrap_or(0).checked_mul(16)?.checked_add(digit)?);
            }
            return char::from_u32(code?);
        }
        let first = self.code(4)?;
        if !(0xD800..0xDC00).contains(&first) {
            return char::from_u32(first);
        }
        if (self.rest.next(), self.rest.next()) != (Some('\\'), Some('u')) {
            return None;
        }
        let units = [
            u16::try_from(first).ok()?,
            u16::try_from(self.code(4)?).ok()?,
        ];
        char::decode_utf16(units).next()?.ok()
    }

    /// `\p{…}`: the crate knows the same categories and scripts.
    fn property(&mut self, c: char) -> Result<Escaped, String> {
        if !self.unicode {
            return Err(invalid(&format!("`\\{c}` needs the flag `u`")));
        }
        let mut written = format!(r"\{c}");
        if self.rest.next_if_eq(&'{').is_none() {
            return Err(invalid(&format!("`\\{c}` needs a name in `{{…}}`")));
        }
        written.push('{');
        loop {
            match self.rest.next() {
                Some('}') => break written.push('}'),
                Some(c) if c.is_ascii_alphanumeric() || c == '_' || c == '=' => written.push(c),
                _ => return Err(invalid(&format!("wrong name in `\\{c}{{…}}`"))),
            }
        }
        Ok(Escaped::Property(written))
    }
}
