//! Images as values of the language.

use crate::bases::BaseCover;

/// What `image()` makes.
#[derive(Debug, Clone, PartialEq)]
pub struct Image {
    /// What the function was given, as written.
    pub source: String,
    /// The file of the vault (`Path`) or the web address (`Url`) the source names.
    pub found: Option<BaseCover>,
}

impl Image {
    /// The path in the vault or the address; the source when it names no image.
    pub fn text(&self) -> &str {
        match &self.found {
            Some(BaseCover::Path(text) | BaseCover::Url(text) | BaseCover::Color(text)) => text,
            None => &self.source,
        }
    }
}
