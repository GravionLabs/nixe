# Log file

The Rust core writes `nixe.log` in the log directory of the platform (`log_directory` in `logging.rs`). The
start logs the version, the OS and the config, data and log directories.

| System | Log directory |
|---|---|
| Linux | `~/.local/share/dev.nixe.app/logs` (`app_log_dir`) |
| macOS | `~/Library/Logs/dev.nixe.app` (`app_log_dir`) |
| Windows | `%LOCALAPPDATA%\dev.nixe.app\logs` (`app_log_dir`) |
| Android | `logs` in the data directory of the app (`app_log_dir`) |
| iPhone, iPad | `Library/Caches/dev.nixe.app/logs` in the app container (`logs` in `app_cache_dir`) |

On a phone the directory is in the storage of the app and outside every vault, so uninstalling removes it, and
it is in no backup ([android.md](../android.md#log-file), [ios.md](../ios.md#log-file)).

- **Facade:** `log` with `tauri-plugin-log` (`logging.rs`, `lib.rs`). A debug build also writes to stderr
  (logcat on Android, the system log on iOS).
- **Lines:** `[date][time][target][LEVEL] message`, in UTC.
- **Start:** the desktop adds the plugin to the builder. A phone registers it in `setup` (`log_start`),
  because the directory needs the app: when the directory or the file cannot be created or opened, the app
  starts without a log, and `log_read` answers an empty text.
- **Rotation:** by size, at 2 MB, and the last 3 files are kept (`nixe_<timestamp>.log`): at most 8 MB in total.
- **Levels:** `error`, `warn`, `info`, `debug`; the default is `info`. `NIXE_LOG=debug` raises it, or the
  `logLevel` key of `settings.json` in the app config directory. `NIXE_LOG` wins.
- **In the app (#412):** the commands *Show log* (the log as a read-only text in a tab, newest lines at the end),
  *Copy log* (the last 500 lines on the clipboard, for a bug report) and *Reveal log folder* are in the command
  palette and the Help menu. Settings → General → About names the log folder and has *Log level* (the four levels);
  a change applies at once through `log_set_level`, without a restart. `NIXE_LOG` still wins. The Rust side
  is `log_path`, `log_read { lines }` and `log_set_level { level }` in `logging.rs`; the frontend side is
  `LogActionsService` (`core/log/`) and the log tab (`features/log/`).
- **On the phone (#2013):** there is no Help menu. In the phone layout Settings → General → About has the
  actions *Show log* and *Copy log* and no row *Log folder*; *Reveal log folder* is not offered, also not as
  a button of the log, because no file manager shows the storage of the app. The log takes the whole screen; the
  back button, a swipe from the left edge and the system back of Android leave it.
- **Sharing (#2014):** on the iPhone and the iPad (`detectAppOs()` answers `ios`, in either layout) the same page
  also has *Share log*, where the web view has `navigator.share`; Android and the desktop have none. It opens the
  share sheet of the system with the text of *Copy log* (the last 500 lines); the app sends nothing itself.
  Closing the sheet shows no message, any other failure shows its reason, and an empty log opens no sheet.
- **Failed commands (#522):** the modules that call the commands (`core/file/backend.ts`,
  `core/terminal/terminal-backend.ts`) import `loggedInvoke` (`core/log/logged-invoke.ts`) instead of `invoke` of
  `@tauri-apps/api/core`. It has the same signature; when a command rejects it sends the name and the error text
  to `log_command_error` and rethrows the original error. The arguments are not sent. Tauri's own `invoke` is
  not replaced (`__TAURI_INTERNALS__.invoke` is read-only in Tauri 2, #520; a spec fails when a module assigns to
  it). `log_command_error` itself is never reported, and `LogService` keeps the plain `invoke`, so a failing log
  does not log again.
- **Frontend lines:** `LogService` (`core/log/log.service.ts`) forwards `console.error`, `console.warn` (and so
  the uncaught errors that `provideBrowserGlobalErrorListeners` hands to Angular) and the toast of an error
  (`showError`) to `log_write { level, message }`; they appear as `frontend: …`. Without Tauri nothing is
  written; the demo build prints the line with `console.info`.
- **Sign-in (`gh` or device flow):** each step is logged (the strategy used, token taken over, web login started,
  cancelled, stored) and the failure reason.
- **Never in the log:** a token, a password, the one-time code, the device code or OAuth client id of a sign-in, the text of a note. Tests in `credentials.rs`,
  `gitprovider.rs` and `logging.rs` capture the log and check this. As a second guard, every line is redacted
  before it is written (`redact`): the login in a URL (`https://***@host/…`, as of a remote that a vault brings
  along), the value of an `Authorization` header and a GitHub token (`ghp_…`, `github_pat_…`) become `***`.
- **Not changed:** the CLI (`nixe search`, …), the MCP server and the headless `nixe export` write to
  stdout and stderr as before; they start no logger.
