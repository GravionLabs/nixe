//! Evaluation of expressions, formulas and filters on the notes of the index. A note that lacks a
//! property is never an error: the operation or function has no value, which is false. An operator
//! on a value of another type has no value either; a function on one is an error (`functions`).

use std::cell::{Cell, RefCell};
use std::collections::HashMap;

use serde_json::Value as Json;

use super::date::{Date, Duration};
use super::expr::{Expr, Op};
use super::formula::Formulas;
use super::functions::{self, Global, Method};

/// Most size of the values of all formulas of one note, which are kept while its row is built.
const MAX_NOTE_SIZE: usize = 1_000_000;

mod file;
mod links;
mod operators;
use crate::index::read::{IndexedProperty, NoteFile};
use crate::{moment::Now, vault::resolve::Resolver};
use links::holds_link;
pub use links::{bare_target, Link};
use operators::binary;
pub use operators::{equal, order};

/// A value of the language.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Number(f64),
    Text(String),
    Date(Date),
    Duration(Duration),
    List(Vec<Value>),
    /// `file.properties` and mappings in the frontmatter.
    Object(Vec<(String, Value)>),
    Link(Link),
}

impl Value {
    /// False for no value, `false`, `0` and an empty text, list or mapping.
    pub fn is_true(&self) -> bool {
        match self {
            Value::Null => false,
            Value::Bool(b) => *b,
            Value::Number(n) => *n != 0.0 && !n.is_nan(),
            Value::Text(s) => !s.is_empty(),
            Value::Date(_) | Value::Duration(_) | Value::Link(_) => true,
            Value::List(items) => !items.is_empty(),
            Value::Object(entries) => !entries.is_empty(),
        }
    }

    fn from_json(json: &Json) -> Value {
        match json {
            Json::Null => Value::Null,
            Json::Bool(b) => Value::Bool(*b),
            Json::Number(n) => n.as_f64().map_or(Value::Null, Value::Number),
            Json::String(s) => Value::Text(s.clone()),
            Json::Array(items) => Value::List(items.iter().map(Value::from_json).collect()),
            Json::Object(map) => Value::Object(
                map.iter()
                    .map(|(k, v)| (k.clone(), Value::from_json(v)))
                    .collect(),
            ),
        }
    }
}

/// The filters of a base or of a view.
#[derive(Debug, Clone, PartialEq)]
pub enum Filter {
    /// An expression, and its source for messages.
    Expr(Expr, String),
    /// True when every entry is.
    And(Vec<Filter>),
    /// True when at least one entry is, and when there is none.
    Or(Vec<Filter>),
    /// True when no entry is.
    Not(Vec<Filter>),
}

/// What an expression is evaluated on.
pub struct Context<'a> {
    pub note: &'a NoteFile,
    /// Resolves link targets against the files of the vault.
    resolver: &'a Resolver,
    formulas: &'a Formulas,
    /// The current time and the locale of `format()`.
    now: Now,
    /// The file of `this`; without one `this` has no value.
    this: Option<&'a NoteFile>,
    /// The formulas evaluated on this note so far, by index.
    values: RefCell<HashMap<usize, Result<Value, String>>>,
    /// The size of those values.
    kept: Cell<usize>,
}

/// Why a filter could not be applied to a note.
#[derive(Debug, PartialEq)]
pub struct FilterError {
    pub message: String,
    /// The expression that failed.
    pub source: String,
}

impl<'a> Context<'a> {
    pub fn new(
        note: &'a NoteFile,
        resolver: &'a Resolver,
        formulas: &'a Formulas,
        now: Now,
    ) -> Self {
        Context {
            note,
            resolver,
            formulas,
            now,
            this: None,
            values: RefCell::default(),
            kept: Cell::new(0),
        }
    }

    /// The same context with `this` as the file of `this`.
    pub fn with_this(mut self, this: Option<&'a NoteFile>) -> Self {
        self.this = this;
        self
    }

