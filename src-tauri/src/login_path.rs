//! The `PATH` of the user's login shell (#970). An app started from the desktop launcher does not
//! get the `PATH` that `.zshrc` or `.profile` build, so `claude` in `~/.local/bin` is not found.
//! On macOS and Linux the shell prints its `PATH` once (`$SHELL -lic`), cached; when that fails or
//! times out, the `PATH` of the process is used. Windows always uses the process `PATH`.

use std::ffi::OsString;
use std::process::Command;
#[cfg(unix)]
use std::process::Stdio;
use std::sync::OnceLock;
#[cfg(unix)]
use std::time::Duration;

#[cfg(unix)]
const START: &str = "__NIXE_PATH_START__";
#[cfg(unix)]
const END: &str = "__NIXE_PATH_END__";
/// How long the login shell may take to print its `PATH`.
#[cfg(unix)]
const TIMEOUT: Duration = Duration::from_secs(5);

/// The text between the last start marker and the next end marker; none when it is missing or
/// empty. A motd or a prompt before or after the markers does not matter.
#[cfg(any(unix, test))]
fn parse_marked(output: &str, start: &str, end: &str) -> Option<String> {
    let from = output.rfind(start)? + start.len();
    let len = output[from..].find(end)?;
    let value = output[from..from + len].trim();
    (!value.is_empty()).then(|| value.to_owned())
}

/// Runs `shell -lic` to print its `PATH`; none on a failure or after `timeout`.
#[cfg(unix)]
fn read_from_shell(shell: &str, timeout: Duration) -> Option<OsString> {
    use std::io::Read;
    // `"$PATH"` as its own word, no braces: valid in POSIX shells and in fish.
    let script = format!("printf '%s%s%s' {START} \"$PATH\" {END}");
    let mut child = Command::new(shell)
        .args(["-lic", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    // The reader sends what it has read once the end marker is there or the pipe closes. A
    // background process of an rc file may keep the pipe open, so the wait below never joins it.
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            match out.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    bytes.extend_from_slice(&chunk[..n]);
                    if bytes.windows(END.len()).any(|w| w == END.as_bytes()) {
                        break;
                    }
                }
            }
        }
        let _ = tx.send(bytes);
    });
    let received = rx.recv_timeout(timeout);
    let _ = child.kill();
    let _ = child.wait();
    let bytes = received.ok()?;
    parse_marked(&String::from_utf8_lossy(&bytes), START, END).map(OsString::from)
}

/// The `PATH` to look programs up in and to start them with.
pub fn login_path() -> Option<OsString> {
    static CACHE: OnceLock<Option<OsString>> = OnceLock::new();
    CACHE
        .get_or_init(|| {
            #[cfg(unix)]
            {
                let shell = std::env::var("SHELL").unwrap_or_default();
                if !shell.trim().is_empty() {
                    if let Some(path) = read_from_shell(shell.trim(), TIMEOUT) {
                        return Some(path);
                    }
                }
            }
            // none rather than empty: an empty search path finds nothing
            std::env::var_os("PATH").filter(|path| !path.is_empty())
        })
        .clone()
}

/// A command for `program` that runs with the login `PATH` (unix); Windows is left as it is.
pub fn command(program: &str) -> Command {
    let cmd = Command::new(program);
    #[cfg(unix)]
    let cmd = {
        let mut cmd = cmd;
        if let Some(path) = login_path() {
            cmd.env("PATH", path);
        }
        cmd
    };
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_marked_value() {
        let out = "motd\nwelcome\n__S__/a:/b__E__\nbye";
        assert_eq!(
            parse_marked(out, "__S__", "__E__").as_deref(),
            Some("/a:/b")
        );
    }

    #[test]
    fn marker_inside_noise_uses_the_last_start() {
        let out = "echo __S__ junk __S__/x:/y__E__";
        assert_eq!(
            parse_marked(out, "__S__", "__E__").as_deref(),
            Some("/x:/y")
        );
    }

    #[test]
    fn missing_marker_or_empty_value_is_none() {
        assert_eq!(parse_marked("only motd", "__S__", "__E__"), None);
        assert_eq!(parse_marked("__S____E__", "__S__", "__E__"), None);
        assert_eq!(parse_marked("__S__/a", "__S__", "__E__"), None);
    }

    #[cfg(unix)]
    #[test]
    fn reads_the_path_of_a_shell_that_prints_noise() {
        let dir = crate::test_dir::TestDir::new("login-path");
        let sh = dir.join("fakeshell");
        std::fs::write(
            &sh,
            "#!/bin/sh\necho motd\nPATH=/from/login:/bin\nshift\neval \"$1\"\necho trailing\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&sh, std::fs::Permissions::from_mode(0o755)).unwrap();
        let got = read_from_shell(sh.to_str().unwrap(), Duration::from_secs(5));
        assert_eq!(got, Some(OsString::from("/from/login:/bin")));
    }

    #[cfg(unix)]
    #[test]
    fn a_failing_or_missing_shell_is_none() {
        assert_eq!(
            read_from_shell("/nonexistent/shell", Duration::from_secs(1)),
            None
        );
        assert_eq!(read_from_shell("/bin/false", Duration::from_secs(1)), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_slow_shell_times_out() {
        let dir = crate::test_dir::TestDir::new("login-path");
        let sh = dir.join("slowshell");
        std::fs::write(&sh, "#!/bin/sh\nexec sleep 30\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&sh, std::fs::Permissions::from_mode(0o755)).unwrap();
        let start = std::time::Instant::now();
        assert_eq!(
            read_from_shell(sh.to_str().unwrap(), Duration::from_millis(300)),
            None
        );
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[cfg(unix)]
    #[test]
    fn a_background_process_holding_stdout_does_not_block() {
        let dir = crate::test_dir::TestDir::new("login-path");
        let sh = dir.join("bgshell");
        std::fs::write(&sh, "#!/bin/sh\nsleep 3 &\nexit 0\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&sh, std::fs::Permissions::from_mode(0o755)).unwrap();
        let start = std::time::Instant::now();
        assert_eq!(
            read_from_shell(sh.to_str().unwrap(), Duration::from_millis(300)),
            None
        );
        assert!(start.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn a_background_process_after_the_path_is_printed_still_returns_it() {
        let dir = crate::test_dir::TestDir::new("login-path");
        let sh = dir.join("bgshell2");
        std::fs::write(
            &sh,
            "#!/bin/sh\nPATH=/from/login\nsleep 3 &\nshift\neval \"$1\"\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&sh, std::fs::Permissions::from_mode(0o755)).unwrap();
        let start = std::time::Instant::now();
        let got = read_from_shell(sh.to_str().unwrap(), Duration::from_secs(10));
        assert_eq!(got, Some(OsString::from("/from/login")));
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
