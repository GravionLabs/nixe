//! The integration tests: one binary, so the crate is linked once for all of them (#1919). Each
//! module is one topic; a new test goes into one of them or into a new `mod` here.

// The same guard as the unit tests use: the directory is removed when it drops, also on a panic.
#[path = "../../src/test_dir.rs"]
mod test_dir;

mod android_back;
mod android_project;
mod android_workflow;
mod changelog;
mod check;
mod cli;
mod cli_bases;
mod cli_eval;
mod cli_periodic;
mod cli_search;
mod cli_tasks;
mod clip_crates;
mod csp;
mod ios_bundle;
mod mcp;
mod mcp_bases;
mod mcp_clip;
mod mcp_search;
mod obsidian_reads;
mod release_workflow;
mod test_modules;
mod updater;
mod workflow_security;
