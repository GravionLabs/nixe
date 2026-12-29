//! The operators on two values, and when two values are equal or one comes first.

use super::super::date::{Date, Duration};
use super::super::expr::Op;
use super::super::functions;
use super::Value;

/// Every operator but `&&` and `||`.
pub(super) fn binary(op: Op, left: &Value, right: &Value) -> Value {
    use std::cmp::Ordering::{Equal, Greater, Less};
    let ordered = |wanted: &[std::cmp::Ordering]| {
        Value::Bool(order(left, right).is_some_and(|o| wanted.contains(&o)))
    };
    match op {
        Op::Eq => Value::Bool(equal(left, right)),
        Op::Ne => Value::Bool(!equal(left, right)),
        Op::Lt => ordered(&[Less]),
        Op::Le => ordered(&[Less, Equal]),
        Op::Gt => ordered(&[Greater]),
        Op::Ge => ordered(&[Greater, Equal]),
        Op::Add | Op::Sub | Op::Mul | Op::Div | Op::Rem => arithmetic(op, left, right),
        Op::And | Op::Or => Value::Null,
    }
}

/// A duration, also one written as a text.
fn duration_of(value: &Value) -> Option<Duration> {
    match value {
        Value::Duration(duration) => Some(*duration),
        Value::Text(s) => Duration::parse(s),
        _ => None,
    }
}

/// `+ - * / %`: on numbers, texts, and on dates and durations, which stand on the left.
fn arithmetic(op: Op, left: &Value, right: &Value) -> Value {
    let date = |d: Option<Date>| d.map_or(Value::Null, Value::Date);
    let duration = |d: Option<Duration>| d.map_or(Value::Null, Value::Duration);
    match (op, left, right) {
        (Op::Add, Value::Number(a), Value::Number(b)) => Value::Number(a + b),
        (Op::Add, Value::Text(a), Value::Text(b)) => Value::Text(format!("{a}{b}")),
        (Op::Add, Value::Text(a), Value::Number(b)) => Value::Text(format!("{a}{b}")),
        (Op::Add, Value::Number(a), Value::Text(b)) => Value::Text(format!("{a}{b}")),
        (Op::Add, Value::Text(a), Value::Date(_) | Value::Duration(_)) => {
            Value::Text(format!("{a}{}", functions::text_of(right)))
        }
        (Op::Add, Value::Date(a), _) => date(duration_of(right).and_then(|b| a.plus(b))),
        (Op::Sub, Value::Date(a), Value::Date(b)) => Value::Duration(Duration::between(*b, *a)),
        (Op::Sub, Value::Date(a), _) => date(duration_of(right).and_then(|b| a.plus(b.negated()))),
        (Op::Add, Value::Duration(a), _) => duration(duration_of(right).and_then(|b| a.plus(b))),
        (Op::Sub, Value::Duration(a), _) => {
            duration(duration_of(right).and_then(|b| a.plus(b.negated())))
        }
        (Op::Mul, Value::Duration(a), Value::Number(b)) => duration(a.times(*b)),
        (Op::Div, Value::Duration(a), Value::Number(b)) => duration(a.divided(*b)),
        (_, Value::Number(a), Value::Number(b)) => {
            let result = match op {
                Op::Sub => a - b,
                Op::Mul => a * b,
                Op::Div => a / b,
                Op::Rem => a % b,
                _ => return Value::Null,
            };
            // A division by zero has no value.
            if result.is_finite() {
                Value::Number(result)
            } else {
                Value::Null
            }
        }
        _ => Value::Null,
    }
}

/// Same type and same content; a link of a `file.` field equals the text of its target, a date the text that names the same instant, a duration the
/// text of one of the same length.
pub fn equal(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Date(_), Value::Date(_) | Value::Text(_))
        | (Value::Text(_), Value::Date(_))
        | (Value::Duration(_), Value::Duration(_) | Value::Text(_))
        | (Value::Text(_), Value::Duration(_)) => {
            order(left, right) == Some(std::cmp::Ordering::Equal)
        }
        (Value::List(a), Value::List(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| equal(a, b))
        }
        // Two links are the same file, or, where there is none, the same text.
        (Value::Link(a), Value::Link(b)) => match (&a.path, &b.path) {
            (None, None) => a.target.to_lowercase() == b.target.to_lowercase(),
            (a, b) => a == b,
        },
        (Value::Link(link), Value::Text(text)) | (Value::Text(text), Value::Link(link)) => {
            link.listed && link.target == *text
        }
        (Value::Image(a), Value::Image(b)) => a.text() == b.text(),
        _ => left == right,
    }
}

/// Numbers, texts, dates and durations have an order.
pub fn order(left: &Value, right: &Value) -> Option<std::cmp::Ordering> {
    let millis = |text: &str| Date::parse(text).map(|d| d.millis);
    match (left, right) {
        (Value::Number(a), Value::Number(b)) => a.partial_cmp(b),
        (Value::Text(a), Value::Text(b)) => Some(a.cmp(b)),
        (Value::Date(a), Value::Date(b)) => Some(a.millis.cmp(&b.millis)),
        (Value::Date(a), Value::Text(b)) => Some(a.millis.cmp(&millis(b)?)),
        (Value::Text(a), Value::Date(b)) => Some(millis(a)?.cmp(&b.millis)),
        (Value::Duration(a), _) => a.order(duration_of(right)?),
        (Value::Text(_), Value::Duration(b)) => duration_of(left)?.order(*b),
        _ => None,
    }
}
