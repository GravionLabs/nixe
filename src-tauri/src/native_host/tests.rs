use super::*;
use crate::test_dir::TestDir;
use std::fs;

fn temp_dir(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-nh-{name}-"))
}

fn frame(value: &Value) -> Vec<u8> {
    let mut out = Vec::new();
    write_frame(&mut out, value).unwrap();
    out
}

/// Hands out at most `step` bytes per read.
struct Trickle<'a>(&'a [u8], usize);
impl Read for Trickle<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.1.min(buf.len()).min(self.0.len());
        buf[..n].copy_from_slice(&self.0[..n]);
        self.0 = &self.0[n..];
        Ok(n)
    }
}

fn answers(bytes: &[u8]) -> Vec<Value> {
    let mut input = bytes;
    let mut out = Vec::new();
    while let Some(body) = read_frame(&mut input).unwrap() {
        out.push(serde_json::from_slice(&body).unwrap());
    }
    out
}

#[test]
fn frame_has_a_native_length_prefix() {
    let bytes = frame(&json!({"a": 1}));
    assert_eq!(&bytes[..4], &7u32.to_ne_bytes());
    assert_eq!(&bytes[4..], br#"{"a":1}"#);
}

#[test]
fn reads_a_frame_from_split_reads() {
    let bytes = frame(&json!({"type": "vaults"}));
    let body = read_frame(&mut Trickle(&bytes, 1)).unwrap().unwrap();
    assert_eq!(body, br#"{"type":"vaults"}"#);
    let two = [bytes.clone(), bytes].concat();
    let mut input = Trickle(&two, 3);
    assert!(read_frame(&mut input).unwrap().is_some());
    assert!(read_frame(&mut input).unwrap().is_some());
    assert!(read_frame(&mut input).unwrap().is_none());
}

#[test]
fn a_cut_off_frame_is_an_error() {
    let mut bytes = frame(&json!({"type": "vaults"}));
    bytes.truncate(bytes.len() - 2);
    assert!(matches!(
        read_frame(&mut bytes.as_slice()),
        Err(FrameError::Truncated)
    ));
    assert!(matches!(
        read_frame(&mut [1u8, 0].as_slice()),
        Err(FrameError::Truncated)
    ));
}

#[test]
fn a_message_over_the_limit_is_refused_without_reading_it() {
    let len = (MAX_MESSAGE_BYTES as u32 + 1).to_ne_bytes();
    assert!(matches!(
        read_frame(&mut len.as_slice()),
        Err(FrameError::TooLarge(n)) if n == MAX_MESSAGE_BYTES + 1
    ));
    let mut out = Vec::new();
    serve(&mut len.as_slice(), &mut out, &[], Path::new("")).unwrap();
    let a = answers(&out);
    assert_eq!(a[0]["ok"], false);
    assert!(a[0]["error"].as_str().unwrap().contains("limit"));
    // A message at the limit is read.
    let mut at = (MAX_MESSAGE_BYTES as u32).to_ne_bytes().to_vec();
    at.extend(vec![b' '; MAX_MESSAGE_BYTES]);
    assert_eq!(
        read_frame(&mut at.as_slice()).unwrap().unwrap().len(),
        MAX_MESSAGE_BYTES
    );
}

#[test]
fn unknown_and_malformed_messages_answer_an_error() {
    let none: &[KnownVault] = &[];
    let d = Path::new("");
    let r = handle(br#"{"type":"explode"}"#, none, d);
    assert_eq!(r["ok"], false);
    assert!(r["error"].as_str().unwrap().contains("explode"));
    assert_eq!(handle(b"{}", none, d)["ok"], false);
    assert_eq!(handle(b"nope", none, d)["ok"], false);
    assert_eq!(handle(br#"{"type":"clip"}"#, none, d)["ok"], false);
}

fn vault_with_links(name: &str) -> (TestDir, KnownVault) {
    let root = temp_dir(name);
    fs::create_dir_all(root.join("Links/Reading")).unwrap();
    fs::create_dir_all(root.join("Links/.archive")).unwrap();
    let vault = KnownVault {
        name: "main".into(),
        path: root.to_path_buf(),
    };
    (root, vault)
}

#[test]
fn vaults_lists_the_links_folder_and_its_sub_folders() {
    let (_root, vault) = vault_with_links("vaults");
    let r = handle(br#"{"type":"vaults"}"#, &[vault], Path::new(""));
    assert_eq!(r["ok"], true);
    assert_eq!(r["vaults"][0]["name"], "main");
    assert_eq!(r["vaults"][0]["folder"], "Links");
    assert_eq!(r["vaults"][0]["folders"], json!(["Links/Reading"]));
}

#[test]
fn clip_saves_the_note_and_repeats_safely() {
    let (root, vault) = vault_with_links("clip");
    let data = temp_dir("clip-data");
    let msg = json!({
        "type": "clip",
        "url": "https://example.com/a",
        "title": "Example",
        "html": "<html><head><title>T</title></head><body><p>Hello world</p></body></html>",
        "tags": ["reading"],
        "folder": "Links/Reading",
    });
    let body = serde_json::to_vec(&msg).unwrap();
    let first = handle(&body, std::slice::from_ref(&vault), &data);
    assert_eq!(first["ok"], true, "{first}");
    assert_eq!(first["created"], true);
    let path = first["path"].as_str().unwrap();
    assert!(path.starts_with("Links/Reading/"), "{path}");
    let note = fs::read_to_string(root.join(path)).unwrap();
    assert!(note.contains("type: link") && note.contains("title: Example"));
    let again = handle(&body, &[vault], &data);
    assert_eq!(again["created"], false);
    assert_eq!(again["path"], first["path"]);
}

#[test]
fn clip_does_not_fetch_an_address_of_this_machine_or_network() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/secret", listener.local_addr().unwrap());
    listener.set_nonblocking(true).unwrap();
    let dir = crate::test_dir::TestDir::new("host-local");
    let vaults = vec![KnownVault {
        name: "v".into(),
        path: dir.to_path_buf(),
    }];
    let msg = serde_json::json!({"type": "clip", "url": url});
    let answer = handle(msg.to_string().as_bytes(), &vaults, &dir.join(".app"));
    assert_eq!(answer["ok"], false, "{answer}");
    assert!(listener.accept().is_err(), "the address was connected to");
}

#[test]
fn clip_refuses_a_folder_outside_the_links_folder_and_unknown_vaults() {
    let (_root, vault) = vault_with_links("refuse");
    let data = temp_dir("refuse-data");
    let clip = |extra: Value| {
        let mut m = json!({"type": "clip", "url": "https://example.com/b", "html": "<p>x</p>"});
        m.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        handle(
            &serde_json::to_vec(&m).unwrap(),
            std::slice::from_ref(&vault),
            &data,
        )
    };
    for folder in ["../x", "/etc", "Notes", "Links/../Notes"] {
        assert_eq!(clip(json!({"folder": folder}))["ok"], false, "{folder}");
    }
    assert_eq!(clip(json!({"vault": "/tmp"}))["ok"], false);
    assert_eq!(clip(json!({"tags": "a"}))["ok"], false);
    assert_eq!(clip(json!({"url": "file:///etc/passwd"}))["ok"], false);
    assert_eq!(clip(json!({"vault": "main"}))["ok"], true);
}

#[test]
fn pick_takes_the_path_and_refuses_an_ambiguous_name() {
    let vault = |name: &str, path: &str| KnownVault {
        name: name.into(),
        path: path.into(),
    };
    let vaults = [
        vault("notes", "/work/notes"),
        vault("notes", "/private/notes"),
        vault("other", "/other"),
    ];
    let path = |wanted| pick(&vaults, wanted).map(|v| v.path.clone());
    assert_eq!(path(Some("/private/notes")).unwrap(), vaults[1].path);
    assert_eq!(path(Some("other")).unwrap(), vaults[2].path);
    assert_eq!(path(None).unwrap(), vaults[0].path);
    let ambiguous = path(Some("notes")).unwrap_err();
    assert!(ambiguous.contains("several vaults"), "{ambiguous}");
    let unknown = path(Some("/tmp/notes")).unwrap_err();
    assert!(unknown.contains("not a vault of Nixe"), "{unknown}");
}

#[test]
fn clip_saves_into_the_chosen_one_of_two_vaults_of_the_same_name() {
    let (first_root, first) = vault_with_links("same-first");
    let (second_root, second) = vault_with_links("same-second");
    let data = temp_dir("same-data");
    let msg = json!({
        "type": "clip",
        "url": "https://example.com/c",
        "title": "Chosen",
        "html": "<p>x</p>",
        "vault": crate::path_to_string(&second.path),
    });
    let answer = handle(msg.to_string().as_bytes(), &[first, second], &data);
    assert_eq!(answer["ok"], true, "{answer}");
    let path = answer["path"].as_str().unwrap();
    assert!(second_root.join(path).is_file());
    assert!(!first_root.join(path).exists());
}

#[test]
fn serve_answers_each_frame_until_the_port_closes() {
    let (_root, vault) = vault_with_links("serve");
    let input = [
        frame(&json!({"type": "vaults"})),
        frame(&json!({"type": "nope"})),
    ]
    .concat();
    let mut out = Vec::new();
    serve(&mut Trickle(&input, 5), &mut out, &[vault], Path::new("")).unwrap();
    let a = answers(&out);
    assert_eq!(a.len(), 2);
    assert_eq!(a[0]["ok"], true);
    assert_eq!(a[1]["ok"], false);
}

#[test]
fn known_vaults_come_from_the_saved_workspaces() {
    let data = temp_dir("known");
    assert!(known_vaults(&data).is_empty());
    let vault = temp_dir("known-vault");
    let dir = data.join(workspace::DIR);
    fs::create_dir_all(&dir).unwrap();
    let ws = json!({"name": "one", "roots": [
        {"path": crate::path_to_string(&vault), "name": "v", "kind": "folder"},
        {"path": "/does/not/exist", "name": "gone", "kind": "folder"},
    ]});
    fs::write(dir.join("one.json"), ws.to_string()).unwrap();
    fs::write(dir.join("two.json"), ws.to_string()).unwrap();
    let known = known_vaults(&data);
    assert_eq!(known.len(), 1);
    assert_eq!(known[0].name, "v");
}

#[test]
fn chromium_extension_ids_have_the_chromium_format() {
    for id in ALLOWED_CHROMIUM_EXTENSIONS {
        assert_eq!(id.len(), 32, "{id}");
        assert!(id.bytes().all(|b| (b'a'..=b'p').contains(&b)), "{id}");
    }
}

#[test]
fn manifest_content_per_browser() {
    let host = Path::new("/data/nixe-native-host");
    for b in [Browser::Chrome, Browser::Edge, Browser::Brave] {
        let m = manifest(b, host);
        assert_eq!(m["name"], "app.gravionlabs.nixe");
        assert_eq!(m["type"], "stdio");
        assert_eq!(m["path"], "/data/nixe-native-host");
        assert_eq!(
            m["allowed_origins"][0],
            format!("chrome-extension://{}/", ALLOWED_CHROMIUM_EXTENSIONS[0])
        );
        assert!(m.get("allowed_extensions").is_none());
    }
    let f = manifest(Browser::Firefox, host);
    assert_eq!(f["allowed_extensions"][0], ALLOWED_FIREFOX_EXTENSIONS[0]);
    assert!(f.get("allowed_origins").is_none());
}

#[test]
fn manifest_locations_per_os() {
    let home = Path::new("/home/u");
    let data = Path::new("/data");
    let file = |os, b| {
        targets(os, home, data)
            .into_iter()
            .find(|t| t.browser == b)
            .unwrap()
    };
    assert_eq!(
        file(Os::Linux, Browser::Chrome).file,
        Path::new("/home/u/.config/google-chrome/NativeMessagingHosts/app.gravionlabs.nixe.json")
    );
    assert_eq!(
        file(Os::Linux, Browser::Firefox).file,
        Path::new("/home/u/.mozilla/native-messaging-hosts/app.gravionlabs.nixe.json")
    );
    assert_eq!(
        file(Os::Mac, Browser::Edge).file,
        Path::new("/home/u/Library/Application Support/Microsoft Edge/NativeMessagingHosts/app.gravionlabs.nixe.json")
    );
    assert_eq!(
        file(Os::Mac, Browser::Brave).file,
        Path::new("/home/u/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/app.gravionlabs.nixe.json")
    );
    let w = file(Os::Windows, Browser::Brave);
    assert_eq!(
        w.registry_key.as_deref(),
        Some("Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\app.gravionlabs.nixe")
    );
    assert_eq!(w.file, Path::new("/data/native-host-chromium.json"));
    assert_eq!(
        file(Os::Windows, Browser::Firefox).registry_key.as_deref(),
        Some("Software\\Mozilla\\NativeMessagingHosts\\app.gravionlabs.nixe")
    );
    assert_eq!(
        registry_args("Software\\X", Path::new("C:\\m.json")),
        [
            "add",
            "HKCU\\Software\\X",
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            "C:\\m.json",
            "/f"
        ]
    );
}

#[test]
fn launcher_passes_the_subcommand() {
    assert_eq!(
        launcher_script(Os::Linux, Path::new("/o/it's/nixe")),
        "#!/bin/sh\nexec '/o/it'\\''s/nixe' native-host \"$@\"\n"
    );
    assert_eq!(
        launcher_script(Os::Windows, Path::new("C:\\Nixe\\nixe.exe")),
        "@echo off\r\n\"C:\\Nixe\\nixe.exe\" native-host %*\r\n"
    );
}

#[test]
fn install_writes_for_installed_browsers_only_and_is_repeat_safe() {
    let home = temp_dir("inst-home");
    let data = temp_dir("inst-data");
    fs::create_dir_all(home.join(".config/google-chrome")).unwrap();
    fs::create_dir_all(home.join(".mozilla")).unwrap();
    let exe = Path::new("/opt/nixe/nixe");
    let run = || install_with(Os::Linux, exe, &home, &data, &mut |_, _| Ok(())).unwrap();
    assert_eq!(run(), ["Chrome", "Firefox"]);
    assert_eq!(run(), ["Chrome", "Firefox"]);
    assert!(!home.join(".config/microsoft-edge").exists());
    let m: Value = serde_json::from_str(
        &fs::read_to_string(
            home.join(".config/google-chrome/NativeMessagingHosts/app.gravionlabs.nixe.json"),
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(
        m["path"],
        crate::path_to_string(&data.join("nixe-native-host"))
    );
    assert!(fs::read_to_string(data.join("nixe-native-host"))
        .unwrap()
        .contains("native-host"));
}

#[test]
fn install_registers_every_browser_on_windows() {
    let data = temp_dir("inst-win");
    let mut keys = Vec::new();
    let done = install_with(
        Os::Windows,
        Path::new("C:\\nixe.exe"),
        Path::new("C:\\u"),
        &data,
        &mut |k, f| {
            keys.push((k.to_string(), f.to_path_buf()));
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(done.len(), 4);
    assert_eq!(keys.len(), 4);
    assert!(data.join("native-host-firefox.json").is_file());
    assert!(data.join("nixe-native-host.cmd").is_file());
}
