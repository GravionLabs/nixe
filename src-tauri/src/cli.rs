//! Read-only vault queries from the command line: `nixe search`, `backlinks`, `links`, `tags`,
//! `notes`, `tasks` and `props`. They open no window: `try_run` answers before Tauri starts.
//! The index is the one the app uses; it is brought up to date (incremental scan) first.

use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::index::{self, read, scan, search, tasks};
use crate::vault::{find_vault_root, resolve::resolve_link};
use crate::workspace::WorkspaceRoot;
use crate::APP_IDENTIFIER;

const SUBCOMMANDS: &[&str] = &[
    "search",
    "backlinks",
    "links",
    "tags",
    "notes",
    "tasks",
    "props",
    "check",
    "new",
    "append",
    "clip",
    "import-links",
    "export-links",
    "daily",
    "mcp",
    "native-host",
    "vault",
    "version",
];

pub const USAGE: &str = "\
usage: nixe <path>|-                       open the viewer
       nixe search <query> [--vault <dir>] [--json]
       nixe backlinks <note> [--vault <dir>] [--json]
       nixe links <note> [--vault <dir>] [--json]
       nixe tags [--vault <dir>] [--json]
       nixe notes [--tag <tag>]... [--path <prefix>] [--vault <dir>] [--json]
       nixe tasks [text] [--path <prefix>] [--tag <tag>]... [--done] [--vault <dir>] [--json]   open tasks; --done also the done ones
       nixe props <note> [--vault <dir>] [--json]
       nixe check [--exclude <dir>]... [--links [--force]] [--vault <dir>] [--json]   exit 1 on broken or dead links
       nixe new <title> [--folder <dir>] [--open] [--vault <dir>]
       nixe clip <url> [--tag <t>]... [--folder <dir>] [--title <t>] [--html <file>|-] [--json] [--open] [--vault <dir>]
       nixe import-links <file> [--folder <dir>] [--fetch] [--json] [--vault <dir>]   bookmarks (Netscape HTML), Pocket, Raindrop CSV or Linkwarden JSON
       nixe export-links [--out <file>] [--folder <collection>] [--vault <dir>]   the link notes as a bookmark file (Netscape HTML)
       nixe append <note> [text] [--vault <dir>]   text from stdin when omitted
       nixe append --inbox [text] [--vault <dir>]
       nixe daily [--append <text>] [--vault <dir>]   open today's daily note, or append to it
       nixe export <note> --format html|pdf [--out <file>] [--dark|--light] [--page-size A4] [--vault <dir>]
       nixe export <folder> --format pdf --out <dir> [--include <glob>]... [--exclude <dir>]... [--dark|--light] [--page-size A4] [--vault <dir>]   one PDF per note
       nixe export <folder> --site <out> [--exclude <dir>]... [--vault <dir>]   a folder as a static website
       nixe vault profiles [--json]               list the vault profiles, built-in and own
       nixe vault setup <profile> [--language <code>] [--vault <dir>] [--dry-run] [--json]   apply a profile to a vault (exit 3: refused)
       nixe version [--json]                      print the version of Nixe
       nixe native-host                           Native Messaging host of the browser extension (started by the browser)
       nixe mcp [--vault <dir>]... [--allow-clip] [--allow-write [--review-branch <name>]]   MCP server over stdio (read-only; --allow-write adds create_note, append_note, set_property; --review-branch commits them to a review branch)

search, notes and tags also take several --vault <dir> or --workspace <name> (a saved
workspace) and then name the root of each result; search accepts root:<name> to narrow it.";

/// Runs the subcommand named by the process arguments. `None` when they name none (the viewer
/// starts); otherwise the exit code, after the answer went to stdout and errors to stderr.
pub fn try_run() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !is_subcommand(&args) {
        return None;
    }
    let cwd = std::env::current_dir().unwrap_or_default();
    if args[0] == "version" {
        return Some(run_version(
            &args[1..],
            &mut std::io::stdout().lock(),
            &mut std::io::stderr().lock(),
        ));
    }
    if args[0] == "vault" {
        return Some(crate::cli_vault::run(
            &args[1..],
            &cwd,
            app_data_dir().as_deref(),
            &mut std::io::stdout().lock(),
            &mut std::io::stderr().lock(),
        ));
    }
    let site = args[0] == "export" && parse(&args[1..]).is_ok_and(|p| p.site.is_some());
    if args[0] == "export" && !site {
        return export_request(&args[1..], &cwd);
    }
    // A site needs no index and no window, so it runs without the data directory too.
    let Some(data) = app_data_dir().or_else(|| site.then(PathBuf::new)) else {
        eprintln!("nixe: cannot locate the application data directory");
        return Some(1);
    };
    if args[0] == "native-host" {
        // The browser may add arguments (the origin of the extension); stdout is for frames only.
        return Some(match crate::native_host::run(&data) {
            Ok(()) => 0,
            Err(CliError::Usage(msg) | CliError::Failed(msg)) => {
                eprintln!("nixe: {msg}");
                1
            }
        });
    }
    if args[0] == "mcp" {
        return Some(match crate::mcp::run(&args[1..], &cwd, &data) {
            Ok(()) => 0,
            Err(CliError::Usage(msg)) => {
                eprintln!("nixe: {msg}\n{USAGE}");
                2
            }
            Err(CliError::Failed(msg)) => {
                eprintln!("nixe: {msg}");
                1
            }
        });
    }
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    let code = match execute(&args, &cwd, &data, &mut out) {
        Ok(()) => 0,
        Err(CliError::Usage(msg)) => {
            eprintln!("nixe: {msg}\n{USAGE}");
            2
        }
        Err(CliError::Failed(msg)) => {
            eprintln!("nixe: {msg}");
            1
        }
    };
    // A closed pipe (`nixe tags | head`) is not an error worth reporting.
    let _ = out.flush();
    Some(code)
}