    /// The context of the file of `this`, to read its properties and fields.
    fn of_this(&self) -> Option<Context<'a>> {
        self.this
            .map(|this| Context::new(this, self.resolver, self.formulas, self.now))
    }

    /// The link to the file of `this`.
    fn this_link(&self) -> Value {
        self.this.map_or(Value::Null, |this| {
            Value::Link(Link {
                target: this.path.clone(),
                display: Some(this.title.clone()),
                path: Some(this.path.clone()),
                url: false,
                listed: false,
            })
        })
    }

    pub fn matches(&self, filter: &Filter) -> Result<bool, FilterError> {
        // The first entry that decides ends the group.
        let any = |filters: &[Filter], wanted: bool| {
            for f in filters {
                if self.matches(f)? == wanted {
                    return Ok(true);
                }
            }
            Ok(false)
        };
        Ok(match filter {
            Filter::Expr(expr, source) => self
                .eval(expr)
                .map_err(|message| FilterError {
                    message,
                    source: source.clone(),
                })?
                .is_true(),
            Filter::And(all) => !any(all, false)?,
            // A group without entries sets no condition.
            Filter::Or(entries) => entries.is_empty() || any(entries, true)?,
            Filter::Not(none) => !any(none, true)?,
        })
    }

    /// The value of the formula `name`. The formulas it refers to are evaluated first, one after the
    /// other, so a long chain of formulas needs no deep recursion.
    pub fn formula(&self, name: &str) -> Result<Value, String> {
        let wanted = self.formulas.index(name)?;
        let mut pending = vec![wanted];
        while let Some(&index) = pending.last() {
            if self.values.borrow().contains_key(&index) {
                pending.pop();
                continue;
            }
            let value = match self.formulas.get(index) {
                Ok(formula) => {
                    let known = self.values.borrow();
                    let before = pending.len();
                    pending.extend(formula.refs.iter().filter(|i| !known.contains_key(i)));
                    drop(known);
                    if pending.len() > before {
                        continue;
                    }
                    self.keep(&formula.expr)
                }
                Err(error) => Err(error.to_string()),
            };
            self.values.borrow_mut().insert(index, value);
            pending.pop();
        }
        self.values
            .borrow()
            .get(&wanted)
            .cloned()
            .unwrap_or(Ok(Value::Null))
    }

    /// The value of a formula that will be kept; an error when the note would hold too much.
    fn keep(&self, expr: &Expr) -> Result<Value, String> {
        let value = self.eval(expr)?;
        let kept = self.kept.get().saturating_add(functions::size(&value)?);
        if kept > MAX_NOTE_SIZE {
            return Err("the formulas of this note are too large".into());
        }
        self.kept.set(kept);
        Ok(value)
    }

    pub fn eval(&self, expr: &Expr) -> Result<Value, String> {
        let all = |exprs: &[Expr]| -> Result<Vec<Value>, String> {
            exprs.iter().map(|e| self.eval(e)).collect()
        };
        Ok(match expr {
            Expr::Text(s) => Value::Text(s.clone()),
            Expr::Number(n) => Value::Number(*n),
            Expr::Bool(b) => Value::Bool(*b),
            Expr::List(items) => functions::list_of(items.iter().map(|item| self.eval(item)))?,
            Expr::Property(name) => self.property(name).map_or(Value::Null, property_value),
            Expr::File(field) => self.field(*field),
            Expr::Formula(name) => self.formula(name)?,
            Expr::Call(function, args) => Value::Bool(self.call(*function, &all(args)?)),
            // Only the chosen branch is evaluated.
            Expr::Global(Global::If, args) => {
                let condition = args.first().map(|c| self.eval(c)).transpose()?;
                let branch = if condition.is_some_and(|c| c.is_true()) {
                    1
                } else {
                    2
                };
                args.get(branch).map_or(Ok(Value::Null), |b| self.eval(b))?
            }
            Expr::Global(Global::Link, args) => functions::link(&all(args)?, self.resolver)?,
            Expr::Global(function, args) => functions::global(*function, all(args)?, self.now)?,
            Expr::Method(..)
            | Expr::This
            | Expr::ThisProperty(_)
            | Expr::ThisFile(_)
            | Expr::ThisCall(..) => self.eval_other(expr)?,
            Expr::Length(inner) => functions::length(&self.eval(inner)?)?,
            Expr::Part(inner, part) => functions::part(&self.eval(inner)?, *part)?,
            Expr::Not(inner) => Value::Bool(!self.eval(inner)?.is_true()),
            Expr::Negate(inner) => match self.eval(inner)? {
                Value::Number(n) => Value::Number(-n),
                _ => Value::Null,
            },
            Expr::Binary(op, expr_left, expr_right) => {
                let left = self.eval(expr_left)?;
                match op {
                    Op::And => Value::Bool(left.is_true() && self.eval(expr_right)?.is_true()),
                    Op::Or => Value::Bool(left.is_true() || self.eval(expr_right)?.is_true()),
                    _ => self.operate(*op, left, expr_right)?,
                }
            }
        })
    }

    /// The value of a method or of an expression that reads `this`. Out of line, like `operate`:
    /// `eval` recurses deeply and needs a small stack frame.
    #[inline(never)]
    fn eval_other(&self, expr: &Expr) -> Result<Value, String> {
        let all = |exprs: &[Expr]| -> Result<Vec<Value>, String> {
            exprs.iter().map(|e| self.eval(e)).collect()
        };
        Ok(match expr {
            Expr::Method(receiver, method, args) => {
                let mut value = self.eval(receiver)?;
                let mut args = all(args)?;
                let searches = matches!(
                    method,
                    Method::Contains | Method::ContainsAll | Method::ContainsAny
                );
                // A search among or for links reads wikilinks as links; a single text searched
                // for a link, as a property with one entry is often written, is a list of itself.
                let for_link = args.iter().any(holds_link);
                if searches && (for_link || holds_link(&value)) {
                    if for_link && matches!(value, Value::Text(_)) {
                        value = Value::List(vec![value]);
                    }
                    value = links::as_links(value, self.resolver)?;
                    args = args
                        .into_iter()
                        .map(|arg| links::as_links(arg, self.resolver))
                        .collect::<Result<_, _>>()?;
                }
                functions::method(value, *method, &args, self.now)?
            }
            Expr::This => self.this_link(),
            Expr::ThisProperty(name) => self
                .of_this()
                .and_then(|this| this.property(name).map(property_value))
                .unwrap_or(Value::Null),
            Expr::ThisFile(field) => self.of_this().map_or(Value::Null, |c| c.field(*field)),
            Expr::ThisCall(function, args) => {
                let args = all(args)?;
                self.of_this()
                    .map_or(Value::Null, |c| Value::Bool(c.call(*function, &args)))
            }
            _ => Value::Null,
        })
    }

    /// Every operator but `&&` and `||`, on the value of the left side. What `==` and `!=`
    /// compare with a link is read as a link.
    #[inline(never)]
    fn operate(&self, op: Op, mut left: Value, right_expr: &Expr) -> Result<Value, String> {
        let mut right = self.eval(right_expr)?;
        if matches!(op, Op::Eq | Op::Ne) && (holds_link(&left) || holds_link(&right)) {
            left = links::as_links(left, self.resolver)?;
            right = links::as_links(right, self.resolver)?;
        }
        functions::bounded(binary(op, &left, &right))
    }

    /// The property `name`; the exact key wins over one that differs in case only.
    pub fn property(&self, name: &str) -> Option<&IndexedProperty> {
        let wanted = name.to_lowercase();
        let properties = &self.note.properties;
        properties
            .iter()
            .find(|p| p.key == name)
            .or_else(|| properties.iter().find(|p| p.key.to_lowercase() == wanted))
    }
}

/// The value of a note property: a date or a date with a time is a date.
pub fn property_value(property: &IndexedProperty) -> Value {
    if property.kind == "date" {
        if let Some(date) = property.value.as_str().and_then(Date::parse) {
            return Value::Date(date);
        }
    }
    Value::from_json(&property.value)
}
