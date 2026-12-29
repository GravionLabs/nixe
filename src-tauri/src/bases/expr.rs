//! The expression language of filters and formulas (<https://obsidian.md/help/bases/syntax>):
//! literals, note properties, `file.*` fields, `formula.*` properties, functions and operators.
//! `value`, `index` and `acc` are names of their own only inside a list function, which the parser
//! decides: a formula that is referred to there never sees them.
//! Parsing checks every function name and its number of arguments, and gives every call of
//! `random()` a seed of its own; whether a value has a field or an item is decided for each note.

mod parser;
mod tokens;

use std::hash::{DefaultHasher, Hash, Hasher};

use super::functions::{Global, Method};
use super::regex::{Pattern, Patterns};
use parser::{Locals, Parser};
use tokens::{describe, tokens};

/// A field of `file.`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Field {
    Name,
    Basename,
    Path,
    Folder,
    Ext,
    Size,
    Ctime,
    Mtime,
    Tags,
    Links,
    Embeds,
    Backlinks,
    Properties,
}

impl Field {
    pub fn from_name(name: &str) -> Option<Field> {
        Some(match name {
            "name" => Field::Name,
            "basename" => Field::Basename,
            "path" => Field::Path,
            "folder" => Field::Folder,
            "ext" => Field::Ext,
            "size" => Field::Size,
            "ctime" => Field::Ctime,
            "mtime" => Field::Mtime,
            "tags" => Field::Tags,
            "links" => Field::Links,
            "embeds" => Field::Embeds,
            "backlinks" => Field::Backlinks,
            "properties" => Field::Properties,
            _ => return None,
        })
    }
}

/// A function of `file.`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Function {
    HasTag,
    InFolder,
    HasLink,
    HasProperty,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Or,
    And,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    Add,
    Sub,
    Mul,
    Div,
    Rem,
}

/// A name the expression of a list function has for the item it runs on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Local {
    Value,
    /// The position of the item, from 0.
    Index,
    /// What `reduce` has so far.
    Acc,
}

/// A function that runs an expression for each item of a list.
#[derive(Debug, Clone, PartialEq)]
pub enum ListFunction {
    Filter,
    Map,
    /// With the value it starts with.
    Reduce(Expr),
}

impl ListFunction {
    /// The function as it is written.
    pub fn name(&self) -> &'static str {
        match self {
            ListFunction::Filter => "filter",
            ListFunction::Map => "map",
            ListFunction::Reduce(_) => "reduce",
        }
    }
}

/// `list.filter(body)`, `list.map(body)` or `list.reduce(body, start)`.
#[derive(Debug, Clone, PartialEq)]
pub struct Each {
    pub list: Expr,
    pub function: ListFunction,
    /// Evaluated for each item.
    pub body: Expr,
}

/// What is done with the matches of a pattern.
#[derive(Debug, Clone, PartialEq)]
pub enum SearchFunction {
    /// `pattern.matches(text)`.
    Matches,
    /// `text.replace(pattern, …)`, with the replacement.
    Replace(Expr),
    /// `text.split(pattern, …)`, with the limit; `Null` without one.
    Split(Expr),
}

