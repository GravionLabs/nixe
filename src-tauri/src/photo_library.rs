//! The original of a camera photo in the photo library (#1397). *Take photo* of *Photo to inbox*
//! keeps the full-size photo there before the inbox gets the shrunk copy (decision of #591). iOS
//! asks for the add-only access of PhotoKit; a refusal keeps the copy in the inbox.
//!
//! The order lives in [`keep_then_save`], generic over [`PhotoLibrary`], so its test runs with a
//! fake on every platform. Only iOS has a real library ([`PhotoKit`]).

use std::path::Path;

use crate::attachments::{self, Attached};
use crate::command_error::{blocking, CommandError};
use crate::commands::files::vault_root_of;
use crate::AppState;
use tauri::State;

/// Why the original was not kept.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    all(not(target_os = "ios"), not(test)),
    expect(dead_code, reason = "only PhotoKit refuses or fails")
)]
pub enum NotKept {
    /// The user refused the access, or it is restricted.
    Refused,
    /// The library failed; the text comes from the system and holds no photo data.
    Failed(String),
    /// This platform has no photo library to write to.
    #[cfg_attr(
        all(target_os = "ios", not(test)),
        expect(dead_code, reason = "iOS has PhotoKit")
    )]
    Unavailable,
}

/// A photo library that new photos can be added to.
pub trait PhotoLibrary {
    /// Adds `bytes` (a JPEG or HEIC) as a new photo.
    fn add_photo(&self, bytes: &[u8]) -> Result<(), NotKept>;
}

/// What a camera photo became: the copy in the inbox and whether the original was kept.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraPhoto {
    #[serde(flatten)]
    pub attached: Attached,
    pub original_kept: bool,
}

/// Adds the original to `library`, then writes `bytes` as `name` into the inbox. A library that
/// refuses or fails is logged and the inbox still gets the copy.
pub fn keep_then_save(
    root: &Path,
    name: &str,
    bytes: &[u8],
    library: &dyn PhotoLibrary,
) -> Result<CameraPhoto, String> {
    let original_kept = match library.add_photo(bytes) {
        Ok(()) => {
            log::info!("photo: original kept in the photo library");
            true
        }
        Err(NotKept::Refused) => {
            log::info!("photo: no access to the photo library, original not kept");
            false
        }
        Err(NotKept::Failed(e)) => {
            log::warn!("photo: the photo library failed, original not kept: {e}");
            false
        }
        Err(NotKept::Unavailable) => false,
    };
    let attached = attachments::save_to_inbox(root, name, bytes)?;
    Ok(CameraPhoto {
        attached,
        original_kept,
    })
}

/// Saves a photo taken with *Take photo*: the original goes to the photo library of the device
/// first (iOS, add-only access), then the inbox gets it as `save_to_inbox` does. Without the
/// access, or on another platform, only the inbox gets it; `originalKept` says which.
#[tauri::command]
pub async fn save_camera_photo(
    state: State<'_, AppState>,
    name: String,
    bytes: Vec<u8>,
) -> Result<CameraPhoto, CommandError> {
    let root = vault_root_of(&state)?;
    // PhotoKit waits for the permission dialog and the write: off the main thread.
    blocking(move || keep_then_save(&root, &name, &bytes, &PLATFORM_LIBRARY)).await
}

/// The library of the platform: PhotoKit on iOS, none elsewhere.
#[cfg(target_os = "ios")]
pub const PLATFORM_LIBRARY: PhotoKit = PhotoKit;
#[cfg(not(target_os = "ios"))]
pub const PLATFORM_LIBRARY: NoLibrary = NoLibrary;

/// A platform without a photo library to add to.
#[cfg(not(target_os = "ios"))]
pub struct NoLibrary;

#[cfg(not(target_os = "ios"))]
impl PhotoLibrary for NoLibrary {
    fn add_photo(&self, _bytes: &[u8]) -> Result<(), NotKept> {
        Err(NotKept::Unavailable)
    }
}

/// The photo library of iOS through PhotoKit, with the add-only access
/// (`NSPhotoLibraryAddUsageDescription`). Blocks: call it off the main thread.
#[cfg(target_os = "ios")]
pub struct PhotoKit;

#[cfg(target_os = "ios")]
#[expect(unsafe_code, reason = "PhotoKit is Objective-C")]
mod ios {
    use super::{NotKept, PhotoKit, PhotoLibrary};
    use block2::RcBlock;
    use objc2_foundation::NSData;
    use objc2_photos::{
        PHAccessLevel, PHAssetCreationRequest, PHAssetResourceType, PHAuthorizationStatus,
        PHPhotoLibrary,
    };
    use std::sync::mpsc;