/// `nixe version [--json]`: prints the version of this build. Needs neither the data directory nor a window.
fn run_version(args: &[String], out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let version = env!("CARGO_PKG_VERSION");
    let text = match args {
        [] => version.to_string(),
        [flag] if flag == "--json" => format!("{{\"version\":\"{version}\"}}"),
        _ => {
            let _ = writeln!(err, "nixe: version takes only --json\n{USAGE}");
            return 2;
        }
    };
    let _ = writeln!(out, "{text}");
    0
}

/// True when the first argument names a subcommand.
pub fn is_subcommand(args: &[String]) -> bool {
    args.first()
        .is_some_and(|a| a == "export" || SUBCOMMANDS.contains(&a.as_str()))
}

/// `nixe export`: checks the arguments and keeps the request for the app to run. `None` starts
/// the app (hidden for HTML); a wrong request ends here with its exit code.
fn export_request(args: &[String], cwd: &Path) -> Option<i32> {
    let result = app_data_dir()
        .ok_or_else(|| CliError::Failed("cannot locate the application data directory".into()))
        .and_then(|data| parse_export(args, cwd, &data, true));
    match result {
        // A folder without a note to export needs no app.
        Ok(request) if request.notes.as_ref().is_some_and(Vec::is_empty) => {
            eprintln!("nixe: no notes to export");
            Some(0)
        }
        Ok(request) => {
            let _ = crate::cli_export::REQUEST.set(request);
            None
        }
        Err(CliError::Usage(msg)) => {
            eprintln!("nixe: {msg}\n{USAGE}");
            Some(2)
        }
        Err(CliError::Failed(msg)) => {
            eprintln!("nixe: {msg}");
            Some(1)
        }
    }
}

/// `nixe export <folder> --site <out>`: writes the website; the answer is one line.
fn export_site(p: &Parsed, cwd: &Path, out: &mut dyn Write) -> Result<(), CliError> {
    let (Some(site), [folder]) = (p.site.as_deref(), p.positional.as_slice()) else {
        return Err(CliError::Usage(
            "`export` takes one note and --format, or one folder and --site <out>".into(),
        ));
    };
    if p.format.is_some() || p.out.is_some() || !p.include.is_empty() {
        return Err(CliError::Usage(
            "--site cannot be combined with --format, --out or --include".into(),
        ));
    }
    let folder = dunce::canonicalize(cwd.join(folder))
        .map_err(|e| CliError::Failed(format!("{folder}: {e}")))?;
    if !folder.is_dir() {
        return Err(CliError::Failed(format!(
            "{}: not a folder",
            folder.display()
        )));
    }
    let root = match p.vaults.as_slice() {
        [] => find_vault_root(&folder),
        [v] => vault_root(Some(v), cwd)?,
        _ => return Err(CliError::Usage("`export` works on one vault".into())),
    };
    let summary = crate::site::export_site(&crate::site::SiteOptions {
        root,
        folder,
        out: cwd.join(site),
        exclude: p.exclude.clone(),
    })
    .map_err(CliError::Failed)?;
    for warning in &summary.warnings {
        eprintln!("nixe: warning: {warning}");
    }
    let site = crate::path_to_string(&cwd.join(site));
    let (pages, files, n) = (summary.pages, summary.files, summary.excluded);
    writeln!(out, "{site}: {pages} pages, {files} files, {n} left out")
        .map_err(|e| CliError::Failed(e.to_string()))
}