/// A function that takes a regular expression. A pattern is no value: this is its only place.
#[derive(Debug, Clone, PartialEq)]
pub struct Search {
    pub pattern: Pattern,
    /// The text that is searched.
    pub text: Expr,
    pub function: SearchFunction,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Expr {
    Null,
    Text(String),
    Number(f64),
    Bool(bool),
    List(Vec<Expr>),
    /// A note property, by name.
    Property(String),
    File(Field),
    Call(Function, Vec<Expr>),
    /// A formula of the base, by name.
    Formula(String),
    /// `this` and `this.file`: the file the base is shown in, as a link to it.
    This,
    /// A property of the file of `this`, by name.
    ThisProperty(String),
    /// A `file.` field of the file of `this`.
    ThisFile(Field),
    /// A file function of the file of `this`; the arguments are those of the row.
    ThisCall(Function, Vec<Expr>),
    Global(Global, Vec<Expr>),
    /// `random()`; the seed tells the calls apart.
    Random(u64),
    Method(Box<Expr>, Method, Vec<Expr>),
    Each(Box<Each>),
    Search(Box<Search>),
    Local(Local),
    /// `values` of a summary formula: the values of the column.
    Values,
    /// A field of a value by its name, like `.year` or `.city`.
    Field(Box<Expr>, String),
    /// `value[key]`: an item of a list or a field.
    Item(Box<Expr>, Box<Expr>),
    Not(Box<Expr>),
    Negate(Box<Expr>),
    Binary(Op, Box<Expr>, Box<Expr>),
}

impl Expr {
    /// Adds the names of the formulas the expression refers to.
    pub fn formulas<'a>(&'a self, names: &mut Vec<&'a str>) {
        match self {
            Expr::Formula(name) => names.push(name),
            Expr::Null
            | Expr::Local(_)
            | Expr::Values
            | Expr::Text(_)
            | Expr::Number(_)
            | Expr::Bool(_)
            | Expr::Property(_)
            | Expr::File(_)
            | Expr::This
            | Expr::ThisProperty(_)
            | Expr::ThisFile(_)
            | Expr::Random(_) => {}
            Expr::List(items)
            | Expr::Call(_, items)
            | Expr::ThisCall(_, items)
            | Expr::Global(_, items) => {
                items.iter().for_each(|i| i.formulas(names));
            }
            Expr::Method(receiver, _, args) => {
                receiver.formulas(names);
                args.iter().for_each(|a| a.formulas(names));
            }
            Expr::Each(each) => {
                each.list.formulas(names);
                each.body.formulas(names);
                if let ListFunction::Reduce(start) = &each.function {
                    start.formulas(names);
                }
            }
            Expr::Search(search) => {
                search.text.formulas(names);
                match &search.function {
                    SearchFunction::Matches => {}
                    SearchFunction::Replace(arg) | SearchFunction::Split(arg) => {
                        arg.formulas(names)
                    }
                }
            }
            Expr::Field(inner, _) | Expr::Not(inner) | Expr::Negate(inner) => inner.formulas(names),
            Expr::Binary(_, left, right) | Expr::Item(left, right) => {
                left.formulas(names);
                right.formulas(names);
            }
        }
    }
}

/// Parses one expression, whose regular expressions are taken from `patterns`; the error says what is
/// wrong, without naming the expression. `origin` names the formula or filter the expression is of,
/// so that its calls of `random()` differ from those of every other one.
pub fn parse(source: &str, origin: impl Hash, patterns: &Patterns) -> Result<Expr, String> {
    parse_as(source, origin, patterns, false)
}

/// Parses a summary formula: `values` are the values of the column, and it reads no note.
pub fn parse_summary(source: &str, origin: impl Hash, patterns: &Patterns) -> Result<Expr, String> {
    parse_as(source, origin, patterns, true)
}

