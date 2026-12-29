//! The parser: the tokens of an expression as its tree.

use std::hash::{DefaultHasher, Hash, Hasher};

use super::super::functions::{Global, Method};
use super::super::regex::Patterns;
use super::tokens::{describe, Token};
use super::{Each, Expr, Field, Function, ListFunction, Local, Op, Search, SearchFunction};

/// Most nested parentheses, lists, calls and unary operators.
const MAX_DEPTH: usize = 50;

/// The binary operators, loosest binding first (the precedence of JavaScript).
const LEVELS: &[&[(&str, Op)]] = &[
    &[("||", Op::Or)],
    &[("&&", Op::And)],
    &[("==", Op::Eq), ("!=", Op::Ne)],
    &[("<=", Op::Le), (">=", Op::Ge), ("<", Op::Lt), (">", Op::Gt)],
    &[("+", Op::Add), ("-", Op::Sub)],
    &[("*", Op::Mul), ("/", Op::Div), ("%", Op::Rem)],
];

/// Where a pattern can be written.
const PATTERN_USE: &str =
    "can only be used as `/a/.matches(text)`, `text.replace(/a/, …)` or `text.split(/a/)`";

/// Which names stand for the item of a list function, where the parser is.
#[derive(Clone, Copy)]
pub(super) enum Locals {
    None,
    /// `value` and `index`, in `filter` and `map`.
    Item,
    /// Also `acc`, in `reduce`.
    Fold,
}

impl Locals {
    fn get(self, name: &str) -> Option<Local> {
        match (self, name) {
            (Locals::Item | Locals::Fold, "value") => Some(Local::Value),
            (Locals::Item | Locals::Fold, "index") => Some(Local::Index),
            (Locals::Fold, "acc") => Some(Local::Acc),
            _ => None,
        }
    }
}

pub(super) struct Parser<'p> {
    pub(super) tokens: Vec<Token>,
    pub(super) next: usize,
    pub(super) depth: usize,
    pub(super) locals: Locals,
    /// The hash of the formula or filter.
    pub(super) origin: u64,
    /// The calls of `random()` so far.
    pub(super) randoms: usize,
    pub(super) patterns: &'p Patterns,
    /// Whether this is a summary formula.
    pub(super) summary: bool,
}