/// The export the arguments after `export` ask for.
pub fn parse_export(
    args: &[String],
    cwd: &Path,
    app_data: &Path,
    headless: bool,
) -> Result<crate::cli_export::ExportRequest, CliError> {
    let p = parse(args)?;
    let opts = crate::cli_export::Options {
        vaults: p.vaults,
        workspace: p.workspace,
        positional: p.positional,
        format: p.format,
        out: p.out,
        dark: p.dark,
        page_size: p.page_size,
        include: p.include,
        exclude: p.exclude,
    };
    crate::cli_export::resolve(&opts, cwd, app_data, headless)
}

/// Where the app keeps its data (exposed for the second-instance hand-over).
pub fn data_dir() -> Option<PathBuf> {
    app_data_dir()
}

#[derive(Debug, PartialEq, Eq)]
pub enum CliError {
    /// Wrong arguments; the exit code is 2.
    Usage(String),
    /// The query could not be answered; the exit code is 1.
    Failed(String),
}

impl From<rusqlite::Error> for CliError {
    fn from(e: rusqlite::Error) -> Self {
        CliError::Failed(format!("index: {e}"))
    }
}

/// Where the app keeps its data, without a running app (the same place Tauri resolves).
fn app_data_dir() -> Option<PathBuf> {
    let var = |name: &str| {
        std::env::var_os(name)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    if cfg!(target_os = "macos") {
        var("HOME").map(|h| h.join("Library/Application Support").join(APP_IDENTIFIER))
    } else if cfg!(windows) {
        var("APPDATA").map(|d| d.join(APP_IDENTIFIER))
    } else {
        var("XDG_DATA_HOME")
            .or_else(|| var("HOME").map(|h| h.join(".local/share")))
            .map(|d| d.join(APP_IDENTIFIER))
    }
}

#[derive(Debug, Default)]
pub(crate) struct Parsed {
    vaults: Vec<String>,
    workspace: Option<String>,
    json: bool,
    tags: Vec<String>,
    exclude: Vec<String>,
    include: Vec<String>,
    links: bool,
    done: bool,
    force: bool,
    fetch: bool,
    path: String,
    folder: Option<String>,
    title: Option<String>,
    html: Option<String>,
    open: bool,
    inbox: bool,
    append: Option<String>,
    format: Option<String>,
    out: Option<String>,
    dark: Option<bool>,
    page_size: Option<String>,
    site: Option<String>,
    positional: Vec<String>,
}

pub(crate) fn parse(args: &[String]) -> Result<Parsed, CliError> {
    let mut p = Parsed::default();
    let mut it = args.iter();
    let value = |flag: &str, inline: Option<&str>, it: &mut std::slice::Iter<String>| {
        inline
            .map(str::to_string)
            .or_else(|| it.next().cloned())
            .ok_or_else(|| CliError::Usage(format!("{flag} needs a value")))
    };
    while let Some(arg) = it.next() {
        let (flag, inline) = match arg.split_once('=') {
            Some((f, v)) if f.starts_with("--") => (f, Some(v)),
            _ => (arg.as_str(), None),
        };
        match flag {
            "--json" => p.json = true,
            "--open" => p.open = true,
            "--links" => p.links = true,
            "--done" => p.done = true,
            "--force" => p.force = true,
            "--fetch" => p.fetch = true,
            "--inbox" => p.inbox = true,
            "--dark" => p.dark = Some(true),
            "--light" => p.dark = Some(false),
            "--format" => p.format = Some(value(flag, inline, &mut it)?),
            "--site" => p.site = Some(value(flag, inline, &mut it)?),
            "--out" => p.out = Some(value(flag, inline, &mut it)?),
            "--page-size" => p.page_size = Some(value(flag, inline, &mut it)?),
            "--append" => p.append = Some(value(flag, inline, &mut it)?),
            "--title" => p.title = Some(value(flag, inline, &mut it)?),
            "--html" => p.html = Some(value(flag, inline, &mut it)?),
            "--folder" => p.folder = Some(value(flag, inline, &mut it)?),
            "--vault" => p.vaults.push(value(flag, inline, &mut it)?),
            "--workspace" => p.workspace = Some(value(flag, inline, &mut it)?),
            "--tag" => p.tags.push(value(flag, inline, &mut it)?),
            "--exclude" => p.exclude.push(value(flag, inline, &mut it)?),
            "--include" => p.include.push(value(flag, inline, &mut it)?),
            "--path" => p.path = value(flag, inline, &mut it)?,
            _ if flag.starts_with("--") => {
                return Err(CliError::Usage(format!("unknown option {flag}")))
            }
            _ => p.positional.push(arg.clone()),
        }
    }
    Ok(p)
}

/// The vault: `--vault`, else the vault containing `cwd`.
pub(crate) fn vault_root(vault: Option<&str>, cwd: &Path) -> Result<PathBuf, CliError> {
    match vault {
        Some(v) => {
            let dir = dunce::canonicalize(cwd.join(v))
                .map_err(|e| CliError::Failed(format!("{v}: {e}")))?;
            if dir.is_dir() {
                Ok(dir)
            } else {
                Err(CliError::Failed(format!("{v}: not a directory")))
            }
        }
        None => Ok(find_vault_root(
            &dunce::canonicalize(cwd).unwrap_or_else(|_| cwd.to_path_buf()),
        )),
    }
}

/// The folders a command covers: the saved workspace `workspace` (its folders that still exist),
/// else every `--vault`, else the vault containing `cwd`. Each root has a unique name.
pub(crate) fn select_roots(
    vaults: &[String],
    workspace: Option<&str>,
    cwd: &Path,
    app_data: &Path,
) -> Result<Vec<WorkspaceRoot>, CliError> {
    if let Some(name) = workspace {
        if !vaults.is_empty() {
            return Err(CliError::Usage(
                "--workspace and --vault cannot be combined".into(),
            ));
        }
        let ws = crate::workspace::load(
            app_data,
            name,
            &crate::workspace::Locations::from_env().with_own(app_data),
        )
        .map_err(CliError::Failed)?;
        let present: Vec<WorkspaceRoot> = ws
            .roots
            .into_iter()
            .filter(|r| Path::new(&r.path).is_dir())
            .collect();
        if present.is_empty() {
            return Err(CliError::Failed(format!(
                "workspace \"{name}\": none of its folders exists"
            )));
        }
        return Ok(present);
    }
    let paths = if vaults.is_empty() {
        vec![vault_root(None, cwd)?]
    } else {
        vaults
            .iter()
            .map(|v| vault_root(Some(v), cwd))
            .collect::<Result<Vec<_>, _>>()?
    };
    Ok(crate::workspace::name_roots(&paths))
}

/// `nixe clip <url>`: saves the page as a link note; prints its path (or `{path, created}`).
#[cfg(desktop)]
fn clip(
    p: &Parsed,
    root: &Path,
    app_data: &Path,
    cwd: &Path,
    input: &mut dyn std::io::Read,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    use crate::links::{self, fetch};
    let [url] = p.positional.as_slice() else {
        return Err(CliError::Usage("`clip` takes exactly one URL".into()));
    };
    let html = match p.html.as_deref() {
        None => None,
        Some(source) => {
            let mut bytes = Vec::new();
            if source == "-" {
                input.read_to_end(&mut bytes)
            } else {
                std::fs::read(cwd.join(source)).map(|b| {
                    bytes = b;
                    bytes.len()
                })
            }
            .map_err(|e| CliError::Failed(format!("{source}: {e}")))?;
            Some(fetch::decode(&bytes, None))
        }
    };
    let result = links::clip(
        root,
        app_data,
        links::ClipRequest {
            url: url.clone(),
            source: html.map_or_else(links::Source::default, links::Source::Given),
            title: p.title.clone(),
            tags: p.tags.clone(),
            folder: p.folder.clone(),
            ..links::ClipRequest::default()
        },
        &fetch::fetch,
    )
    .map_err(CliError::Failed)?;
    for warning in &result.warnings {
        eprintln!("nixe: warning: {warning}");
    }
    if p.json {
        let json = serde_json::to_string(&result).map_err(|e| CliError::Failed(e.to_string()))?;
        writeln!(out, "{json}")
    } else if result.created {
        writeln!(out, "{}", result.path.display())
    } else {
        writeln!(out, "exists: {}", result.path.display())
    }
    .map_err(|e| CliError::Failed(e.to_string()))?;
    if p.open {
        crate::cli_write::open_in_viewer(&result.path)?;
    }
    Ok(())
}

#[cfg(not(desktop))]
fn clip(
    _: &Parsed,
    _: &Path,
    _: &Path,
    _: &Path,
    _: &mut dyn std::io::Read,
    _: &mut dyn Write,
) -> Result<(), CliError> {
    Err(CliError::Failed(
        "`clip` is not available on this platform".into(),
    ))
}

/// `nixe import-links <file>`: a bookmark or Pocket export becomes link notes. Prints the
/// counts (or them as JSON); a page that failed makes the exit code 1.
#[cfg(desktop)]
fn import_links(
    p: &Parsed,
    root: &Path,
    app_data: &Path,
    cwd: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    use crate::links::{fetch, import};
    let [file] = p.positional.as_slice() else {
        return Err(CliError::Usage(
            "`import-links` takes exactly one file".into(),
        ));
    };
    let bytes =
        std::fs::read(cwd.join(file)).map_err(|e| CliError::Failed(format!("{file}: {e}")))?;
    let entries =
        import::parse_file(&bytes).map_err(|e| CliError::Failed(format!("{file}: {e}")))?;
    let summary = import::import(
        root,
        app_data,
        &entries,
        p.folder.as_deref(),
        p.fetch,
        &chrono::Local::now().fixed_offset(),
        &fetch::fetch,
    );
    for line in summary.warnings.iter().chain(&summary.failed) {
        eprintln!("nixe: warning: {line}");
    }
    if p.json {
        let json = serde_json::json!({
            "created": summary.created,
            "skipped": summary.skipped,
            "failed": summary.failed,
        });
        writeln!(out, "{json}")
    } else {
        writeln!(
            out,
            "created {}, skipped {}, failed {}",
            summary.created,
            summary.skipped,
            summary.failed.len()
        )
    }
    .map_err(|e| CliError::Failed(e.to_string()))?;
    if summary.failed.is_empty() {
        Ok(())
    } else {
        Err(CliError::Failed(format!(
            "{} of {} bookmarks could not be saved",
            summary.failed.len(),
            entries.len()
        )))
    }
}

#[cfg(not(desktop))]
fn import_links(
    _: &Parsed,
    _: &Path,
    _: &Path,
    _: &Path,
    _: &mut dyn Write,
) -> Result<(), CliError> {
    Err(CliError::Failed(
        "`import-links` is not available on this platform".into(),
    ))
}

/// `nixe export-links`: the link notes as Netscape bookmark HTML, to `--out` or to stdout. The
/// last line on stderr counts what was written.
fn export_links(
    p: &Parsed,
    root: &Path,
    app_data: &Path,
    cwd: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    let root = dunce::canonicalize(root)
        .map_err(|e| CliError::Failed(format!("{}: {e}", root.display())))?;
    let mut conn = index::open(&index::index_path(app_data, &root))?;
    scan(&mut conn, &root, |_| {})?;
    let name = crate::links::export::vault_name(&root);
    let exported = crate::links::export::netscape(&conn, &root, &name, p.folder.as_deref())
        .map_err(CliError::Failed)?;
    match &p.out {
        Some(file) => std::fs::write(cwd.join(file), &exported.html)
            .map_err(|e| CliError::Failed(format!("{file}: {e}")))?,
        None => out
            .write_all(exported.html.as_bytes())
            .map_err(|e| CliError::Failed(e.to_string()))?,
    }
    eprintln!(
        "nixe: exported {} links in {} folders ({} skipped without an http(s) url)",
        exported.links, exported.folders, exported.skipped
    );
    Ok(())
}

/// The one vault of a command that cannot cover several.
fn one_root(command: &str, p: &Parsed, cwd: &Path, app_data: &Path) -> Result<PathBuf, CliError> {
    let roots = select_roots(&p.vaults, p.workspace.as_deref(), cwd, app_data)?;
    match roots.as_slice() {
        [root] => Ok(PathBuf::from(&root.path)),
        _ => Err(CliError::Usage(format!(
            "`{command}` works on one vault; only search, notes and tags cover several"
        ))),
    }
}

/// A result of a command over several roots, with the root it came from.
#[derive(Serialize)]
struct Rooted<T: Serialize> {
    root: String,
    #[serde(flatten)]
    item: T,
}

/// Runs one subcommand (`args[0]`) and writes its answer to `out`. The index lives below
/// `app_data` and is updated from the vault first.
pub fn execute(
    args: &[String],
    cwd: &Path,
    app_data: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    execute_with(args, cwd, app_data, &mut std::io::stdin().lock(), out)
}

/// Like `execute`, with the standard input given (`append` reads it when no text is passed).
pub fn execute_with(
    args: &[String],
    cwd: &Path,
    app_data: &Path,
    input: &mut dyn std::io::Read,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    let command = args.first().map(String::as_str).unwrap_or_default();
    let p = parse(&args[1..])?;
    if matches!(command, "new" | "append") {
        let root = one_root(command, &p, cwd, app_data)?;
        let request = crate::cli_write::Request {
            positional: &p.positional,
            folder: p.folder.as_deref(),
            open: p.open,
            inbox: p.inbox,
        };
        return crate::cli_write::run(command, &request, &root, app_data, input, out);
    }
    if command == "clip" {
        let root = one_root(command, &p, cwd, app_data)?;
        return clip(&p, &root, app_data, cwd, input, out);
    }
    if command == "import-links" {
        let root = one_root(command, &p, cwd, app_data)?;
        return import_links(&p, &root, app_data, cwd, out);
    }
    if command == "export-links" {
        if !p.positional.is_empty() {
            return Err(CliError::Usage("`export-links` takes no arguments".into()));
        }
        let root = one_root(command, &p, cwd, app_data)?;
        return export_links(&p, &root, app_data, cwd, out);
    }
    if command == "daily" {
        if !p.positional.is_empty() {
            return Err(CliError::Usage("`daily` takes no arguments".into()));
        }
        let root = one_root(command, &p, cwd, app_data)?;
        return crate::daily::run(
            &root,
            p.append.as_deref(),
            chrono::Local::now().fixed_offset(),
            out,
        );
    }
    if command == "export" {
        return export_site(&p, cwd, out);
    }
    if command == "check" {
        if !p.positional.is_empty() {
            return Err(CliError::Usage("`check` takes no arguments".into()));
        }
        if p.force && !p.links {
            return Err(CliError::Usage("`--force` needs `--links`".into()));
        }
        return check(&p, cwd, app_data, out);
    }
    let needs_note = matches!(command, "backlinks" | "links" | "props");
    let needs_text = command == "search";
    let takes_text = needs_text || command == "tasks";
    let expected = usize::from(needs_note);
    if (needs_text && p.positional.is_empty()) || (!takes_text && p.positional.len() != expected) {
        return Err(CliError::Usage(format!(
            "wrong number of arguments for `{command}`"
        )));
    }
    let roots = select_roots(&p.vaults, p.workspace.as_deref(), cwd, app_data)?;
    if roots.len() > 1 {
        return execute_roots(command, &p, &roots, app_data, out);
    }
    let root = PathBuf::from(&roots[0].path);
    let mut conn = index::open(&index::index_path(app_data, &root))?;
    scan(&mut conn, &root, |_| {})?;

    match command {
        "search" => {
            let mut hits = search::search(&conn, &p.positional.join(" "))?;
            for snippet in hits.iter_mut().flat_map(|h| h.snippets.iter_mut()) {
                snippet.text.retain(|c| c != '\u{1}' && c != '\u{2}');
            }
            emit(out, p.json, &hits, |h| {
                let mut s = format!("{}  {}\n", h.path, h.title);
                for sn in &h.snippets {
                    s.push_str(&format!("  {}: {}\n", sn.line, sn.text));
                }
                s
            })
        }
        "backlinks" => {
            let path = note_path(&conn, &p.positional[0])?;
            let rows = read::backlinks(&conn, &path)?;
            emit(out, p.json, &rows, |b| {
                format!("{}:{}  {}\n", b.source, b.line, b.context)
            })
        }
        "links" => {
            let record = note_record(&conn, &p.positional[0])?;
            emit(out, p.json, &record.links, |l| {
                let target = match &l.resolved {
                    Some(r) => r.clone(),
                    None => "(unresolved)".to_string(),
                };
                format!("{:<8} {} -> {}\n", l.kind, l.target, target)
            })
        }
        "tags" => emit(out, p.json, &read::tags(&conn)?, |t| {
            format!("{:>5}  #{}\n", t.count, t.tag)
        }),
        "notes" => emit(
            out,
            p.json,
            &read::notes_filtered(&conn, &p.tags, &p.path)?,
            |n| format!("{}  {}\n", n.path, n.title),
        ),
        "tasks" => {
            let filter = tasks::TaskFilter {
                text: p.positional.join(" "),
                path: p.path,
                tags: p.tags,
                done: p.done,
            };
            let templates = crate::fileops::template_folder(&root);
            let rows = tasks::tasks(&conn, &filter, templates.as_deref())?;
            emit(out, p.json, &rows, |t| {
                let mark = if t.done { 'x' } else { ' ' };
                format!("{}:{}  [{mark}] {}\n", t.path, t.line, t.text)
            })
        }
        _ => {
            let record = note_record(&conn, &p.positional[0])?;
            emit(out, p.json, &record.properties, |pr| {
                format!("{} ({}): {}\n", pr.key, pr.kind, display_value(&pr.value))
            })
        }
    }
}

/// `search`, `notes` and `tags` over several roots (#117): every root is brought up to date, the
/// answer names the root of each result.
fn execute_roots(
    command: &str,
    p: &Parsed,
    roots: &[WorkspaceRoot],
    app_data: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    if !matches!(command, "search" | "notes" | "tags") {
        return Err(CliError::Usage(format!(
            "`{command}` works on one vault; only search, notes and tags cover several"
        )));
    }
    let mut conns = Vec::new();
    for r in roots {
        let mut conn = index::open(&index::index_path(app_data, Path::new(&r.path)))?;
        scan(&mut conn, Path::new(&r.path), |_| {})?;
        conns.push(conn);
    }
    match command {
        "search" => {
            let list: Vec<search::SearchRoot> = roots
                .iter()
                .zip(&conns)
                .map(|(r, conn)| search::SearchRoot {
                    name: &r.name,
                    path: &r.path,
                    conn,
                })
                .collect();
            let mut hits = search::search_roots(&list, &p.positional.join(" "))?;
            for snippet in hits.iter_mut().flat_map(|h| h.snippets.iter_mut()) {
                snippet.text.retain(|c| c != '\u{1}' && c != '\u{2}');
            }
            emit(out, p.json, &hits, |h| {
                let mut s = format!(
                    "{}:{}  {}\n",
                    h.root.as_deref().unwrap_or_default(),
                    h.path,
                    h.title
                );
                for sn in &h.snippets {
                    s.push_str(&format!("  {}: {}\n", sn.line, sn.text));
                }
                s
            })
        }
        "notes" => {
            let mut rows = Vec::new();
            for (r, conn) in roots.iter().zip(&conns) {
                for item in read::notes_filtered(conn, &p.tags, &p.path)? {
                    rows.push(Rooted {
                        root: r.name.clone(),
                        item,
                    });
                }
            }
            emit(out, p.json, &rows, |n| {
                format!("{}:{}  {}\n", n.root, n.item.path, n.item.title)
            })
        }
        _ => {
            let mut sums: std::collections::BTreeMap<String, usize> = Default::default();
            for conn in &conns {
                for t in read::tags(conn)? {
                    *sums.entry(t.tag).or_default() += t.count;
                }
            }
            let mut tags: Vec<read::TagCount> = sums
                .into_iter()
                .map(|(tag, count)| read::TagCount { tag, count })
                .collect();
            tags.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.tag.cmp(&b.tag)));
            emit(out, p.json, &tags, |t| {
                format!("{:>5}  #{}\n", t.count, t.tag)
            })
        }
    }
}

