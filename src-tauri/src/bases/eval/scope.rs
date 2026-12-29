//! The list functions `filter`, `map` and `reduce`: the item their expression runs on, and the
//! bound on the work they and the regular expressions do in a query.

use std::cell::Cell;

use super::super::expr::{Each, Expr, Field, ListFunction, Local};
use super::super::functions;
use super::{Context, Value};
use crate::index::read::NoteFile;

/// Most work inside the list functions of one query: each value that is evaluated there counts 1
/// plus its size, a search or a read of the note also the entries it looks through. A
/// regular expression counts the text it searches (`regex`), also outside of the list functions.
const MAX_WORK: usize = 50_000_000;

/// The work the list functions and patterns of a query have left; one for all its notes.
#[derive(Debug)]
pub struct Work {
    left: Cell<usize>,
}

impl Work {
    pub fn new() -> Self {
        Work {
            left: Cell::new(MAX_WORK),
        }
    }

    /// Once it is used up, every further list function with an item and every further pattern fails
    /// at once. `what` takes too long.
    pub(super) fn take(&self, units: usize, what: &str) -> Result<(), String> {
        let left = self.left.get().checked_sub(units);
        self.left.set(left.unwrap_or(0));
        left.map(|_| ())
            .ok_or_else(|| format!("the {what} take too long"))
    }
}

/// The item a list function is at.
pub(super) struct Scope {
    value: Value,
    index: usize,
    acc: Value,
}

impl Context<'_> {
    pub(super) fn in_list_function(&self) -> bool {
        !self.scopes.borrow().is_empty()
    }

    /// Counts `units` of work; outside of the list functions nothing is counted.
    pub(super) fn charge(&self, units: usize) -> Result<(), String> {
        if self.in_list_function() {
            self.work.take(units, "list functions")?;
        }
        Ok(())
    }

    /// Counts the entries of the note that reading `expr` looks through: its value can be small
    /// all the same.
    #[inline(never)]
    pub(super) fn charge_search(&self, expr: &Expr) -> Result<(), String> {
        let links = |note: &NoteFile, field: &Field| match field {
            Field::Links | Field::Embeds => note.links.len(),
            _ => 0,
        };
        self.charge(match expr {
            Expr::Property(_) => self.note.properties.len(),
            Expr::ThisProperty(_) => self.this.map_or(0, |this| this.properties.len()),
            Expr::File(field) => links(self.note, field),
            Expr::ThisFile(field) => self.this.map_or(0, |this| links(this, field)),
            _ => 0,
        })
    }

    /// The positions of the items the list functions of the current formula or filter are at, the
    /// outermost first.
    pub(super) fn positions(&self) -> Vec<usize> {
        let scopes = self.scopes.borrow();
        scopes
            .iter()
            .skip(self.outer.get())
            .map(|s| s.index)
            .collect()
    }

    /// The value of a name of the innermost list function.
    pub(super) fn local(&self, local: Local) -> Value {
        let scopes = self.scopes.borrow();
        scopes.last().map_or(Value::Null, |scope| match local {
            Local::Value => scope.value.clone(),
            Local::Index => Value::Number(scope.index as f64),
            Local::Acc => scope.acc.clone(),
        })
    }

    /// The value of a list function. Out of line: `eval` recurses deeply and needs a small stack
    /// frame.
    #[inline(never)]
    pub(super) fn eval_each(&self, each: &Each) -> Result<Value, String> {
        let items = match self.eval(&each.list)? {
            Value::Null => return Ok(Value::Null),
            Value::List(items) => items,
            other => return Err(functions::unavailable(each.function.name(), &other)),
        };
        let mut items = items.into_iter().enumerate();
        match &each.function {
            ListFunction::Map => functions::list_of(items.map(|(index, value)| {
                let (result, _) = self.eval_item(&each.body, index, value, Value::Null)?;
                Ok(result)
            })),
            ListFunction::Filter => functions::list_of(items.filter_map(|(index, value)| {
                self.eval_item(&each.body, index, value, Value::Null)
                    .map(|(result, value)| result.is_true().then_some(value))
                    .transpose()
            })),
            ListFunction::Reduce(start) => {
                let start = self.eval(start)?;
                items.try_fold(start, |acc, (index, value)| {
                    let (result, _) = self.eval_item(&each.body, index, value, acc)?;
                    Ok(result)
                })
            }
        }
    }

    /// The value of `body` for one item, and the item. Also after an error the names are gone, so
    /// that the next formula of the note does not see them.
    #[inline(never)]
    fn eval_item(
        &self,
        body: &Expr,
        index: usize,
        value: Value,
        acc: Value,
    ) -> Result<(Value, Value), String> {
        self.scopes.borrow_mut().push(Scope { value, index, acc });
        let result = self.eval(body);
        let scope = self.scopes.borrow_mut().pop();
        Ok((result?, scope.map_or(Value::Null, |scope| scope.value)))
    }
}