impl Parser<'_> {
    pub(super) fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.next)
    }

    fn take(&mut self) -> Option<Token> {
        let token = self.tokens.get(self.next).cloned();
        self.next += 1;
        token
    }

    fn eat(&mut self, symbol: &str) -> bool {
        let found = matches!(self.peek(), Some(Token::Symbol(s)) if *s == symbol);
        if found {
            self.next += 1;
        }
        found
    }

    fn expect(&mut self, symbol: &str) -> Result<(), String> {
        if self.eat(symbol) {
            return Ok(());
        }
        Err(match self.peek() {
            Some(token) => format!(
                "syntax error: expected `{symbol}`, found {}",
                describe(token)
            ),
            None => format!("syntax error: expected `{symbol}` at the end"),
        })
    }

    /// The expression of the operators of `LEVELS[level]` and tighter ones.
    pub(super) fn binary(&mut self, level: usize) -> Result<Expr, String> {
        let Some(operators) = LEVELS.get(level) else {
            return self.unary();
        };
        let mut left = self.binary(level + 1)?;
        while let Some(&(_, op)) = operators.iter().find(|(symbol, _)| self.eat(symbol)) {
            let right = self.binary(level + 1)?;
            left = Expr::Binary(op, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn unary(&mut self) -> Result<Expr, String> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err("syntax error: the expression is nested too deeply".into());
        }
        let expr = if self.eat("!") {
            Expr::Not(Box::new(self.unary()?))
        } else if self.eat("-") {
            Expr::Negate(Box::new(self.unary()?))
        } else {
            self.postfix()?
        };
        self.depth -= 1;
        Ok(expr)
    }

    /// A primary expression and the fields, items and functions of its value.
    fn postfix(&mut self) -> Result<Expr, String> {
        let mut expr = self.primary()?;
        loop {
            if self.eat("[") {
                let key = self.binary(0)?;
                self.expect("]")?;
                expr = Expr::Item(Box::new(expr), Box::new(key));
                continue;
            }
            if !self.eat(".") {
                return Ok(expr);
            }
            let Some(Token::Name(name)) = self.take() else {
                return Err("syntax error: expected a name after `.`".into());
            };
            expr = if !self.eat("(") {
                Expr::Field(Box::new(expr), name)
            } else if matches!(name.as_str(), "filter" | "map" | "reduce") {
                self.each(expr, &name)?
            } else if self.at_pattern_argument(&name) {
                self.search(expr, &name)?
            } else {
                if name == "matches" {
                    return Err("`matches` is a function of a pattern: `/a/.matches(text)`".into());
                }
                let (method, min, max) =
                    Method::from_name(&name).ok_or_else(|| format!("unknown function `{name}`"))?;
                let args = self.arguments(&name, min, max)?;
                Expr::Method(Box::new(expr), method, args)
            };
        }
    }

    /// The list function `name` of `list`, after its `(`. Only its first argument is evaluated
    /// for each item; its names hide those of a list function around it.
    fn each(&mut self, list: Expr, name: &str) -> Result<Expr, String> {
        let outer = self.locals;
        let (locals, count) = match name {
            "reduce" => (Locals::Fold, 2),
            _ => (Locals::Item, 1),
        };
        let mut args = Vec::new();
        if !matches!(self.peek(), Some(Token::Symbol(")"))) {
            self.locals = locals;
            args.push(self.binary(0)?);
            self.locals = outer;
            if !self.eat(",") && !matches!(self.peek(), Some(Token::Symbol(")"))) {
                self.expect(")")?;
            }
        }
        args.extend(self.items(")")?);
        let mut args = counted(args, name, count, count)?.into_iter();
        let (Some(body), start) = (args.next(), args.next()) else {
            return Err(format!("`{name}` needs an expression"));
        };
        let function = match (name, start) {
            (_, Some(start)) => ListFunction::Reduce(start),
            ("filter", None) => ListFunction::Filter,
            (_, None) => ListFunction::Map,
        };
        Ok(Expr::Each(Box::new(Each {
            list,
            function,
            body,
        })))
    }

    /// Whether `replace` or `split` is called with a pattern, which is no value of its own there.
    fn at_pattern_argument(&self, name: &str) -> bool {
        let after = self.tokens.get(self.next + 1);
        matches!(name, "replace" | "split")
            && matches!(self.peek(), Some(Token::Pattern(..)))
            && matches!(after, Some(Token::Symbol("," | ")")))
    }

    /// `text.replace(pattern, …)` or `text.split(pattern, …)`, after the `(`.
    fn search(&mut self, text: Expr, name: &str) -> Result<Expr, String> {
        let Some(Token::Pattern(source, flags)) = self.take() else {
            return Err(format!("`{name}` needs a pattern"));
        };
        let mut args = Vec::new();
        if self.eat(",") {
            args = self.items(")")?;
        } else {
            self.expect(")")?;
        }
        // The pattern is the first argument.
        let wrong = match (name, args.len()) {
            ("replace", 1) | ("split", 0 | 1) => None,
            ("replace", _) => Some("exactly 2 arguments"),
            _ => Some("1 to 2 arguments"),
        };
        if let Some(wanted) = wrong {
            return Err(format!("`{name}` needs {wanted}"));
        }
        let arg = args.pop().unwrap_or(Expr::Null);
        Ok(Expr::Search(Box::new(Search {
            pattern: self.patterns.compile(&source, &flags)?,
            text,
            function: if name == "replace" {
                SearchFunction::Replace(arg)
            } else {
                SearchFunction::Split(arg)
            },
        })))
    }

    /// `.matches(text)` after the pattern `/source/flags`; it can stand nowhere else.
    fn matches(&mut self, source: &str, flags: &str) -> Result<Expr, String> {
        let called = self.eat(".")
            && matches!(self.take(), Some(Token::Name(name)) if name == "matches")
            && self.eat("(");
        if !called {
            return Err(format!("the pattern `/{source}/{flags}` {PATTERN_USE}"));
        }
        let text = self.arguments("matches", 1, 1)?.pop();
        Ok(Expr::Search(Box::new(Search {
            pattern: self.patterns.compile(source, flags)?,
            text: text.unwrap_or(Expr::Null),
            function: SearchFunction::Matches,
        })))
    }

    /// The arguments of the function `name` after its `(`, from `min` to `max` of them.
    fn arguments(&mut self, name: &str, min: usize, max: usize) -> Result<Vec<Expr>, String> {
        counted(self.items(")")?, name, min, max)
    }

    fn primary(&mut self) -> Result<Expr, String> {
        match self.take() {
            Some(Token::Text(s)) => Ok(Expr::Text(s)),
            Some(Token::Number(n)) => Ok(Expr::Number(n)),
            Some(Token::Name(name)) => self.name(name),
            Some(Token::Pattern(source, flags)) => self.matches(&source, &flags),
            Some(Token::Symbol("(")) => {
                let inner = self.binary(0)?;
                self.expect(")")?;
                Ok(inner)
            }
            Some(Token::Symbol("[")) => Ok(Expr::List(self.items("]")?)),
            Some(token) => Err(format!("syntax error: unexpected {}", describe(&token))),
            None => Err("syntax error: unexpected end".into()),
        }
    }

    /// Comma separated expressions up to `close`.
    fn items(&mut self, close: &str) -> Result<Vec<Expr>, String> {
        let mut items = Vec::new();
        while !self.eat(close) {
            items.push(self.binary(0)?);
            if !self.eat(",") {
                self.expect(close)?;
                break;
            }
        }
        Ok(items)
    }

    fn name(&mut self, name: String) -> Result<Expr, String> {
        if self.eat("(") {
            let (function, min, max) =
                Global::from_name(&name).ok_or_else(|| format!("unknown function `{name}`"))?;
            let args = self.arguments(&name, min, max)?;
            return Ok(match function {
                Global::Random => self.random(),
                _ => Expr::Global(function, args),
            });
        }
        if let Some(local) = self.locals.get(&name) {
            return Ok(Expr::Local(local));
        }
        match name.as_str() {
            "null" => Ok(Expr::Null),
            "true" => Ok(Expr::Bool(true)),
            "false" => Ok(Expr::Bool(false)),
            "values" if self.summary => Ok(Expr::Values),
            _ if self.summary => Err(self.note_access(&name)),
            "file" => self.file(),
            "note" => self.member("note").map(Expr::Property),
            "formula" => self.member("formula").map(Expr::Formula),
            "this" => self.this(),
            _ => Ok(Expr::Property(name)),
        }
    }

    /// Why a summary formula cannot use `name`, which the tokens that follow complete.
    fn note_access(&self, name: &str) -> String {
        let read = match name {
            "file" | "note" | "formula" | "this" => {
                let member = match self.tokens.get(self.next..) {
                    Some([Token::Symbol("."), Token::Name(member), ..])
                    | Some([Token::Symbol("["), Token::Text(member), ..]) => format!(".{member}"),
                    _ => String::new(),
                };
                format!("`{name}{member}`")
            }
            _ => format!("the property `{name}`"),
        };
        format!("a summary cannot read {read}: it has `values` only, no note")
    }

    /// A call of `random()`: its seed is that of its place in the expression.
    fn random(&mut self) -> Expr {
        let mut hasher = DefaultHasher::new();
        (self.origin, self.randoms).hash(&mut hasher);
        self.randoms += 1;
        Expr::Random(hasher.finish())
    }

    /// The name that follows `note` or `formula`: `.x` or `["x"]`.
    fn member(&mut self, of: &str) -> Result<String, String> {
        if self.eat(".") {
            if let Some(Token::Name(name)) = self.take() {
                if self.eat("(") {
                    return Err(format!("unknown function `{of}.{name}`"));
                }
                return Ok(name);
            }
        } else if self.eat("[") {
            if let Some(Token::Text(name)) = self.take() {
                self.expect("]")?;
                return Ok(name);
            }
        }
        Err(format!(
            "syntax error: expected `{of}.name` or `{of}[\"name\"]`"
        ))
    }

    /// What follows `this`: nothing, `.file`, `.file.field`, `.file.function(…)` or a property
    /// (`.x`, `["x"]`, `.note.x`).
    fn this(&mut self) -> Result<Expr, String> {
        if matches!(self.peek(), Some(Token::Symbol("["))) {
            return self.member("this").map(Expr::ThisProperty);
        }
        if !self.eat(".") {
            return Ok(Expr::This);
        }
        let Some(Token::Name(name)) = self.take() else {
            return Err("syntax error: expected a name after `this.`".into());
        };
        if self.eat("(") {
            return Err(format!("unknown function `this.{name}`"));
        }
        match name.as_str() {
            "file" if matches!(self.peek(), Some(Token::Symbol("."))) => Ok(match self.file()? {
                Expr::File(field) => Expr::ThisFile(field),
                Expr::Call(function, args) => Expr::ThisCall(function, args),
                other => other,
            }),
            "file" => Ok(Expr::This),
            "note" => self.member("note").map(Expr::ThisProperty),
            _ => Ok(Expr::ThisProperty(name)),
        }
    }

    /// What follows `file`: `.field` or `.function(…)`.
    fn file(&mut self) -> Result<Expr, String> {
        let name = match (self.eat("."), self.take()) {
            (true, Some(Token::Name(name))) => name,
            _ => return Err("syntax error: expected `file.` and a name".into()),
        };
        if !self.eat("(") {
            return Field::from_name(&name)
                .map(Expr::File)
                .ok_or_else(|| format!("unknown field `file.{name}`"));
        }
        let function = match name.as_str() {
            "hasTag" => Function::HasTag,
            "inFolder" => Function::InFolder,
            "hasLink" => Function::HasLink,
            "hasProperty" => Function::HasProperty,
            _ => return Err(format!("unknown function `file.{name}`")),
        };
        let args = self.items(")")?;
        if function == Function::HasTag {
            if args.is_empty() {
                return Err("`file.hasTag` needs at least one argument".into());
            }
        } else if args.len() != 1 {
            return Err(format!("`file.{name}` needs exactly one argument"));
        }
        Ok(Expr::Call(function, args))
    }
}

/// `args` of the function `name`, when they are from `min` to `max`.
fn counted(args: Vec<Expr>, name: &str, min: usize, max: usize) -> Result<Vec<Expr>, String> {
    if (min..=max).contains(&args.len()) {
        return Ok(args);
    }
    let plural = |n: usize| if n == 1 { "argument" } else { "arguments" };
    let wanted = match (min, max) {
        (0, 0) => "no arguments".to_string(),
        (min, usize::MAX) => format!("at least {min} {}", plural(min)),
        (min, max) if min == max => format!("exactly {min} {}", plural(min)),
        (min, max) => format!("{min} to {max} arguments"),
    };
    Err(format!("`{name}` needs {wanted}"))
}