/// `nixe check`: prints the health report; fails (exit 1) when a link is broken.
fn check(p: &Parsed, cwd: &Path, app_data: &Path, out: &mut dyn Write) -> Result<(), CliError> {
    let root = one_root("check", p, cwd, app_data)?;
    let mut conn = index::open(&index::index_path(app_data, &root))?;
    scan(&mut conn, &root, |_| {})?;
    let report = index::health::report(&conn, &p.exclude)?;
    // Opt-in: the only part of `check` that uses the network.
    let dead = if p.links {
        let notes = index::health::link_notes(&conn, &p.exclude)?;
        Some(
            crate::links::dead::check(
                &notes,
                &crate::links::dead::cache_path(app_data, &root),
                p.force,
                &crate::links::dead::Settings::default(),
                chrono::Local::now().fixed_offset(),
            )
            .map_err(CliError::Failed)?,
        )
    } else {
        None
    };
    let text = if p.json {
        let mut value =
            serde_json::to_value(&report).map_err(|e| CliError::Failed(e.to_string()))?;
        if let (Some(dead), Some(map)) = (&dead, value.as_object_mut()) {
            map.insert(
                "deadLinks".into(),
                serde_json::to_value(dead).map_err(|e| CliError::Failed(e.to_string()))?,
            );
        }
        let mut s =
            serde_json::to_string_pretty(&value).map_err(|e| CliError::Failed(e.to_string()))?;
        s.push('\n');
        s
    } else {
        let mut s = health_text(&report);
        if let Some(dead) = &dead {
            s.push_str(&format!("Dead links ({})\n", dead.len()));
            for d in dead {
                s.push_str(&format!("  {}  {}  ({})", d.source, d.url, d.reason));
                if let Some(snap) = &d.snapshot {
                    s.push_str(&format!("  archive: {snap}"));
                }
                s.push('\n');
            }
        }
        s
    };
    out.write_all(text.as_bytes())
        .map_err(|e| CliError::Failed(e.to_string()))?;
    let broken = report.broken_links.len();
    let dead = dead.map_or(0, |d| d.len());
    match (broken, dead) {
        (0, 0) => Ok(()),
        (b, 0) => Err(CliError::Failed(format!("{b} broken link(s)"))),
        (0, d) => Err(CliError::Failed(format!("{d} dead link(s)"))),
        (b, d) => Err(CliError::Failed(format!(
            "{b} broken link(s), {d} dead link(s)"
        ))),
    }
}

