//! The functions of a number, which round as in JavaScript.

use super::super::eval::Value;
use super::{name_of, unavailable, whole, Method};

/// Most decimal places of `round` and `toFixed`.
const MAX_DIGITS: f64 = 100.0;

/// A count of digits from 0 to `MAX_DIGITS`.
fn digits(method: Method, value: &Value) -> Result<usize, String> {
    let n = whole(method, value)?;
    if !(0.0..=MAX_DIGITS).contains(&n) {
        return Err(format!(
            "`{}` takes 0 to {MAX_DIGITS} digits",
            name_of(method)
        ));
    }
    Ok(n as usize)
}

pub(super) fn number_method(
    receiver: Value,
    method: Method,
    args: &[Value],
) -> Result<Value, String> {
    let n = match receiver {
        Value::Null => return Ok(Value::Null),
        Value::Number(n) => n,
        other => return Err(unavailable(name_of(method), &other)),
    };
    Ok(match method {
        Method::Abs => Value::Number(n.abs()),
        Method::Ceil => Value::Number(n.ceil()),
        Method::Floor => Value::Number(n.floor()),
        Method::Round => {
            let places = match args.first() {
                None | Some(Value::Null) => 0,
                Some(value) => digits(method, value)?,
            };
            Value::Number(round(n, places))
        }
        _ => match args.first() {
            None | Some(Value::Null) => Value::Null,
            Some(value) => Value::Text(to_fixed(n, digits(method, value)?)),
        },
    })
}

/// Rounds to `places` decimal places; a half goes up, as in JavaScript.
fn round(n: f64, places: usize) -> f64 {
    let factor = 10f64.powi(places as i32);
    let scaled = n * factor;
    // So large a number has no such places.
    if !scaled.is_finite() {
        return n;
    }
    let below = scaled.floor();
    let rounded = if scaled - below >= 0.5 {
        below + 1.0
    } else {
        below
    };
    rounded / factor
}

/// `n` with `places` decimal places; a half goes away from zero, as in JavaScript.
fn to_fixed(n: f64, places: usize) -> String {
    let n = n + 0.0;
    // Every digit of a double is within 1074 places; Rust rounds a half to even.
    let exact = format!("{:.1074}", n.abs());
    let half = exact.find('.').is_some_and(|point| {
        let rest = &exact[point + 1 + places..];
        rest.strip_prefix('5')
            .is_some_and(|zeros| zeros.bytes().all(|b| b == b'0'))
    });
    // The next double away from zero is above the half.
    let n = if half {
        f64::from_bits(n.to_bits() + 1)
    } else {
        n
    };
    format!("{n:.places$}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn halves_round_as_in_javascript() {
        for (n, places, wanted) in [
            (2.5, 0, 3.0),
            (-2.5, 0, -2.0),
            (2.3333, 2, 2.33),
            (-2.7, 0, -3.0),
            (0.499_999_999_999_999_94, 0, 0.0),
            (1e300, 100, 1e300),
        ] {
            assert_eq!(round(n, places), wanted, "{n}");
        }
        for (n, places, wanted) in [
            (1.23456, 2, "1.23"),
            (2.5, 0, "3"),
            (-2.5, 0, "-3"),
            (1.25, 1, "1.3"),
            // The double is below the half.
            (1.005, 2, "1.00"),
            (5.0, 2, "5.00"),
            (-0.0, 1, "0.0"),
        ] {
            assert_eq!(to_fixed(n, places), wanted, "{n}");
        }
    }
}