    /// The add-only status, asking the user when it is not decided yet.
    fn add_only_status() -> PHAuthorizationStatus {
        // SAFETY: a class method without arguments that need care.
        let status =
            unsafe { PHPhotoLibrary::authorizationStatusForAccessLevel(PHAccessLevel::AddOnly) };
        if status != PHAuthorizationStatus::NotDetermined {
            return status;
        }
        let (tx, rx) = mpsc::channel();
        let handler = RcBlock::new(move |status: PHAuthorizationStatus| {
            let _ = tx.send(status);
        });
        // SAFETY: the handler is a valid block; iOS calls it once, on a queue of its own.
        unsafe {
            PHPhotoLibrary::requestAuthorizationForAccessLevel_handler(
                PHAccessLevel::AddOnly,
                &handler,
            )
        };
        rx.recv().unwrap_or(PHAuthorizationStatus::Denied)
    }

    impl PhotoLibrary for PhotoKit {
        fn add_photo(&self, bytes: &[u8]) -> Result<(), NotKept> {
            let status = add_only_status();
            if status != PHAuthorizationStatus::Authorized
                && status != PHAuthorizationStatus::Limited
            {
                return Err(NotKept::Refused);
            }
            let data = NSData::with_bytes(bytes);
            let change = RcBlock::new(move || {
                // SAFETY: called by PhotoKit inside its change block, where requests may be made.
                unsafe {
                    let request = PHAssetCreationRequest::creationRequestForAsset();
                    request.addResourceWithType_data_options(
                        PHAssetResourceType::Photo,
                        &data,
                        None,
                    );
                }
            });
            // SAFETY: the block outlives the call, which waits for it; not on the main thread.
            unsafe {
                PHPhotoLibrary::sharedPhotoLibrary()
                    .performChangesAndWait_error(RcBlock::as_ptr(&change))
            }
            .map_err(|e| NotKept::Failed(e.localizedDescription().to_string()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::cell::RefCell;
    use std::path::PathBuf;

    /// Records each call and whether the inbox already had a file then.
    struct FakeLibrary {
        inbox: PathBuf,
        answer: Result<(), NotKept>,
        calls: RefCell<Vec<(Vec<u8>, bool)>>,
    }

    impl PhotoLibrary for FakeLibrary {
        fn add_photo(&self, bytes: &[u8]) -> Result<(), NotKept> {
            let inbox_written = self.inbox.exists();
            self.calls
                .borrow_mut()
                .push((bytes.to_vec(), inbox_written));
            self.answer.clone()
        }
    }

    fn library(root: &Path, answer: Result<(), NotKept>) -> FakeLibrary {
        FakeLibrary {
            inbox: root.join("Inbox"),
            answer,
            calls: RefCell::default(),
        }
    }

    #[test]
    fn the_original_goes_to_the_library_before_the_inbox_gets_the_copy() {
        let dir = TestDir::new("camera-photo-order");
        let lib = library(&dir, Ok(()));
        let photo = keep_then_save(&dir, "Photo.jpg", b"original", &lib).unwrap();
        assert!(photo.original_kept);
        assert_eq!(*lib.calls.borrow(), vec![(b"original".to_vec(), false)]);
        assert_eq!(photo.attached.paths, ["Inbox/Photo.jpg"]);
        assert!(dir.join("Inbox/Photo.jpg").exists());
    }

    #[test]
    fn a_refused_or_failed_library_still_fills_the_inbox() {
        for answer in [
            Err(NotKept::Refused),
            Err(NotKept::Failed("disk full".into())),
            Err(NotKept::Unavailable),
        ] {
            let dir = TestDir::new("camera-photo-refused");
            let lib = library(&dir, answer);
            let photo = keep_then_save(&dir, "Photo.jpg", b"original", &lib).unwrap();
            assert!(!photo.original_kept);
            assert!(dir.join("Inbox/Photo.jpg").exists());
        }
    }

    #[test]
    fn the_answer_names_the_paths_and_the_kept_original() {
        let dir = TestDir::new("camera-photo-json");
        let lib = library(&dir, Ok(()));
        let photo = keep_then_save(&dir, "Photo.jpg", b"original", &lib).unwrap();
        let json = serde_json::to_value(&photo).unwrap();
        assert_eq!(json["paths"], serde_json::json!(["Inbox/Photo.jpg"]));
        assert_eq!(json["originalKept"], true);
        assert!(json.get("warning").is_some());
    }
}
