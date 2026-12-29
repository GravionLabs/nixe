//! The functions that take a regular expression.

use super::super::expr::{Search, SearchFunction};
use super::super::functions::pattern;
use super::{Context, Value};

impl Context<'_> {
    /// The value of `matches`, or of `replace` or `split` with a pattern. The text that is searched
    /// always counts as work. Out of line: `eval` recurses deeply and needs a small stack frame.
    #[inline(never)]
    pub(super) fn eval_search(&self, search: &Search) -> Result<Value, String> {
        let charge = |units: usize| self.work.take(units, "regular expressions");
        let text = self.eval(&search.text)?;
        match &search.function {
            SearchFunction::Matches => pattern::matches(&search.pattern, &text, &charge),
            SearchFunction::Replace(to) => {
                pattern::replace(&text, &search.pattern, &self.eval(to)?, &charge)
            }
            SearchFunction::Split(limit) => {
                pattern::split(&text, &search.pattern, &self.eval(limit)?, &charge)
            }
        }
    }
}