fn parse_as(
    source: &str,
    origin: impl Hash,
    patterns: &Patterns,
    summary: bool,
) -> Result<Expr, String> {
    let mut hasher = DefaultHasher::new();
    origin.hash(&mut hasher);
    let mut parser = Parser {
        tokens: tokens(source)?,
        next: 0,
        depth: 0,
        locals: Locals::None,
        origin: hasher.finish(),
        randoms: 0,
        patterns,
        summary,
    };
    let expr = parser.binary(0)?;
    match parser.peek() {
        None => Ok(expr),
        Some(token) => Err(format!("syntax error: unexpected {}", describe(token))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(source: &str) -> Result<Expr, String> {
        super::parse(source, (), &Patterns::default())
    }

    #[test]
    fn operators_bind_like_in_javascript() {
        // The parentheses spell out the tree the plain form has to give.
        for (plain, grouped) in [
            (
                "a || b && c == d < e + f * g",
                "a || (b && (c == (d < (e + (f * g)))))",
            ),
            ("1 - 2 - 3", "(1 - 2) - 3"),
            ("8 / 4 % 3 * 2", "((8 / 4) % 3) * 2"),
            ("!a && -b >= 1", "(!a) && ((-b) >= 1)"),
            ("a != b <= c", "a != (b <= c)"),
        ] {
            assert_eq!(parse(plain).unwrap(), parse(grouped).unwrap(), "{plain}");
        }
    }

    #[test]
    fn reads_literals_and_names() {
        assert_eq!(parse(r#""a \"b\" \\ \n""#), Ok(text("a \"b\" \\ \n")));
        assert_eq!(parse(r"'it\'s'"), Ok(text("it's")));
        assert_eq!(parse("1.50"), Ok(Expr::Number(1.5)));
        assert_eq!(parse("false"), Ok(Expr::Bool(false)));
        assert_eq!(parse("[]"), Ok(Expr::List(vec![])));
        assert_eq!(
            parse("[1, 'a', [true],]"),
            Ok(Expr::List(vec![
                Expr::Number(1.0),
                text("a"),
                Expr::List(vec![Expr::Bool(true)]),
            ]))
        );
        for source in ["price", "note.price", "note[\"price\"]", "note['price']"] {
            assert_eq!(parse(source), Ok(Expr::Property("price".into())));
        }
        assert_eq!(
            parse("note[\"my price\"]"),
            Ok(Expr::Property("my price".into()))
        );
        assert_eq!(parse("Länge_2"), Ok(Expr::Property("Länge_2".into())));
        assert_eq!(parse("file.mtime"), Ok(Expr::File(Field::Mtime)));
        for source in ["formula.ppu", "formula[\"ppu\"]"] {
            assert_eq!(parse(source), Ok(Expr::Formula("ppu".into())));
        }
        assert_eq!(
            parse("a.trim().length"),
            Ok(Expr::Field(
                Box::new(Expr::Method(
                    Box::new(Expr::Property("a".into())),
                    Method::Trim,
                    vec![],
                )),
                "length".into()
            ))
        );
        assert_eq!(
            parse("max(1, 2)"),
            Ok(Expr::Global(
                Global::Max,
                vec![Expr::Number(1.0), Expr::Number(2.0)]
            ))
        );
        assert_eq!(
            parse("file.hasTag('a', 'b')"),
            Ok(Expr::Call(Function::HasTag, vec![text("a"), text("b")]))
        );
    }

    #[test]
    fn every_call_of_random_and_every_origin_has_its_own_seed() {
        let seeds =
            |origin: &str| match super::parse("[random(), random()]", origin, &Patterns::default())
                .unwrap()
            {
                Expr::List(items) => items,
                other => panic!("{other:?}"),
            };
        let (a, b) = (seeds("a"), seeds("b"));
        assert_ne!(a[0], a[1]);
        assert_ne!(a[0], b[0]);
        assert_eq!(a, seeds("a"));
    }

    fn text(s: &str) -> Expr {
        Expr::Text(s.into())
    }

    #[test]
    fn reads_fields_and_items() {
        let property = |name: &str| Box::new(Expr::Property(name.into()));
        let city = Expr::Field(property("address"), "city".into());
        for source in [
            "address.city",
            "note.address.city",
            "note[\"address\"].city",
        ] {
            assert_eq!(parse(source), Ok(city.clone()), "{source}");
        }
        assert_eq!(
            parse("address[\"city\"]"),
            Ok(Expr::Item(property("address"), Box::new(text("city"))))
        );
        assert_eq!(
            parse("tags[0][n]"),
            Ok(Expr::Item(
                Box::new(Expr::Item(property("tags"), Box::new(Expr::Number(0.0)))),
                property("n")
            ))
        );
        assert_eq!(
            parse("file.properties.status"),
            Ok(Expr::Field(
                Box::new(Expr::File(Field::Properties)),
                "status".into()
            ))
        );
        // Formulas inside are found.
        let mut names = Vec::new();
        let expr = parse("formula.a.b[formula.c]").unwrap();
        expr.formulas(&mut names);
        assert_eq!(names, ["a", "c"]);
    }

    #[test]
    fn a_summary_formula_has_values_and_reads_no_note() {
        let summary = |source| parse_summary(source, (), &Patterns::default());
        assert_eq!(summary("values"), Ok(Expr::Values));
        assert_eq!(parse("values"), Ok(Expr::Property("values".into())));
        assert!(summary("values.filter(value > values.mean() + index)").is_ok());
        assert!(summary("values.reduce(acc + value, 0) + random() + max(1, 2)").is_ok());
        for (source, named) in [
            ("price + 1", "the property `price`"),
            ("value", "the property `value`"),
            ("values.map(price)", "the property `price`"),
            ("note.price", "`note.price`"),
            ("note['my price']", "`note.my price`"),
            ("file.size", "`file.size`"),
            ("file.hasTag('a')", "`file.hasTag`"),
            ("this", "`this`"),
            ("this.price", "`this.price`"),
            ("formula.ppu", "`formula.ppu`"),
        ] {
            let error = summary(source).unwrap_err();
            let wanted = format!("a summary cannot read {named}:");
            assert!(error.starts_with(&wanted), "{source}: {error}");
        }
    }

    #[test]
    fn errors_say_what_is_wrong() {
        for (source, wanted) in [
            ("", "unexpected end"),
            ("a ==", "unexpected end"),
            ("a = 1", "unexpected `=`"),
            ("a & b", "unexpected `&`"),
            ("(a", "expected `)` at the end"),
            ("[1 2]", "expected `]`, found `2`"),
            ("a b", "unexpected `b`"),
            ("1.", "expected a name after `.`"),
            ("'open", "not closed"),
            ("'open\\", "not closed"),
            ("sparkle('x')", "unknown function `sparkle`"),
            ("html()", "`html` needs exactly 1 argument"),
            ("today(1)", "`today` needs no arguments"),
            ("random(1)", "`random` needs no arguments"),
            ("date()", "`date` needs exactly 1 argument"),
            ("created.format()", "`format` needs exactly 1 argument"),
            ("status.containz('x')", "unknown function `containz`"),
            ("status.contains()", "`contains` needs exactly 1 argument"),
            ("status.lower(1)", "`lower` needs no arguments"),
            ("status.slice()", "`slice` needs 1 to 2 arguments"),
            (
                "status.containsAny()",
                "`containsAny` needs at least 1 argument",
            ),
            ("if(a)", "`if` needs 2 to 3 arguments"),
            ("min()", "`min` needs at least 1 argument"),
            ("number(1, 2)", "`number` needs exactly 1 argument"),
            ("tags.filter()", "`filter` needs exactly 1 argument"),
            ("tags.map(value, 1)", "`map` needs exactly 1 argument"),
            ("tags.reduce(acc)", "`reduce` needs exactly 2 arguments"),
            ("filter(value)", "unknown function `filter`"),
            ("file.hasTags('x')", "unknown function `file.hasTags`"),
            ("note.lower()", "unknown function `note.lower`"),
            ("formula", "expected `formula.name`"),
            ("formula.x()", "unknown function `formula.x`"),
            ("file.sise > 1", "unknown field `file.sise`"),
            ("file", "expected `file.`"),
            ("note", "expected `note.name`"),
            ("note[1]", "expected `note.name`"),
            ("tags[", "unexpected end"),
            ("tags[]", "unexpected `]`"),
            ("tags[0", "expected `]` at the end"),
            ("tags[0, 1]", "expected `]`, found `,`"),
            ("address.city()", "unknown function `city`"),
            ("this.", "expected a name after `this.`"),
            ("this.file.hasTag()", "at least one argument"),
            ("this.file.nope", "unknown field `file.nope`"),
            ("this.lower()", "unknown function `this.lower`"),
            ("this[0]", "expected `this.name`"),
            ("file.hasTag()", "at least one argument"),
            ("file.inFolder()", "exactly one argument"),
            ("file.hasLink('a', 'b')", "exactly one argument"),
        ] {
            let error = parse(source).unwrap_err();
            assert!(error.contains(wanted), "{source}: {error}");
        }
    }

    #[test]
    fn deep_and_long_expressions_are_refused() {
        for source in [
            format!("{}1{}", "(".repeat(100), ")".repeat(100)),
            format!("{}a", "!".repeat(100)),
        ] {
            assert!(parse(&source).unwrap_err().contains("nested too deeply"));
        }
        let long = format!("1{}", " + 1".repeat(1000));
        assert!(parse(&long).unwrap_err().contains("too long"));
        assert!(parse(&format!("1{}", " + 1".repeat(200))).is_ok());
    }
}
