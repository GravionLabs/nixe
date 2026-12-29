//! The settings of the community plugin Periodic Notes as sections of `.nixe/config.json` (#2115).
//! The file is read by the import, this module only turns its JSON object into the sections.

use serde_json::{Map, Value};

use super::{plain_path, put, text};

/// The sections the plugin sets; a period that is off or sets nothing has none.
#[derive(Debug, Default, PartialEq)]
pub(super) struct Periods {
    pub daily: Option<Map<String, Value>>,
    pub weekly: Option<Map<String, Value>>,
    pub monthly: Option<Map<String, Value>>,
}

/// The key of a period in the released shape and in a calendar set, and of its template there.
struct Shape {
    daily: &'static str,
    weekly: &'static str,
    monthly: &'static str,
    template: &'static str,
}

/// The released plugin: the periods at the top of the file.
const RELEASED: Shape = Shape {
    daily: "daily",
    weekly: "weekly",
    monthly: "monthly",
    template: "template",
};

/// The 1.0 beta: the periods in a calendar set.
const BETA: Shape = Shape {
    daily: "day",
    weekly: "week",
    monthly: "month",
    template: "templatePath",
};

/// The sections of the object `data` of the plugin, in the released shape or in the one of the 1.0
/// beta (`calendarSets`, of which the active set counts, else the first); `None` when it has
/// another shape.
pub(super) fn periods(data: &Map<String, Value>) -> Option<Periods> {
    let (holder, shape) = match data.get("calendarSets") {
        None => (data, RELEASED),
        Some(sets) => {
            let sets: Vec<&Map<String, Value>> = sets
                .as_array()?
                .iter()
                .map(Value::as_object)
                .collect::<Option<_>>()?;
            let active = data.get("activeCalendarSet").and_then(Value::as_str);
            let set = sets
                .iter()
                .find(|set| active.is_some() && set.get("id").and_then(Value::as_str) == active)
                .or_else(|| sets.first());
            match set {
                Some(set) => (*set, BETA),
                None => return Some(Periods::default()),
            }
        }
    };
    Some(Periods {
        daily: section(holder, shape.daily, shape.template)?,
        weekly: section(holder, shape.weekly, shape.template)?,
        monthly: section(holder, shape.monthly, shape.template)?,
    })
}

/// The section of the period `key`; the inner `None` when it is missing, off or sets nothing, the
/// outer one when it is no object.
fn section(
    holder: &Map<String, Value>,
    key: &str,
    template: &str,
) -> Option<Option<Map<String, Value>>> {
    let period = match holder.get(key) {
        None | Some(Value::Null) => return Some(None),
        Some(period) => period.as_object()?,
    };
    if period.get("enabled").and_then(Value::as_bool) != Some(true) {
        return Some(None);
    }
    let mut section = Map::new();
    put(&mut section, "folder", plain_path(period, "folder"));
    put(&mut section, "format", text(period, "format"));
    put(&mut section, "template", plain_path(period, template));
    Some((!section.is_empty()).then_some(section))
}
