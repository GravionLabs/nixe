//! The token store of iOS (#1457): a generic password in the access group of the app group
//! (`group.dev.nixe.app`), readable after the first unlock. An item of an earlier build (same
//! service, the default access group of the app, readable only while unlocked) is moved there on
//! its first read, so an update of the app keeps the sign-in.
//!
//! The logic is generic over [`Keychain`], so its move is tested with a fake on every platform.

use super::TokenStore;

/// The access group of the token: the app group of the app and its share extension. An app group
/// is a valid Keychain access group on iOS without a `keychain-access-groups` entitlement.
pub const ACCESS_GROUP: &str = "group.dev.nixe.app";

/// The generic passwords of the service [`super::KEYCHAIN_SERVICE`], one per host, as the iOS
/// Keychain matches them: a query without an access group matches the item of every group of the
/// app.
/// Error texts never contain the token.
pub trait Keychain {
    fn find(&self, host: &str, group: Option<&str>) -> Result<Option<String>, String>;
    /// Adds the item: with `Some(group)` in that group and readable after the first unlock, with
    /// `None` under the defaults (the attributes of an earlier build).
    fn add(&self, host: &str, token: &str, group: Option<&str>) -> Result<(), String>;
    /// Deleting an item that is not stored succeeds.
    fn delete(&self, host: &str, group: Option<&str>) -> Result<(), String>;
}

pub struct AppGroupStore<K>(pub K);

impl<K: Keychain> AppGroupStore<K> {
    /// Moves the token of an earlier build into the app group. The old item is deleted first, as
    /// any delete without a group would take the new one with it; it is restored when the add
    /// fails, so a failed move keeps the token where it was.
    fn move_old(&self, host: &str, token: &str) -> Result<(), String> {
        self.0.delete(host, None)?;
        if let Err(e) = self.0.add(host, token, Some(ACCESS_GROUP)) {
            if let Err(back) = self.0.add(host, token, None) {
                log::error!("token of {host} lost in the move: {e}; not restored: {back}");
            }
            return Err(e);
        }
        Ok(())
    }
}

impl<K: Keychain> TokenStore for AppGroupStore<K> {
    fn get(&self, host: &str) -> Result<Option<String>, String> {
        // Each read says where the token came from (#1492); the token itself never goes to the log.
        if let Some(token) = self.0.find(host, Some(ACCESS_GROUP))? {
            log::info!("token of {host} read from the app group");
            return Ok(Some(token));
        }
        // Not in the app group, so a query without a group finds only an item of an earlier build.
        let Some(token) = self.0.find(host, None)? else {
            log::info!("no token of {host} in the app group or of an earlier build");
            return Ok(None);
        };
        match self.move_old(host, &token) {
            Ok(()) => {
                log::info!("token of {host} read from an earlier build, moved to the app group")
            }
            Err(e) => log::warn!(
                "token of {host} read from an earlier build, not moved to the app group: {e}"
            ),
        }
        Ok(Some(token))
    }

    fn set(&self, host: &str, token: &str) -> Result<(), String> {
        // Replaces the item of the app group and one left by an earlier build.
        self.0.delete(host, None)?;
        self.0.add(host, token, Some(ACCESS_GROUP))
    }

    fn delete(&self, host: &str) -> Result<(), String> {
        self.0.delete(host, None)
    }
}

/// The iOS Keychain through `security-framework`.
#[cfg(target_os = "ios")]
pub struct IosKeychain;

#[cfg(target_os = "ios")]
mod ios {
    use super::Keychain;
    use crate::credentials::KEYCHAIN_SERVICE;
    use security_framework::access_control::{ProtectionMode, SecAccessControl};
    use security_framework::passwords::{
        delete_generic_password_options, generic_password, set_generic_password_options,
        PasswordOptions,
    };

    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;

    fn options(host: &str, group: Option<&str>) -> PasswordOptions {
        let mut options = PasswordOptions::new_generic_password(KEYCHAIN_SERVICE, host);
        if let Some(group) = group {
            options.set_access_group(group);
        }
        options
    }

    impl Keychain for super::IosKeychain {
        fn find(&self, host: &str, group: Option<&str>) -> Result<Option<String>, String> {
            match generic_password(options(host, group)) {
                Ok(bytes) => String::from_utf8(bytes)
                    .map(Some)
                    .map_err(|_| "the stored token is not UTF-8".to_owned()),
                Err(e) if e.code() == NOT_FOUND => Ok(None),
                Err(e) => Err(e.to_string()),
            }
        }

        fn add(&self, host: &str, token: &str, group: Option<&str>) -> Result<(), String> {
            let mut options = options(host, group);
            if group.is_some() {
                // `kSecAttrAccessibleAfterFirstUnlock`, without a further constraint.
                let access = SecAccessControl::create_with_protection(
                    Some(ProtectionMode::AccessibleAfterFirstUnlock),
                    0,
                )
                .map_err(|e| e.to_string())?;
                options.set_access_control(access);
            }
            set_generic_password_options(token.as_bytes(), options).map_err(|e| e.to_string())
        }

