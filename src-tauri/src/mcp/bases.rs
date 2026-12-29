//! The read-only tools for bases: `bases` and `base_rows`. The answer is the one of `nixe bases`
//! and `nixe base` (`index::base_answer`); `base_rows` caps it, so a large base does not fill the
//! context of the agent.

use rmcp::handler::server::wrapper::Parameters;
use rmcp::{schemars, tool, tool_router};
use serde::Deserialize;

use super::VaultServer;
use crate::index::base_answer;
use crate::moment::{Locale, Now};

const DEFAULT_ROWS: u64 = 50;
const MAX_ROWS: u64 = 200;

#[derive(Debug, Deserialize, schemars::JsonSchema)]
struct BasesArgs {
    /// Name of the root, when the server covers several.
    root: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
struct BaseRowsArgs {
    /// Vault-relative path or unique name of the base, with or without `.base` (`bases` lists
    /// them).
    base: String,
    /// Name of the view; default: the view the app starts with.
    view: Option<String>,
    /// Most rows to return, 1 to 200; default: 50.
    #[schemars(with = "Option<u64>")]
    limit: Option<serde_json::Number>,
    /// Name of the root, when the server covers several.
    root: Option<String>,
}

fn row_limit(limit: Option<&serde_json::Number>) -> Result<usize, String> {
    let Some(limit) = limit else {
        return Ok(DEFAULT_ROWS as usize);
    };
    limit
        .as_u64()
        .filter(|n| (1..=MAX_ROWS).contains(n))
        .map(|n| n as usize)
        .ok_or_else(|| format!("limit: {limit} is not a number from 1 to {MAX_ROWS}"))
}

#[tool_router(router = bases_router, vis = "pub(super)")]
impl VaultServer {
    #[tool(
        description = "The bases (`.base` files) of the vault with the name and type of their views; a broken base has an `error`.",
        annotations(read_only_hint = true)
    )]
    fn bases(&self, Parameters(a): Parameters<BasesArgs>) -> Result<String, String> {
        let root = self.pick(a.root.as_deref())?;
        Self::with_root(root, |c| base_answer::list(c, &root.path))
    }

    #[tool(
        description = "The rows of one view of a base, without `view` of the view the app starts with: `columns`, `rows` with their `cells`, `grouping`. At most 50 rows, `limit` takes 1 to 200; `total` is the number of rows of the view. A value longer than 200 characters is cut and ends in `…`.",
        annotations(read_only_hint = true)
    )]
    fn base_rows(&self, Parameters(a): Parameters<BaseRowsArgs>) -> Result<String, String> {
        let limit = row_limit(a.limit.as_ref())?;
        let root = self.pick(a.root.as_deref())?;
        Self::with_root(root, |c| {
            let now = Now {
                millis: chrono::Utc::now().timestamp_millis(),
                locale: Locale::of_vault(&root.path),
            };
            let (path, result) =
                base_answer::answer(c, &root.path, &a.base, a.view.as_deref(), now)?;
            Ok(base_answer::cap(
                base_answer::plain_answer(path, result),
                limit,
            ))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_limit_is_a_whole_number_from_1_to_200_and_50_without_one() {
        let limit = |text: &str| row_limit(Some(&serde_json::from_str(text).unwrap()));
        assert_eq!(row_limit(None), Ok(50));
        assert_eq!(limit("1"), Ok(1));
        assert_eq!(limit("200"), Ok(200));
        for bad in ["0", "201", "-1", "1.5"] {
            assert_eq!(
                limit(bad),
                Err(format!("limit: {bad} is not a number from 1 to 200"))
            );
        }
    }
}
