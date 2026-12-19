//! One triggered run: the branch from `HEAD`, the worktree with the input commit, the script and
//! the commit of the changed notes. Its Git steps take the lock of the vault (#1658).

use super::*;
use git2::{Signature, StatusOptions, WorktreeAddOptions};

pub(super) fn remove_worktree(repo: &Repository, name: &str, dir: &Path) {
    let _ = fs::remove_dir_all(dir);
    if let Ok(wt) = repo.find_worktree(name) {
        let mut opts = git2::WorktreePruneOptions::new();
        opts.valid(true).working_tree(true);
        if let Err(e) = wt.prune(Some(&mut opts)) {
            log::warn!("folder triggers: the worktree {name} stays registered: {e}");
        }
    }
}

fn signature(repo: &Repository) -> Result<Signature<'static>, git2::Error> {
    repo.signature()
        .or_else(|_| Signature::now("Nixe", "nixe@localhost"))
}

/// Commits `paths` (vault-relative; written or deleted in the working tree of `repo`) on its
/// `HEAD`, nothing else.
pub(super) fn commit_paths(
    repo: &Repository,
    paths: &[String],
    message: &str,
) -> Result<(), git2::Error> {
    let workdir = repo
        .workdir()
        .ok_or_else(|| git2::Error::from_str("no working tree"))?
        .to_owned();
    let parent = repo.head()?.peel_to_commit()?;
    let mut index = repo.index()?;
    for path in paths {
        if workdir.join(path).is_file() {
            index.add_path(Path::new(path))?;
        } else {
            index.remove_path(Path::new(path))?;
        }
    }
    index.write()?;
    let tree = repo.find_tree(index.write_tree()?)?;
    let sig = signature(repo)?;
    repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &[&parent])?;
    Ok(())
}

/// The changed paths of the working tree of `repo`: the notes, and the other files.
fn changed(repo: &Repository) -> Result<(Vec<String>, Vec<String>), git2::Error> {
    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false);
    let mut notes = Vec::new();
    let mut others = Vec::new();
    for entry in repo.statuses(Some(&mut opts))?.iter() {
        let Ok(path) = entry.path() else {
            continue;
        };
        if is_markdown_path(path) && candidate(path) {
            notes.push(path.to_owned());
        } else {
            others.push(path.to_owned());
        }
    }
    notes.sort();
    others.sort();
    Ok((notes, others))
}

/// A branch name of a run of `name` that does not exist yet.
fn branch_name(repo: &Repository, prefix: &str, name: &str, now: i64) -> String {
    use chrono::TimeZone;
    let stamp = chrono::Local
        .timestamp_millis_opt(now)
        .single()
        .map_or_else(
            || "00000000-000000".to_owned(),
            |t| t.format("%Y%m%d-%H%M%S").to_string(),
        );
    let base = format!("{prefix}script-{name}-{stamp}");
    let mut candidate = base.clone();
    let mut n = 2;
    while repo.find_branch(&candidate, BranchType::Local).is_ok() {
        candidate = format!("{base}-{n}");
        n += 1;
    }
    candidate
}

