# Download

The latest release of Nixe. The buttons resolve the installers of the newest release when the page opens; if that does not work, they lead to the page of the latest release.

<Downloads />

- Linux x64: `.AppImage` (runs anywhere), `.deb` (Debian, Ubuntu) and `.rpm` (Fedora, openSUSE).
- macOS: a `.dmg` for Apple Silicon (arm64) and one for Intel (x64).
- Windows x64: `.exe` setup and `.msi`.

## Verify the download

Each release has a `SHA256SUMS` file next to the installers. Download it into the same folder as the installer, then compare:

```bash
# macOS
shasum -a 256 -c SHA256SUMS --ignore-missing
# Linux
sha256sum -c SHA256SUMS --ignore-missing
```

```powershell
# Windows: compare with the line for your installer in SHA256SUMS
Get-FileHash .\Nixe_<version>_x64-setup.exe -Algorithm SHA256
```

`--ignore-missing` skips the installers for other platforms that you did not download.

The checksum shows that the download is complete and matches the release. To also check where a file comes from, use the build provenance attestation: the installers, `SHA256SUMS` and the SBOM (`sbom.spdx.json`) have one. With the [GitHub CLI](https://cli.github.com/), signed in with `gh auth login`:

```bash
gh attestation verify <file> --repo GravionLabs/nixe
```

The command succeeds when the file was attested by a workflow of the Nixe repository. Older releases have no attestation.

## Updates

Nixe updates itself from the latest release, only when you ask: *Nixe → Check for Updates…* (macOS), *Help → Check for Updates…* or the update item in the status bar.
