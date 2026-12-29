//! The names of the functions and the number of arguments each takes, which the parser checks.

/// A global function.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Global {
    If,
    List,
    Number,
    Min,
    Max,
    Link,
    Date,
    Duration,
    Now,
    Today,
    Random,
    Html,
    EscapeHtml,
    Image,
    Icon,
}

/// A function of a value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    IsTruthy,
    IsType,
    ToString,
    IsEmpty,
    Contains,
    ContainsAll,
    ContainsAny,
    StartsWith,
    EndsWith,
    Lower,
    Title,
    Trim,
    Replace,
    Slice,
    Split,
    Repeat,
    Reverse,
    Join,
    Flat,
    Unique,
    Sort,
    Mean,
    Sum,
    Min,
    Max,
    Median,
    Stddev,
    Earliest,
    Latest,
    Keys,
    Values,
    Format,
    Date,
    Time,
    Relative,
    Abs,
    Ceil,
    Floor,
    Round,
    ToFixed,
}

/// Every global function: its name, then the fewest and most arguments.
const GLOBALS: &[(&str, Global, usize, usize)] = &[
    ("if", Global::If, 2, 3),
    ("list", Global::List, 1, 1),
    ("number", Global::Number, 1, 1),
    ("min", Global::Min, 1, usize::MAX),
    ("max", Global::Max, 1, usize::MAX),
    ("link", Global::Link, 1, 2),
    ("date", Global::Date, 1, 1),
    ("duration", Global::Duration, 1, 1),
    ("now", Global::Now, 0, 0),
    ("today", Global::Today, 0, 0),
    ("random", Global::Random, 0, 0),
    ("html", Global::Html, 1, 1),
    ("escapeHTML", Global::EscapeHtml, 1, 1),
    ("image", Global::Image, 1, 1),
    ("icon", Global::Icon, 1, 1),
];

/// Every function of a value: its name, then the fewest and most arguments.
const METHODS: &[(&str, Method, usize, usize)] = &[
    ("isTruthy", Method::IsTruthy, 0, 0),
    ("isType", Method::IsType, 1, 1),
    ("toString", Method::ToString, 0, 0),
    ("isEmpty", Method::IsEmpty, 0, 0),
    ("contains", Method::Contains, 1, 1),
    ("containsAll", Method::ContainsAll, 1, usize::MAX),
    ("containsAny", Method::ContainsAny, 1, usize::MAX),
    ("startsWith", Method::StartsWith, 1, 1),
    ("endsWith", Method::EndsWith, 1, 1),
    ("lower", Method::Lower, 0, 0),
    ("title", Method::Title, 0, 0),
    ("trim", Method::Trim, 0, 0),
    ("replace", Method::Replace, 2, 2),
    ("slice", Method::Slice, 1, 2),
    ("split", Method::Split, 1, 2),
    ("repeat", Method::Repeat, 1, 1),
    ("reverse", Method::Reverse, 0, 0),
    ("join", Method::Join, 1, 1),
    ("flat", Method::Flat, 0, 0),
    ("unique", Method::Unique, 0, 0),
    ("sort", Method::Sort, 0, 0),
    ("mean", Method::Mean, 0, 0),
    ("sum", Method::Sum, 0, 0),
    ("min", Method::Min, 0, 0),
    ("max", Method::Max, 0, 0),
    ("median", Method::Median, 0, 0),
    ("stddev", Method::Stddev, 0, 0),
    ("earliest", Method::Earliest, 0, 0),
    ("latest", Method::Latest, 0, 0),
    ("keys", Method::Keys, 0, 0),
    ("values", Method::Values, 0, 0),
    ("format", Method::Format, 1, 1),
    ("date", Method::Date, 0, 0),
    ("time", Method::Time, 0, 0),
    ("relative", Method::Relative, 0, 0),
    ("abs", Method::Abs, 0, 0),
    ("ceil", Method::Ceil, 0, 0),
    ("floor", Method::Floor, 0, 0),
    ("round", Method::Round, 0, 1),
    ("toFixed", Method::ToFixed, 1, 1),
];

impl Global {
    /// The function and the fewest and most arguments it takes.
    pub fn from_name(name: &str) -> Option<(Global, usize, usize)> {
        GLOBALS
            .iter()
            .find(|(written, ..)| *written == name)
            .map(|&(_, function, min, max)| (function, min, max))
    }
}

impl Method {
    /// The method and the fewest and most arguments it takes.
    pub fn from_name(name: &str) -> Option<(Method, usize, usize)> {
        METHODS
            .iter()
            .find(|(written, ..)| *written == name)
            .map(|&(_, method, min, max)| (method, min, max))
    }
}

/// The name of a method as it is written.
pub(super) fn name_of(method: Method) -> &'static str {
    METHODS
        .iter()
        .find(|(_, listed, ..)| *listed == method)
        .map_or("", |(name, ..)| name)
}
