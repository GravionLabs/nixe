//! The style of the system bars of Android (#1533): the Kotlin class `SystemBarsPlugin` in
//! `gen/android`. It has no Rust command: Tauri forwards `plugin:system-bars|setStyle` of the
//! webview to it, and `capabilities/android-system-bars.json` allows that command alone.

use tauri::plugin::{Builder, TauriPlugin};

pub fn plugin() -> TauriPlugin<tauri::Wry> {
    Builder::new("system-bars")
        .setup(|_app, api| {
            // Without it the app still runs; the icons then follow the system.
            if api
                .register_android_plugin("dev.nixe.app", "SystemBarsPlugin")
                .is_err()
            {
                log::warn!("system bars plugin not registered");
            }
            Ok(())
        })
        .build()
}