        fn delete(&self, host: &str, group: Option<&str>) -> Result<(), String> {
            match delete_generic_password_options(options(host, group)) {
                Err(e) if e.code() != NOT_FOUND => Err(e.to_string()),
                _ => Ok(()),
            }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    /// A Keychain in memory with the matching of iOS: no group matches every group.
    #[derive(Default)]
    pub(crate) struct FakeKeychain {
        /// `(group, host, token)`; the group `None` stands for the default group of the app.
        pub items: RefCell<Vec<(Option<String>, String, String)>>,
        /// Adds into the app group fail with this text.
        pub fail_add: Cell<Option<&'static str>>,
    }

    impl FakeKeychain {
        pub fn old(host: &str, token: &str) -> Self {
            let keychain = Self::default();
            keychain.add(host, token, None).unwrap();
            keychain
        }

        fn matches(
            item: &(Option<String>, String, String),
            host: &str,
            group: Option<&str>,
        ) -> bool {
            item.1 == host && group.is_none_or(|g| item.0.as_deref() == Some(g))
        }

        pub fn groups(&self, host: &str) -> Vec<Option<String>> {
            let items = self.items.borrow();
            items
                .iter()
                .filter(|i| i.1 == host)
                .map(|i| i.0.clone())
                .collect()
        }
    }

    impl Keychain for FakeKeychain {
        fn find(&self, host: &str, group: Option<&str>) -> Result<Option<String>, String> {
            let items = self.items.borrow();
            Ok(items
                .iter()
                .find(|i| Self::matches(i, host, group))
                .map(|i| i.2.clone()))
        }

        fn add(&self, host: &str, token: &str, group: Option<&str>) -> Result<(), String> {
            if let (Some(_), Some(e)) = (group, self.fail_add.get()) {
                return Err(e.to_owned());
            }
            if self.find(host, group)?.is_some() && group.is_some() {
                return Err("duplicate item".into());
            }
            let group = group.map(str::to_owned);
            self.items
                .borrow_mut()
                .push((group, host.to_owned(), token.to_owned()));
            Ok(())
        }

        fn delete(&self, host: &str, group: Option<&str>) -> Result<(), String> {
            self.items
                .borrow_mut()
                .retain(|i| !Self::matches(i, host, group));
            Ok(())
        }
    }

    const OLD_GROUP: Option<String> = None;

    fn app_group() -> Option<String> {
        Some(ACCESS_GROUP.to_owned())
    }

    #[test]
    fn a_token_of_an_earlier_build_is_found_and_moved() {
        let store = AppGroupStore(FakeKeychain::old("github.com", "ghp_old"));
        assert_eq!(store.get("github.com").unwrap().as_deref(), Some("ghp_old"));
        assert_eq!(store.0.groups("github.com"), vec![app_group()]);
        // The second read finds it in the app group.
        assert_eq!(store.get("github.com").unwrap().as_deref(), Some("ghp_old"));
        assert_eq!(store.0.groups("github.com"), vec![app_group()]);
    }

    #[test]
    fn a_failed_move_keeps_the_old_token() {
        let store = AppGroupStore(FakeKeychain::old("github.com", "ghp_old"));
        store.0.fail_add.set(Some("errSecMissingEntitlement"));
        assert_eq!(store.get("github.com").unwrap().as_deref(), Some("ghp_old"));
        assert_eq!(store.0.groups("github.com"), vec![OLD_GROUP]);
        store.0.fail_add.set(None);
        assert_eq!(store.get("github.com").unwrap().as_deref(), Some("ghp_old"));
        assert_eq!(store.0.groups("github.com"), vec![app_group()]);
    }

    /// #1492: an item of an earlier build with a revoked token and a newer one in the app group.
    /// The app-group token is read; after a rejection nothing is left in any group.
    #[test]
    fn the_app_group_token_wins_and_a_delete_clears_every_group() {
        let store = AppGroupStore(FakeKeychain::old("github.com", "ghp_revoked"));
        store
            .0
            .add("github.com", "ghp_current", Some(ACCESS_GROUP))
            .unwrap();
        assert_eq!(
            store.get("github.com").unwrap().as_deref(),
            Some("ghp_current")
        );
        store.delete("github.com").unwrap();
        assert!(store.0.groups("github.com").is_empty());
        assert_eq!(store.get("github.com").unwrap(), None);
    }

    #[test]
    fn set_and_delete_replace_old_and_new_items() {
        let store = AppGroupStore(FakeKeychain::old("github.com", "ghp_old"));
        assert_eq!(store.get("gitlab.com").unwrap(), None);
        store.set("github.com", "ghp_new").unwrap();
        assert_eq!(store.0.groups("github.com"), vec![app_group()]);
        assert_eq!(store.get("github.com").unwrap().as_deref(), Some("ghp_new"));
        store.set("github.com", "ghp_newer").unwrap();
        assert_eq!(
            store.get("github.com").unwrap().as_deref(),
            Some("ghp_newer")
        );
        store.delete("github.com").unwrap();
        assert_eq!(store.get("github.com").unwrap(), None);
        assert!(store.0.groups("github.com").is_empty());
        store.delete("github.com").unwrap();
    }
}