/// A triggered run of the script `script` (`name`, trusted with `sha256`) for the vault file `file`
/// on a new branch from `HEAD`: a temporary worktree in the app data directory, the input commit,
/// the run with the triggered flag, the commit of the changed notes. The user's working tree,
/// index and branch are not written. A run that does not end `ok` or changes no note leaves no
/// branch.
#[expect(
    clippy::too_many_arguments,
    reason = "the parts of one run that the engine settled"
)]
pub fn run_triggered(
    ctx: &Context,
    script: &str,
    name: &str,
    sha256: &str,
    file: &str,
    prefix: &str,
    now: i64,
    cancel: &AtomicBool,
) -> Ended {
    let script_file = match script_path(&ctx.vault, script) {
        Ok(path) => path,
        Err(e) => return Ended::refused(e),
    };
    match read_script(&script_file) {
        Ok(read) if read.sha256.eq_ignore_ascii_case(sha256) => {}
        Ok(_) => return Ended::refused(format!("{script} changed since it was trusted")),
        Err(e) => return Ended::refused(e),
    }
    if !candidate(file) {
        return Ended::refused(format!("{file}: not a file of the vault"));
    }
    let input = match fs::symlink_metadata(ctx.vault.join(file)) {
        Ok(m) if m.is_file() => match fs::read(ctx.vault.join(file)) {
            Ok(bytes) => bytes,
            Err(e) => return Ended::refused(format!("{file}: {e}")),
        },
        _ => return Ended::refused(format!("{file} is gone")),
    };
    let input_sha = sha256_hex(&input);
    // The Git steps of the run take the lock of the vault (#1658): the branch from `HEAD` and the
    // input commit, then the commit of the changed notes. The script runs between them without
    // it, so a long run never holds up a sync. A busy vault refuses or fails the run.
    let started = crate::git::lock::locked(&ctx.vault, || {
        let repo = Repository::open(&ctx.vault)
            .map_err(|e| format!("the vault is no Git repository: {}", e.message()))?;
        let head = repo
            .head()
            .and_then(|h| h.peel_to_commit())
            .map_err(|e| format!("the vault has no commit: {}", e.message()))?;
        let branch = branch_name(&repo, prefix, name, now);
        repo.branch(&branch, &head, false)
            .map_err(|e| format!("{branch}: {}", e.message()))?;
        drop(head);
        Ok((repo, branch))
    });
    let (repo, branch) = match started {
        Ok(started) => started,
        Err(e) => return Ended::refused(e),
    };
    let wt_name = format!(
        "{WORKTREE_PREFIX}{}",
        branch
            .strip_prefix(prefix)
            .unwrap_or(&branch)
            .trim_start_matches("script-")
            .replace(['/', '\\'], "-")
    );
    let wt_dir = ctx.data_dir.join(RUNS_DIR).join(&wt_name);
    let mut ended = (|| {
        let wt = crate::git::lock::locked(&ctx.vault, || {
            fs::create_dir_all(ctx.data_dir.join(RUNS_DIR))
                .map_err(|e| format!("{}: {e}", ctx.data_dir.display()))?;
            let reference = repo
                .find_reference(&format!("refs/heads/{branch}"))
                .map_err(|e| e.message().to_owned())?;
            let mut opts = WorktreeAddOptions::new();
            opts.reference(Some(&reference));
            repo.worktree(&wt_name, &wt_dir, Some(&opts))
                .map_err(|e| format!("the worktree of the run: {}", e.message()))?;
            let wt = Repository::open(&wt_dir).map_err(|e| e.message().to_owned())?;
            let target = wt_dir.join(file);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("{file}: {e}"))?;
            }
            fs::write(&target, &input).map_err(|e| format!("{file}: {e}"))?;
            let message = format!(
                "script input: {file}\n\n{}: {file}\n",
                crate::git::SCRIPT_INPUT_TRAILER
            );
            commit_paths(&wt, &[file.to_owned()], &message)
                .map_err(|e| format!("the input commit: {}", e.message()))?;
            Ok(wt)
        })?;
        let request = Request {
            script: script_file.to_string_lossy().into_owned(),
            dir: wt_dir.clone(),
            file: Some(file.to_owned()),
            selection: None,
            inputs: BTreeMap::new(),
            expect_sha256: Some(sha256.to_owned()),
            // nobody started or watches it: the runner limits it or refuses it
            triggered: true,
        };
        let outcome = runner::run(&request, &ctx.host, cancel);
        let mut ended = Ended {
            status: outcome.record.status.as_str(),
            busy: outcome.record.status == Status::Refused
                && outcome.reason.as_deref() == Some(BUSY),
            reason: outcome.reason,
            branch: None,
            dropped_files: Vec::new(),
            input_sha256: Some(input_sha.clone()),
        };
        if outcome.record.status != Status::Ok {
            return Ok(ended);
        }
        crate::git::lock::locked(&ctx.vault, || {
            let (notes, others) = changed(&wt).map_err(|e| e.message().to_owned())?;
            ended.dropped_files = others;
            if !notes.is_empty() {
                commit_paths(&wt, &notes, &format!("script {name}: {file}"))
                    .map_err(|e| format!("the commit of the run: {}", e.message()))?;
                ended.branch = Some(branch.clone());
            }
            Ok(())
        })?;
        Ok::<_, String>(ended)
    })()
    .unwrap_or_else(|e| Ended {
        status: Status::Failed.as_str(),
        reason: Some(e),
        branch: None,
        dropped_files: Vec::new(),
        input_sha256: None,
        busy: false,
    });
    // Without the lock: only the run's own worktree and branch, which no sync touches, so a busy
    // vault never leaves them behind.
    remove_worktree(&repo, &wt_name, &wt_dir);
    if ended.branch.is_none() {
        match repo.find_branch(&branch, BranchType::Local) {
            Ok(mut b) => {
                if let Err(e) = b.delete() {
                    log::warn!("folder triggers: {branch} stays: {e}");
                }
            }
            Err(e) => log::warn!("folder triggers: {branch}: {e}"),
        }
    }
    if ended.status != Status::Ok.as_str() {
        ended.input_sha256 = None;
    }
    ended
}
