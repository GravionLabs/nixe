//! The parser: the tokens of an expression as its tree.

use std::hash::{DefaultHasher, Hash, Hasher};

use super::super::date::Part;
use super::super::functions::{Global, Method};
use super::tokens::{describe, Token};
use super::{Each, Expr, Field, Function, ListFunction, Local, Op};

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

pub(super) struct Parser {
    pub(super) tokens: Vec<Token>,
    pub(super) next: usize,
    pub(super) depth: usize,
    pub(super) locals: Locals,
    /// The hash of the formula or filter.
    pub(super) origin: u64,
    /// The calls of `random()` so far.
    pub(super) randoms: usize,
}

impl Parser {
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

    /// A primary expression and the fields and functions of its value.
    fn postfix(&mut self) -> Result<Expr, String> {
        let mut expr = self.primary()?;
        while self.eat(".") {
            let Some(Token::Name(name)) = self.take() else {
                return Err("syntax error: expected a name after `.`".into());
            };
            expr = if self.eat("(") {
                if matches!(name.as_str(), "filter" | "map" | "reduce") {
                    self.each(expr, &name)?
                } else {
                    let (method, min, max) = Method::from_name(&name)
                        .ok_or_else(|| format!("unknown function `{name}`"))?;
                    let args = self.arguments(&name, min, max)?;
                    Expr::Method(Box::new(expr), method, args)
                }
            } else if name == "length" {
                Expr::Length(Box::new(expr))
            } else if let Some(part) = Part::from_name(&name) {
                Expr::Part(Box::new(expr), part)
            } else {
                return Err(format!("unknown field `{name}`"));
            };
        }
        if self.eat("[") {
            return Err(
                "syntax error: access by `[…]` is only supported after `note` and `formula`".into(),
            );
        }
        Ok(expr)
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

    /// The arguments of the function `name` after its `(`, from `min` to `max` of them.
    fn arguments(&mut self, name: &str, min: usize, max: usize) -> Result<Vec<Expr>, String> {
        counted(self.items(")")?, name, min, max)
    }

    fn primary(&mut self) -> Result<Expr, String> {
        match self.take() {
            Some(Token::Text(s)) => Ok(Expr::Text(s)),
            Some(Token::Number(n)) => Ok(Expr::Number(n)),
            Some(Token::Name(name)) => self.name(name),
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
            "file" => self.file(),
            "note" => self.member("note").map(Expr::Property),
            "formula" => self.member("formula").map(Expr::Formula),
            "this" => self.this(),
            _ => Ok(Expr::Property(name)),
        }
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
