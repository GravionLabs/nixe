//! The `kanban` view: its settings (`image`, `imageFit`, `imageAspectRatio`, `columnWidth`, the
//! keys Obsidian writes into a `.base` file). The columns are the groups of the query; the frontend
//! makes them of the rows.

use serde::Serialize;

use super::cards::{cover_settings, number, Covers, ImageFit};
use super::parse::View;

/// The width of a column in pixels without `columnWidth`, and the range it is kept in.
const WIDTH: f64 = 260.0;
const WIDTHS: (f64, f64) = (150.0, 800.0);

/// The settings of a `kanban` view.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseKanban {
    /// Whether the cards have a cover.
    pub image: bool,
    pub image_fit: ImageFit,
    /// The height of the cover as a multiple of its width.
    pub image_aspect_ratio: f64,
    /// The width of a column in pixels.
    pub column_width: f64,
}

/// A compiled `kanban` view.
pub(super) struct Kanban {
    pub settings: BaseKanban,
    pub covers: Covers,
}

/// Reads the settings of a `kanban` view; the error is the message the tab shows. An `image` that
/// cannot be used is named in `unsupported`.
pub(super) fn compile(view: &View, unsupported: &mut Vec<String>) -> Result<Kanban, String> {
    let cover = cover_settings(view, unsupported)?;
    Ok(Kanban {
        settings: BaseKanban {
            image: cover.covers.shown(),
            image_fit: cover.image_fit,
            image_aspect_ratio: cover.image_aspect_ratio,
            column_width: number(&view.column_width, "columnWidth", WIDTH, WIDTHS)?,
        },
        covers: cover.covers,
    })
}