fn health_text(r: &index::health::HealthReport) -> String {
    let mut s = format!("Broken links ({})\n", r.broken_links.len());
    for l in &r.broken_links {
        s.push_str(&format!("  {}:{}  {}\n", l.source, l.line, l.context));
    }
    s.push_str(&format!("Orphan notes ({})\n", r.orphans.len()));
    for n in &r.orphans {
        s.push_str(&format!("  {}\n", n.path));
    }
    s.push_str(&format!("Duplicate basenames ({})\n", r.duplicates.len()));
    for d in &r.duplicates {
        s.push_str(&format!("  {}: {}\n", d.name, d.paths.join(", ")));
    }
    s.push_str(&format!(
        "Unused attachments ({})\n",
        r.unused_attachments.len()
    ));
    for a in &r.unused_attachments {
        s.push_str(&format!("  {a}\n"));
    }
    s.push_str(&format!(
        "Large attachments ({})\n",
        r.large_attachments.len()
    ));
    for a in &r.large_attachments {
        s.push_str(&format!(
            "  {}  {:.1} MB\n",
            a.path,
            a.size as f64 / 1_048_576.0
        ));
    }
    s
}

fn display_value(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Null => String::new(),
        other => other.to_string(),
    }
}

/// Writes `rows` as pretty JSON, or as text with `line` per row.
fn emit<T: Serialize>(
    out: &mut dyn Write,
    json: bool,
    rows: &[T],
    line: impl Fn(&T) -> String,
) -> Result<(), CliError> {
    let text = if json {
        let mut s =
            serde_json::to_string_pretty(rows).map_err(|e| CliError::Failed(e.to_string()))?;
        s.push('\n');
        s
    } else {
        rows.iter().map(line).collect()
    };
    out.write_all(text.as_bytes())
        .map_err(|e| CliError::Failed(e.to_string()))
}

/// The indexed path for `name`: a vault-relative path, with or without `.md`, or a unique
/// note name (the same rules as a wikilink).
pub(crate) fn note_path(conn: &rusqlite::Connection, name: &str) -> Result<String, CliError> {
    let name = name.trim_start_matches("./");
    // A highlight file is no note, but the path of a search hit names it (#828).
    if index::is_highlight(name) && read::note_meta(conn, name)?.is_some() {
        return Ok(name.to_string());
    }
    let paths: Vec<String> = read::notes(conn)?.into_iter().map(|n| n.path).collect();
    resolve_link(name, &paths)
        .ok_or_else(|| CliError::Failed(format!("{name}: no such note, or the name is ambiguous")))
}

fn note_record(conn: &rusqlite::Connection, name: &str) -> Result<read::NoteRecord, CliError> {
    let path = note_path(conn, name)?;
    read::note_meta(conn, &path)?.ok_or_else(|| CliError::Failed(format!("{name}: not indexed")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn only_a_leading_subcommand_name_skips_the_viewer() {
        assert!(is_subcommand(&args(&["search", "x"])));
        assert!(is_subcommand(&args(&["tags"])));
        assert!(is_subcommand(&args(&["tasks"])));
        assert!(!is_subcommand(&args(&["./tasks"])));
        assert!(USAGE.contains("nixe tasks [text]"));
        assert!(is_subcommand(&args(&["vault", "profiles"])));
        assert!(!is_subcommand(&args(&["./vault"])));
        assert!(USAGE.contains("nixe vault setup <profile>"));
        assert!(!is_subcommand(&args(&[])));
        assert!(!is_subcommand(&args(&["-"])));
        assert!(!is_subcommand(&args(&["notes.md"])));
        assert!(!is_subcommand(&args(&["./search"])));
        assert!(!is_subcommand(&args(&["--vault", "x", "search"])));
    }

    #[test]
    fn version_prints_the_version_plain_or_as_json() {
        let v = env!("CARGO_PKG_VERSION");
        assert!(is_subcommand(&args(&["version"])));
        assert!(USAGE
            .lines()
            .any(|l| l.trim_start().starts_with("nixe version")));
        let (mut out, mut err) = (Vec::new(), Vec::new());
        assert_eq!(run_version(&[], &mut out, &mut err), 0);
        assert_eq!(String::from_utf8(out).unwrap(), format!("{v}\n"));
        let mut out = Vec::new();
        assert_eq!(run_version(&args(&["--json"]), &mut out, &mut err), 0);
        assert_eq!(
            String::from_utf8(out).unwrap(),
            format!("{{\"version\":\"{v}\"}}\n")
        );
        assert!(err.is_empty());
    }

    #[test]
    fn version_refuses_other_arguments() {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        assert_eq!(run_version(&args(&["--help"]), &mut out, &mut err), 2);
        assert!(out.is_empty());
        assert!(String::from_utf8(err).unwrap().contains("nixe version"));
    }

    #[test]
    fn options_accept_an_equals_sign() {
        let p = parse(&args(&[
            "--vault=v",
            "--tag=a",
            "--tag",
            "b",
            "q",
            "--json",
        ]))
        .unwrap();
        assert_eq!(p.vaults, ["v"]);
        assert_eq!(p.tags, ["a", "b"]);
        assert_eq!(p.positional, ["q"]);
        assert!(p.json);
        assert!(parse(&args(&["--vault"])).is_err());
    }
}
