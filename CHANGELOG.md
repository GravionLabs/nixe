# Changelog

All notable changes to GravionLabs/nixe are documented here.
Versioning follows [Semantic Versioning](https://semver.org/).

---

## [1.65.0] — 2027-01-01

### Bug Fixes
- **ui**: No frame around the content of the phone drawer (#2221)
- **android**: The helix plugin is a dependency on every platform (#2227)
- The phone builds have the Helix plugin for the release notes
- The Helix plugin is listed once in Cargo.toml (#2230)


### Features
- The release notes use the view of Helix (#2225)


## [1.64.1] — 2026-12-31

### Documentation
- **ios**: Keep the place of the signing values out of the docs (#2210)


## [1.64.0] — 2026-12-30

### Bug Fixes
- **links**: A page that does not load and a download give no copy on Windows (#2195)
- **deps**: Zbus 5.19.2 and zvariant 5.15.2 for RUSTSEC-2026-0740/0741 (#2201)
- **ios**: Delete a token GitHub rejects and log where the token came from (#2197)
- **test**: Name no token in the message of a no-token-logged assertion (#2205)


### Documentation
- **ios**: Name the 1Password item of the signing values (#2207)


### Features
- **links**: PDF and reader text of a saved link on Windows (#2194)
- **links**: Screenshot of a saved link on Windows (#2196)
- **git**: Copy the sign-in code to the clipboard before the browser opens (#2199)
- **ios**: Share images into the inbox from the share sheet (#2203)
- **ios**: Scan documents into the inbox (#2204)


### Refactoring
- **links**: Split links/render.rs to make room for Windows (#2192)


## [1.63.0] — 2026-12-29

### Bug Fixes
- **vault**: Keep indented code behind an underlined comment line from a tag rename (#2134)
- **deps**: Raise domutils to 4.1.2 in the app and the site (#2184)
- **ratchets**: No nested repetition in the date format pattern (#2191)


### Features
- **daily**: Weekly and monthly notes in the configuration and as nixe weekly and nixe monthly (#2118)
- **health**: Weekly and monthly notes are no orphans (#2123)
- **cli**: Nixe bases and nixe base print the bases and the rows of a view (#2122)
- **daily**: Commands to open this week's and this month's note (#2124)
- **index**: Counts of nested tags for the Tags view (#2120)
- **mcp**: Read-only tools for the bases and the rows of a view (#2125)
- **settings**: Weekly and monthly notes in the vault configuration form (#2126)
- **tags**: Tags view with all tags as a tree and a click that searches (#2127)
- **tags**: Sort and filter the Tags view (#2130)
- **vault**: Take over the weekly and monthly settings of Periodic Notes (#2128)
- **daily**: Go from a daily note to its week and month, and to the note before and after (#2129)
- **mobile**: Tags section in the drawer of the phone (#2132)
- **vault**: Rename a tag in every note as one operation (#2131)
- **tags**: Rename a tag from its menu in the Tags view (#2157)
- **bases**: The list functions filter, map and reduce (#2165)
- **bases**: List view (#2168)
- **search**: Parentheses group the terms of a search (#2166)
- **bases**: Regular expressions in filters and formulas (#2167)
- **bases**: Access to items of a list and fields of an object (#2170)
- **search**: A newer search stops the running one, and none runs longer than 10 seconds (#2171)
- **bases**: Random() in filters and formulas (#2169)
- **search**: [property] and [property:value] filter by the frontmatter (#2173)
- **bases**: Kanban view with one column per group (#2172)
- **bases**: Html() shows sanitized HTML in a view (#2174)
- **search**: Line: and section: find terms that stand together (#2175)
- **bases**: Built-in summaries below the columns of a table (#2179)
- **bases**: Image() shows an image in a view (#2178)
- **search**: Task:, task-todo: and task-done: search the tasks (#2180)
- **bases**: Choose the property a kanban board groups by (#2177)
- **bases**: Summary formulas defined in the base (#2181)
- **bases**: Move a card to another kanban column by dragging or from its menu (#2176)
- **bases**: Icon() shows a Lucide icon in a view (#2183)
- **search**: /regular expressions/ in the vault search (#2182)


### Refactoring
- **core**: Core uses the services for dialogs and opener (#2094)
- **ui**: Features use the services for dialogs and opener (#2159)
- **bases**: Make room in the core of the bases below the file-size limit (#2160)
- **search**: The core reads a query as an expression and combines sets of notes (#2162)
- **bases**: The table of a base is a component of its own (#2161)
- **palette**: The overlay is the Helix command palette (#2163)


## [1.62.0] — 2026-12-28

### Bug Fixes
- **deps**: Raise Tauri to 2.13 with webkit2gtk 3 and gtk 0.19 (#2016)
- **a11y**: Update helix to 23.19.0 and prune the accessibility baseline (#1967) (#2017)
- **e2e**: The EPUB highlight test passes in WebKit 27.2 (#1968) (#2018)
- **index**: Scan the vault after lost watcher events and show when it is not watched (#2019)
- **editor**: Tab and Shift+Tab indent and outdent list items (#2022)
- **index**: Report a rename only when the removed and created file are the same (#2024)
- **renovate**: Raise the Gradle wrapper by hand (#2040)
- **installer**: The hook that removes an old MSI fits the template of Tauri 2.13 (#2038) (#2039)
- **deps**: Ignore RUSTSEC-2026-0724 of zbus 5 until 2027-01-31 (#2059)
- **menu**: Add Cut and Paste to the Edit menu on macOS (#2061) (#2062)
- **theme**: Highlighted keywords, names and added lines pass the contrast rule in the light theme (#2102)


### Documentation
- Social preview image for the repository (#1567) (#1964)
- A session leaves the full test run to CI (#2044)
- AGENTS.md is audited, and CI keeps it small (#2053)
- **roadmap**: A script writes the milestone tables from GitHub (#2101)


### Features
- **plugins**: The plugin list names the Obsidian API a plugin uses that Nixe lacks (#2020)
- **git**: Clone and sync through the system proxy (#2021)
- **editor**: Auto-pair brackets and wrap a selection (#2028)
- **editor**: Several cursors (#2029)
- **editor**: Optional line numbers (#2030)
- **tabs**: Reopen the tab closed last (#2031)
- **i18n**: Mark the last 16 unmarked texts (#2036)
- **links**: Reader text from the rendered page on macOS (#2042)
- **mobile**: The Android and iPhone apps write a rotating log file (#2045)
- **mobile**: Show log and Copy log on the About page of the phone (#2046)
- **mobile**: Share the log of the phone through the share sheet (#2050)
- **cli**: An evaluation set and a hit-rate subcommand for the keyword search (#2069)
- **palette**: Find notes and commands without a prefix, with the matching of Helix (#2070)
- **updater**: Show what is new after an update (#2072)


### Performance
- **index**: A change batch no longer walks the whole vault (#2027)


### Refactoring
- **links**: Split links/mod.rs below the file-size limit (#2032)
- **links**: Split links/queue.rs below the file-size limit (#2034)
- **config**: Split vault/config.rs below the file-size limit (#2033)
- **bases**: Split base.component.ts below the file-size limit (#2037)
- **workspace**: Split workspace.rs below the file-size limit (#2035)
- **ui**: Injectable services for dialogs and opener (#2088)
- **core**: Core imports nothing from features (#2091)
- **git**: Remove the GitBackend trait (#2092)
- **git**: Pass the allowed hosts in instead of keeping them global (#2095)
- **commands**: No domain logic and no glob imports in the commands (#2099)
- **tabs**: Opening EPUB and PDF leaves TabsService (#2098)


## [1.61.1] — 2026-12-26

### Bug Fixes
- **terminal**: On Windows reap a shell that exits by itself (#1963)


## [1.61.0] — 2026-12-25

### Bug Fixes
- **ci**: Take Maven Central from Google's mirror in the Android builds and repeat after a refusal (#1934)
- **deps**: Dedupe the lockfile after a Renovate update (#1955)


### Features
- **tree**: Move a file or folder from its menu and from the palette (#1956)
- **search**: OR, negation and file: in the vault search (#1957)
- **plugins**: Add a plugin from a chosen folder in the settings (#1958)
- **plugins**: Remove a plugin from the plugin list (#1960)


### Refactoring
- **ui**: The frame comes from helix-app/workbench (#1954)


## [1.60.0] — 2026-12-24

### Bug Fixes
- **deps**: Update dependency org.jetbrains.kotlin:kotlin-gradle-plugin to v2 [security] (#1805)
- **deps**: Update git2 to 0.22 (RUSTSEC-2026-0706) (#1874)
- **daily**: Create the daily note in the vault root when no folder is set (#1875)
- **editor**: Do not replace text typed while a changed note reloads (#1876)
- **terminal**: Put the focus into the shown terminal and give it back to the note (#1877)
- **renovate**: Leave the crates of Tauri alone and exempt helix in the site (#1878)
- **editor**: Keep the merge dialog and the properties panel from writing over a changed note (#1883)
- **statusbar**: Keep branch, changes and ahead/behind apart (#1884)
- **git**: A repository or worktree inside the vault no longer blocks commit, sync and rename (#1886)
- **release**: Close issues and milestones in jobs of their own (#1885)
- **relink**: Keep the targets of wikilinks on move, extract and merge (#1887)
- **cli**: An append to a note no longer overwrites a text saved in between (#1888)
- **markdown**: Open and show Markdown links and images that resolve vault-wide (#1889)
- **mobile**: Keep the note bar in one row from a width of 360 px (#1890)
- **a11y**: Valid roles for link cards, the version list and the main landmark (#1894)
- **links**: Take the archive files along when the file tree moves a link note (#1891)
- **git**: End a stalled connection with a network error (#1893)
- **ci**: Run the site tests when a file they read changes (#1895)
- **config**: Let the template and folder settings follow a rename (#1899)
- **a11y**: Readable contrast for diffs and Git states (#1897)
- **links**: No dead link verdict without a network (#1900)
- **toolbar**: Measure the buttons again when the controls grow (#1902)
- **tests**: Compare the 2000 note search with the index build, not a fixed limit (#1901)
- **vault**: Replace, rename and merge no longer overwrite a note saved in between (#1898)
- **e2e**: A comment on a PDF highlight is saved empty in first attempts (#1904)
- **a11y**: The terminal tabs follow the tab pattern (#1905)
- **palette**: The search field stays and the selection stays in view (#1907)
- **extension**: Save the page into the chosen one of two vaults of the same name (#1906)
- **e2e**: Wait for the menu and the settled editor before acting (#1908)
- **git**: A note saved while a sync rebases is kept (#1912)
- **workspace**: Create the note of a relative link where it points (#1913)
- **a11y**: Name the note editor and its task checkboxes (#1916)
- **vault**: A code block in a quote or list opens no comment (#1915)
- **git**: Undo keeps a note that is saved while it runs (#1917)
- **relink**: Rewrite every link form the index lists on rename (#1922)
- **undo**: Offer only the operation that was just made (#1924)
- **i18n**: Set the German texts of the Helix settings, update status and resizer (#1926)
- **git**: Commit a rename that changes only upper and lower case (#1929)
- **workspace**: Refuse #, ^, [ and ] in a new name on rename (#1930)
- **git**: Refuse commit and sync during an unfinished merge (#1931)


### Features
- **plugins**: The app loads, unloads and reloads the enabled plugins of the open vault (#1879)
- **i18n**: Translate why a script or trigger cannot run (#1911)
- **i18n**: Translate the find and replace panel of the editor (#1921)
- **mobile**: Find in the note while editing (#1927)
- **git**: Leave files with filter=lfs out of the commit (#1932)


### Performance
- **markdown**: Prepare the file list once for wikilink resolution (#1896)


### Refactoring
- **test**: One integration test binary and slim debug builds (#1925)


## [1.59.0] — 2026-12-21

### Bug Fixes
- **mobile**: The icons of the search header lie over the title in the phone drawer (#1748) (#1795)
- **ios**: App Store readiness of the build (#1792)
- **i18n**: Texts built at module load stay English (#1634) (#1797)
- **android**: Sharing many images blocks the app start (#1629) (#1801)
- **ci**: The crate filter misses files the crate embeds with include_str (#1812) (#1814)
- **git**: Gradlew.bat as crlf and binary fixtures marked binary in .gitattributes (#1811) (#1817)
- **git**: Restore and undo ignore core.autocrlf (#1780) (#1818)
- **ci**: Name the guarded paths without a multi-character replace (#1820) (#1821)


### Features
- **ios**: Header image of the App Store product page (#1793)
- **plugins**: The core serves the code of a confirmed plugin and the CSP admits it (#1618) (#1799)
- **android**: Tell APK users about a new release (#1627) (#1798)
- **i18n**: Mark the texts of the links views (#1631) (#1800)
- **i18n**: Mark the texts of scripts, the terminal and folder roles (#1632) (#1802)
- **i18n**: Mark the texts of PDF, EPUB, bases and rendered notes (#1633) (#1803)
- **i18n**: Mark the texts of highlights and the log (#1664) (#1804)
- **terminal**: A button that shows the terminal is always there (#1788) (#1815)
- **shell**: A button with the app icon at the bottom left opens the command palette (#1789) (#1816)


## [1.58.0] — 2026-12-20

### Bug Fixes
- **ci**: Every app start of the Linux PDF export waits 25-30 s for D-Bus (#1704) (#1749)
- **ci**: Android.yml and ios.yml never save their cargo cache (#1608) (#1751)
- **editor,viewer**: Release the editor view, zoom listener and link preview on destroy (#1656) (#1757)
- **terminal**: Reap a shell that exits by itself; write input off the main thread (#1650) (#1758)
- **skills**: One list of standard folder roles for core, schema and skills (#1646) (#1760)
- **links**: A link click in the rendered diff or a skill page stays in the app (#1652) (#1761)
- **mobile**: Save the rest of a photo batch and name failures (#1671) (#1762)
- **pdf,bases,epub**: Destroy a failed pdf.js task, cancel the column drag and the EPUB listener on destroy (#1670) (#1763)
- **scripts**: Find agent script programs on the login PATH (#1649) (#1765)
- **ci**: Run Renovate daily and lock files on first Monday (#1607) (#1773)
- Make the tests pass on macOS (#1784) (#1786)
- **installer**: Keep the MSI install folder and remove an old MSI from setup.exe (#1782) (#1787)
- Every temp file gets a new name that is created, never opened
- **links**: Write the HTML archive from the parsed page
- **links**: Fetch only public addresses for MCP and browser clips
- Limit what note HTML can hold and keep app windows on the app
- **links**: Do not open archived SVG files
- Core writes into a vault never go through a symlink
- The core decides which files the webview may read, write and export
- A link opens only confined documents and asks before anything else
- Drop asset addresses written into note HTML
- Keep core writes inside the vault behind linked folders
- Narrow what one click or one note opens
- Answer the folder access question in the fake backend and accept the Windows resolver message


### Documentation
- **mobile**: List the desktop-only views in ios.md and android.md (#1669) (#1752)
- SECURITY.md, CONTRIBUTING.md and a bug template for users (#1639) (#1767)
- **backend**: Command tables follow handlers.release.txt (#1641) (#1772)
- **site**: Og:image, sitemap and robots.txt (#1640) (#1774)
- **site**: Android on the site, download page and README (#1636) (#1778)
- The roadmap follows GitHub (#1635) (#1777)
- Architecture, backend README, updater, cutover, workspaces and the docs map follow the code (#1663) (#1781)
- **adr**: Set the built ADRs to Accepted and supersede ADR 0001 (#1637) (#1764)


### Features
- **mobile**: Tab count in the note bar and a tab overview to switch, close and close all (#1667) (#1754)
- **health**: Links to a missing heading or block are reported as their own kind (#1678) (#1756)
- **skills**: Arguments and examples for the teach skills (#1642) (#1775)
- **settings**: Third-party notices generated at build and shown under About → Licenses (#1662) (#1779)


### Refactoring
- **errors**: Typed error codes at the source; bases errors keep their own message (#1645) (#1753)
- **errors**: Git, sync and file errors carry their code; classify only for foreign errors (#1676) (#1755)


## [1.57.0] — 2026-12-20

### Bug Fixes
- **tabs**: Modify changes of the vault watcher reach every open tab of the file (#1594) (#1698)
- Rename, trash, merge, extract, relink, role-folder and site-export commands run off the main thread (#1647) (#1702)
- **tabs**: Rename, move and trash follow only the active tab (#1595) (#1708)
- Index read commands run off the main thread and share a read connection (#1659) (#1709)
- **shell**: The close handlers race and cut off the sync on quit (#1596) (#1710)
- **editor**: The last edits of a note outside the vault are lost on a fast tab switch (#1597) (#1712)
- **viewer**: Task toggle and property edit write only over the text they read (#1665) (#1711)
- **editor**: The autosave passes the expected disk text, so the core refuses a blind overwrite (#1666) (#1713)
- **links**: The bookmark import can panic on a multibyte character (#1648) (#1714)
- **highlights**: Renaming a book or PDF loses its highlights and reading position (#1651) (#1716)
- **index**: The core resolves a link from its source note and the index and relink use it (#1610) (#1717)
- **moment**: ISO week-year and ordinal tokens in Rust and TS (#1653) (#1715)
- **index**: A wikilink with an escaped pipe in a table gets the wrong target (#1611) (#1719)
- **markdown**: Wikilink-resolver.ts resolves from the source note like the core (#1672) (#1718)
- **index**: Tag filters and the tag list fold case with Unicode rules (#1612) (#1720)
- **export**: %% comments never reach the site, a non-UTF-8 note is skipped, colliding page paths are reported (#1644) (#1722)
- **bases**: File.links.contains(this.file) is always false (#1615) (#1725)
- **export**: The site export keeps a manifest and removes only the stale files of its own earlier runs (#1675) (#1726)
- **index**: File names in NFD are not found by links typed in NFC (#1614) (#1728)
- **search,bases**: Snippets and base sorting fold diacritics like FTS5 (#1673) (#1727)
- **health**: Daily notes in the vault's daily format are no orphans (#1655) (#1729)
- **plugins**: View registrations and notices of a plugin outlive it (#1619) (#1732)
- **tabs**: On the phone, opening at the tab limit closes the oldest clean tab instead of failing (#1622) (#1734)
- **android**: System back exits the app from a view tab or under a dialog (#1623) (#1735)
- **mobile**: The last edits are saved on going to the background only when sync on quit is on (#1625) (#1737)
- **health**: Files in use are listed as unused attachments (#1613) (#1743)


### Documentation
- ADR how plugin code runs under the CSP of the packaged app (#1616) (#1731)
- **ios**: Docs/ios.md names Xcode 27.2, the runner xcode-27 and llvm-tools (#1569) (#1745)


### Features
- **moment**: Locale tokens (gggg, ww, w, e, L, LL, LT) for English and German (#1677) (#1721)
- **search**: Note titles and aliases are searchable (#1654) (#1724)
- **config**: .nixe/config.json holds the link format, the new-note location and a note-relative attachment folder (#1621) (#1723)
- **plugins**: A confirmation holds only for the code it was given for (#1617) (#1733)
- **mobile**: Palette and view entries for tasks, bases, Git and history on the phone (#1624) (#1736)
- **mobile**: Long press on a tree entry opens its context menu (#1668) (#1738)
- **ios**: Texts, support and privacy pages for the App Store product page (#1295) (#1744)
- **ios**: IPhone store screenshots with pnpm screenshots:store (#1741) (#1747)


### Refactoring
- Nixe reads no vault settings from .obsidian/ anymore (#1674) (#1730)


## [1.56.0] — 2026-12-19

### Bug Fixes
- **release**: Release/next lacks the commits that went straight to main (#1603) (#1679)
- The Locations settings do not work in the desktop release build (#1643) (#1680)
- **ci**: Two release runs on main collide (#1598) (#1681)
- **updater**: Latest.json links through releases/latest/download (#1599) (#1683)
- **git**: A push the server rejects is reported as synced (#1586) (#1684)
- **release**: CHANGELOG.md repeats entries and lists its own commits (#1601) (#1686)
- **git**: A new vault with a remote never pushes (#1587) (#1687)
- **git**: Undo offers an operation again after a sync rebased it (#1592) (#1688)
- **git**: The fast-forward of a sync overwrites notes saved during the fetch (#1589) (#1694)
- **git**: A sync does not recover from an interrupted rebase or a detached HEAD (#1591) (#1695)
- **git**: A note commit takes staged changes along, and a failed review finish leaves notes half applied (#1593) (#1692)
- **git**: An identical commit on two devices breaks the sync for good (#1590) (#1690)


### Features
- **git**: Vault lock with timeout and busy error code, taken by sync, commit, operations and undo (#1588) (#1693)
- **git**: Review finish, MCP branch writes and script triggers take the vault lock (#1658) (#1696)


## [1.55.1] — 2026-12-19

### Documentation
- **site**: Home hero like the social preview: brand teal, the backlinks screenshot, backdrop (#1573)


## [1.55.0] — 2026-12-19

### Features
- **android**: Release workflow builds, signs and attaches the Android APK (#1530) (#1565)


## [1.54.2] — 2026-12-19

### Bug Fixes
- License nixe under MIT OR Apache-2.0 (#1570) (#1571)


### Features
- **android**: Wizard that creates the Android release keystore and sets its secrets (#1529) (#1564)


## [1.54.0] — 2026-12-18

### Features
- **android**: Release signing config and version code for the Android build (#1528) (#1558)


## [1.53.0] — 2026-12-18

### Bug Fixes
- Editor-extensions spec leaves editors alive and fails the release test run (#1556) (#1557)


### Features
- **toolbar**: Reorder the view modes and group the toolbar buttons (#1553) (#1554)


## [1.52.0] — 2026-12-17

### Features
- Photo to inbox offers the camera and the gallery on Android (#1538) (#1551)


## [1.51.0] — 2026-12-17

### Features
- Android share target puts shared links, text and images into the share queue (#1536) (#1549)


## [1.50.0] — 2026-12-17

### Features
- Android system bars follow the light or dark theme of the app (#1533) (#1547)


## [1.49.0] — 2026-12-17

### Bug Fixes
- No control of the mobile shell under the Android system bars or the soft keyboard (#1532) (#1545)


### Features
- System back on Android closes the drawer, a sheet, the settings, then goes to the previous note (#1531) (#1542)
- Shared items that wait for a vault show a message (#1537) (#1544)


## [1.48.0] — 2026-12-17

### Features
- The share queue saves shared text and images into the inbox (#1535) (#1540)


## [1.47.0] — 2026-12-17

### Features
- **editor**: Code blocks render like the reading view in the live preview (#1524) (#1526)


## [1.46.0] — 2026-12-16

### Bug Fixes
- **graph**: The Filters button does not look like a button (#1518) (#1519)


### Features
- **android**: Git token in the Android Keystore (#1489) (#1515)


## [1.45.0] — 2026-12-16

### Bug Fixes
- **android**: Git over HTTPS trusts the system certificates (#1487) (#1514)


### Features
- **android**: Platform android in the frontend shows the mobile shell (#1486) (#1512)


## [1.44.0] — 2026-12-16

### Features
- **android**: Android project and a debug build that links (#1485) (#1510)


## [1.43.2] — 2026-12-15

### Documentation
- ADR the Git token on Android (#1488) (#1508)


## [1.43.1] — 2026-12-15

### Bug Fixes
- **deps**: Update serde_json to 1.0.157 and drop its cargo-deny ignores (#1453) (#1454)
- **deps**: Resolve the Dependabot alerts for css-what, minimatch and katex (#1449) (#1455)


## [1.43.0] — 2026-12-15

### Features
- **graph**: Zoomed out the graph shows groups, zoomed in its notes (#1478) (#1503)
- **graph**: Notes of one group gather in the layout (#1505)


## [1.42.0] — 2026-12-15

### Features
- **graph**: Collapse the graph into one node per group (#1477) (#1501)


## [1.41.0] — 2026-12-15

### Features
- **graph**: Remember the filters and colors per vault (#1476) (#1499)


## [1.40.0] — 2026-12-15

### Features
- **graph**: Hide orphans by default in a large vault (#1475) (#1497)


## [1.39.0] — 2026-12-15

### Features
- **graph**: Show only notes with at least N links (#1473) (#1493)
- **graph**: Hide folders from the graph (#1474) (#1495)


## [1.38.0] — 2026-12-14

### Features
- **mobile**: Drawer and settings as grouped lists of helix-app (#1460) (#1470)


## [1.37.0] — 2026-12-14

### Bug Fixes
- A sync conflict of .nixe/config.json cannot be settled on the phone (#1459) (#1468)


### Features
- **tree**: The inbox folder is always shown, with its images (#1458) (#1466)


## [1.36.1] — 2026-12-14

### Bug Fixes
- The GitHub sign-in is lost after every iOS update (#1457) (#1463)


## [1.36.0] — 2026-12-14

### Features
- **site**: Build the docs site with Astro Starlight and helix-starlight (#1426) (#1462)


## [1.35.0] — 2026-12-14

### Bug Fixes
- **mobile**: Keep the open settings page on narrowing, raise tauri-plugin-helix (#1442)


### Features
- **mobile**: Settings in one column on the phone (#1442)
- **mobile**: Settings in one column on the phone (#1442) (#1456)


## [1.34.0] — 2026-12-13

### Features
- **mobile**: Drawer with icon tabs and only the file tree (#1443) (#1444)
- Pnpm check:changed runs format, lint, type check and the tests of the change (#1385) (#1445)


## [1.33.3] — 2026-12-13

### Documentation
- **roadmap**: Planned milestones M019 and M020 (#1425) (#1435)


## [1.33.1] — 2026-12-13

### Refactoring
- **mobile**: Build the mobile shell on hx-mobile-shell (#1411) (#1429)


## [1.33.0] — 2026-12-13

### Bug Fixes
- **mobile**: The text size setting has no effect in the mobile layout (#1427) (#1428)


### Documentation
- **adr**: A mobile shell of its own for the iPhone and the iPad (#1400) (#1412)


### Features
- **ios**: Take or pick photos into the inbox (#1396) (#1414)
- **mobile**: Narrow note margins on the phone and a reading width on the tablet (#1401) (#1415)
- **ios**: Pick the shell by platform and detect the iPad (#1402) (#1416)
- **mobile**: Note bar at the bottom with view mode and zoom (#1404) (#1418)
- **mobile**: Note bar hides while scrolling down and while the keyboard is open (#1405) (#1419)
- **mobile**: Note sheet with outline, links and properties (#1406) (#1420)
- **mobile**: Drawer with one section at a time and settings (#1407) (#1421)
- **mobile**: Sync state in the top bar instead of the status bar (#1408) (#1422)
- **mobile**: One note at a time on the phone (#1409) (#1423)
- **settings**: Option to limit the reading width (#1410) (#1424)


### Refactoring
- **shell**: Split the app shell into a desktop shell and a mobile shell (#1403) (#1417)


## [1.32.0] — 2026-12-12

### Bug Fixes
- **ios**: Export.sh exports a signed archive without an ad-hoc signature (#1366) (#1378)
- **ios**: Export.sh verifies the signature of the IPA (#1381) (#1383)
- **ios**: App Store Connect rejects the TestFlight upload, the signature requirement fails on the accented certificate name (90035) (#1366) (#1392)


### Documentation
- **ios**: Name the pinned Xcode 26.6 of CI and Xcode 26 for local builds (#1368) (#1376)


### Features
- **ios**: Export.sh stops an IPA that is not signed for distribution (#1373) (#1372)


## [1.31.0] — 2026-12-10

### Bug Fixes
- **graph**: Spread the nodes and let Fit zoom in further (#1338) (#1339)
- **menu**: Add New Vault… to the File menu (#1341) (#1342)
- **editor**: Fit a wide table into the pane in live preview (#1345) (#1346)


### Documentation
- **site**: Graph screenshots with the wider layout (#1338) (#1343)


### Features
- **graph**: Colors, ringed nodes, visible edges, readable names and gentle motion (#1347) (#1353)
- **terminal**: The panel opens with the main agent (#1361) (#1363)
- **terminal**: Mod+Alt+R writes @path of the open note into the agent tab (#1362) (#1364)
- **release**: Merge main into release/next
- **release**: Merge main into release/next (#1370)


## [1.30.1] — 2026-12-09

### Bug Fixes
- **graph**: Spread the nodes and let Fit zoom in further (#1338) (#1339) (#1340)


## [1.30.0] — 2026-12-09

### Bug Fixes
- **deps**: Update the packages with open security alerts (#1316)


### Documentation
- **ios**: Install, sync, limits and the TestFlight setup (#1254) (#1300)
- **adr**: Accept ADR 0020 on fetched vault profiles (#1314)
- Guide for a vault of a retired template (#1318)
- **site**: User guide with how-tos, screenshots and a skill catalog (#1319) (#1329)


### Features
- **core**: The command vault_graph returns the notes and links of the vault (#1225) (#1297)
- **editor**: Commands that insert links, callouts, tables, code blocks and attachments (#1210) (#1298)
- **editor**: Formatting toolbox at the bottom of the editor (#1211) (#1301)
- **settings**: Choose the buttons of the toolbar (#1213) (#1302)
- **toolbar**: Buttons move into the … menu in a narrow window (#1214) (#1303)
- **graph**: A Graph tab shows the vault in 2D and a click opens a note (#1227) (#1304)
- **graph**: Switch the graph between 2D and 3D (#1228) (#1306)
- **graph**: Hover shows the preview of a note and emphasizes its neighbors (#1229) (#1307)
- **graph**: Filter the graph and color its nodes by folder, tag or root (#1230) (#1308)
- **graph**: A local graph shows the open note and its neighbors (#1231) (#1309)
- **mind-map**: Create a mind map of a note, a tag or a search in a tab (#1234) (#1310)
- **mind-map**: Save a mind map as a note (#1235) (#1311)
- **graph**: Mind map from here on a node of the graph (#1236) (#1313)


## [1.29.0] — 2026-12-09

### Bug Fixes
- **profiles**: Style guide findings of the repository dialog (#1246)


### Features
- **profiles**: Profiles from a Git repository (#1246)
- **profiles**: Profiles from a Git repository (#1246) (#1317)


## [1.28.0] — 2026-12-08

### Bug Fixes
- **ci**: Run the e2e tests in three parallel jobs (#1199) (#1200)
- **ci**: Install the Linux packages of rust (test) directly (#1257) (#1258)
- **ios**: The app bundle meets the upload rules of App Store Connect (#1248) (#1263)
- **links**: The selected collection does not look like the selected row of the navigation bar (#1001) (#1259)
- **ios**: Release/next does not compile for iOS (#1294) (#1296)


### Documentation
- **adr**: What a profile from a Git repository may bring (#1245) (#1278)


### Features
- **site**: Public site on GitHub Pages with screenshots (#1201) (#1202)
- Use the Helix splitter for the resizable areas (#993) (#1260)
- **settings**: Edit the folder roles of the vault in a form (#1094) (#1261)
- The right rail stays visible and closes the panel, without toolbar buttons (#1195) (#1262)
- **core**: Tasks in the index and nixe tasks (#1216) (#1265)
- **links**: Move a collection to another level (#1002) (#1264)
- **mcp**: A tasks tool (#1217) (#1266)
- **graph**: The force layout of a graph runs in a worker in 2D and 3D (#1226) (#1268)
- **core**: The command mind_map builds the tree of a topic from the index (#1233) (#1269)
- **links**: PDF archive of a saved link on macOS (#1238) (#1270)
- **toolbar**: New note, daily note, bookmark star and the … menu (#1212) (#1271)
- **tasks**: Tasks view lists the open tasks of the vault (#1218) (#1273)
- **tasks**: Check a task off in the Tasks view (#1219) (#1274)
- **core**: Nixe reads own vault profiles from the app data folder (#1241) (#1275)
- **vault**: Skill vault-profile writes a vault profile from a description (#1110) (#1277)
- **tasks**: Filter the Tasks view by folder, tag and text (#1220) (#1276)
- **scripts**: A template for the agent script Mind map of a topic (#1237) (#1279)
- **search**: Save a search under a name and run it again (#1221) (#1280)
- **search**: Rename and delete a saved search (#1222) (#1281)
- **search**: Saved searches in the command palette (#1223) (#1282)
- **search**: Recent queries of the session in the Search view (#1224) (#1283)
- **settings**: File roles, language, templates and daily notes in the vault configuration form (#1240) (#1284)
- **profiles**: Copy a built-in profile and manage the own ones (#1242) (#1285)
- **profiles**: Edit the manifest of an own profile with the JSON editor (#1243) (#1286)
- **profiles**: Save the open vault as a profile (#1244) (#1287)
- **ios**: Clone a vault on the iPhone and find it again after an update (#1249) (#1288)
- **ios**: The vault syncs when the app opens and when it goes to the background (#1250) (#1289)
- **ios**: Scripts that version, sign and export the app for TestFlight (#1252) (#1291)
- **editor**: Formatting commands for text, headings and lists (#1209) (#1267)
- **links**: Screenshot archive of a saved link on macOS (#1239) (#1272)


### Refactoring
- Helix-app 22.20 replaces helix-desktop (#1193) (#1196)
- **updater**: Helix-app 23 with helix-tauri and tauri-plugin-helix (#1194) (#1198)
- **ios**: The spike panels and spike commands leave the app (#1251) (#1290)


## [1.27.0] — 2026-12-07

### Bug Fixes
- **terminal**: On Windows the program lookup picks the npm sh shim instead of the .cmd (#1155) (#1163)
- **bases**: Choosing a folder, property or operator in the filter bar is not taken over (#1162)
- **skills**: The filter of the Skills view fills the width of the sidebar (#1158) (#1165)
- Tooltip of the New tab button is cut off at the top, open it below (#921) (#1172)
- Links e2e expects the table with the Archive column (#1190) (#1191)


### Documentation
- Plugin compatibility matrix and a test per target plugin (#918) (#1186)


### Features
- **skills**: A skill opens in its own tab with help, examples and actions (#1159) (#1166)
- **skills**: The Skills sidebar is a slim list that opens the skill tab (#1161) (#1168)
- **skills**: The skill tab shows the SKILL.md instructions, collapsed (#1160) (#1167)
- Spike, load Number Headings unchanged (#909) (#1169)
- Plugin list in the settings, disabled by default (#910) (#1171)
- Plugin commands and editor API (#912) (#1170)
- **terminal**: Agent icons of poimen for Claude and Copilot in the terminal panel (#994) (#1174)
- Plugin lifecycle, enable, disable and reload undo everything registered (#911) (#1176)
- **links**: Archive a link again and keep the old copy until the new one is made (#927) (#1177)
- **links**: The reader text comes from the rendered page when the fetched one has none (#928) (#1180)
- Plugin data, settings tab and notices (#914) (#1179)
- Plugin vault and metadata cache API (#915) (#1181)
- Plugin views in a side panel (#916) (#1182)
- Plugin workspace API (#917) (#1183)
- **links**: Cards show archive copies that are being made or unavailable (#926) (#1175)
- Plugin markdown post-processors and code block processors (#913) (#1178)
- **git**: Sign in to GitHub with the OAuth device flow on all platforms (#354) (#1184)
- Number headings with parseFrontMatterEntry and String.contains (#1185) (#1188)
- Modal and processFrontMatter for the Number Headings dialog (#1187) (#1189)


### Refactoring
- **epub**: Build the reading-mode switch with hx-select-button (#783) (#1173)


## [1.26.0] — 2026-12-06

### Bug Fixes
- **vault-setup**: The Nixe probe starts the app on an older Nixe; add nixe version (#1143) (#1146)
- **vault-setup**: Update removes old skill copies without checking Git (#1144) (#1148)
- **vault-setup**: The two copies of the core block drift apart (#1145) (#1150)


### Documentation
- **adr**: The teach group and the teacher vault (#1073) (#1102)
- **adr**: The profile manifest and who applies it (#1084) (#1103)
- **adr**: The vault skills move from GravionLabs/skills to this repository (#1067) (#1101)
- **spike**: Can the textbooks of the publisher apps be used as a source? (#1082) (#1106)
- **spike**: Can HelixDynamicForm carry the vault configuration? (#1093) (#1108)


### Features
- **vault**: Changing the folder of a role can rename the folder (#1092) (#1107)
- **vault**: One schema of .nixe/config.json for the core and the frontend (#1090) (#1109)
- **skills**: The group vault with its tests in this repository (#1068) (#1111)
- **skills**: The group school and the evals of the vault skills (#1096) (#1112)
- **settings**: Edit .nixe/config.json as JSON with validation (#1091) (#1113)
- **vault-setup**: Update moves a vault from the source GravionLabs/skills to GravionLabs/nixe (#1069) (#1115)
- **workspace**: The vault skills update handles a vault of the old source (#1070) (#1116)
- **teach**: The group teach with the shared reference, the profile assets and teach-summary (#1074) (#1117)
- **vault**: Vault-setup with the profile teacher (#1075) (#1118)
- **teach**: Teach-unit plans a unit of lessons (#1077) (#1127)
- **vault**: Vault-inbox files scans into the units and curricula of a teacher vault (#1076) (#1126)
- **teach**: Teach-lesson prepares a lesson (#1078) (#1128)
- **vault**: Vault-pdf prints the sheets of a teacher vault (#1081) (#1129)
- **teach**: Teach-worksheet makes worksheets and exercises at several levels (#1079) (#1130)
- **teach**: Teach-exam sets a class test with variants, marking scheme and grade scale (#1080) (#1131)
- **vault-setup**: Update replaces committed copies of the old template skills with the nixe skills (#1132) (#1134)
- **vault**: The profiles para, school and teacher as manifests with a schema (#1085) (#1135)
- **core**: The core loads the built-in profiles and applies one (#1086) (#1136)
- **cli**: Nixe vault profiles and nixe vault setup (#1098) (#1137)
- **core**: Tauri commands for the profile list and apply (#1099) (#1138)
- **vault-setup**: Update offers to move the rules of a vault from CLAUDE.md to AGENTS.md (#1104) (#1140)
- **start**: New vault creates a vault from a profile (#1088) (#1141)
- **start**: A new vault is a Git repository with a welcome note and its skills (#1100) (#1142)
- **core**: The core lists the skills of the vault (#1120) (#1147)
- **skills**: The Skills view lists the vault skills with their help (#1121) (#1149)
- **skills**: The agent that runs skills is a setting (#1122) (#1151)
- **skills**: EXAMPLES.md and argument-hint for the vault and school skills (#1125) (#1152)
- **skills**: Run a skill with the agent of the settings (#1123) (#1153)
- **skills**: The Skills view shows the examples of a skill (#1124) (#1154)


### Refactoring
- **vault-setup**: The skill applies a profile through nixe (#1087) (#1139)


## [1.25.0] — 2026-12-06

### Bug Fixes
- Two default shortcuts are shown for two commands each (#1024) (#1038)
- **e2e**: The fake vault answers git_repo_size and the Bases button is found with its shortcut (#1052) (#1054)


### Documentation
- **cutover**: Record the cutover week, its gaps and timings (#746) (#1032)


### Features
- **ios**: Larger font and touch targets on the phone (#153) (#995)
- **inbox**: Convert photos to small JPEG in the core (#947) (#998)
- **git**: Warn about a large repository and list large attachments (#760) (#999)
- **inbox**: Convert scanned PDFs to one JPEG per page (#948) (#1000)
- **inbox**: Convert photos and scans on the desktop paths into the inbox (#949) (#1031)
- **ios**: Bottom bar and hamburger menu for the iPhone (#122) (#996)
- **bases**: A new base is named when it is created (#1014) (#1033)
- **links**: The Links view says that Ctrl/Cmd+V saves a link, and the paste works on the Dashboard (#1006) (#1034)
- **ios**: Drawer with file tree, search and backlinks behind the hamburger button (#152) (#1035)
- **links**: Create a collection in the New link dialog and in Move to collection (#1007) (#1037)
- **commands**: Default shortcuts for New link, Show links, Show bases, Show bookmarks and New base (#1023) (#1036)
- **ios**: Share extension and app-group queue for links from the iOS share sheet (#945) (#1040)
- **links**: Select several links with Ctrl/Cmd+click, Shift and Ctrl/Cmd+A (#1009) (#1042)
- **index**: List the properties of the notes with their counts (#1026) (#1041)
- **ios**: Fetch a shared link on iOS (#946) (#1043)
- **links**: Single keys act on the selected link (#1010) (#1044)
- **palette**: A URL in the command palette is saved as a link (#1011) (#1045)
- **links**: Rename and remove a tag in the navigation column (#1012) (#1046)
- **bases**: Create a note from a base that matches its filters (#1019) (#1050)
- **bases**: New base of a folder from the file tree, filtered to it (#1020) (#1051)
- **links**: A collection row shows its menu button (#1013) (#1047)
- **links**: The Links page says how many links the status filter hides (#1008) (#1039)
- **bases**: Add a column in the table header (#1015) (#1049)
- **bases**: The YAML editor completes names and marks errors (#1021) (#1053)
- **bases**: The sort chosen in the header is kept in the base (#1016) (#1055)
- **bases**: A filter bar for folder and tag conditions (#1017) (#1056)
- **bases**: Add, rename and remove views and switch between table and cards (#1018) (#1057)
- **bases**: Delete and duplicate a base in the Bases view, with a visible menu button (#1022) (#1058)
- **start**: The start page offers New link in a vault (#1025) (#1059)
- **links**: Mark, pin and tag several selected links (#1027) (#1060)
- **links**: Move and delete several selected links with one Undo (#1028) (#1061)
- **bases**: Hide and reorder columns in the table header (#1029) (#1062)
- **bases**: Property conditions in the filter bar (#1030) (#1063)


## [1.24.2] — 2026-12-05

### Bug Fixes
- **terminal**: Tabs and actions of the terminal panel are told apart (#988) (#990)


## [1.24.1] — 2026-12-05

### Bug Fixes
- The Claude preset says Claude Code is not installed although it is (#978)
- A base cannot be renamed (#969) (#979)
- The start page title is small and not aligned with the cards (#971) (#981)
- The title of a link can only be changed in a dialog (#973) (#983)
- New and renamed collections need a dialog instead of an inline edit (#972) (#982)
- The active entry is marked differently in each list (#976) (#984)
- The terminal panel is not clearly separated from the note (#977) (#986)
- Moving a link needs a folder dialog and deleting asks first (#974) (#985)
- A copied URL cannot be pasted into the Links view and the list has no keyboard actions (#975) (#987)


## [1.24.0] — 2026-12-05

### Bug Fixes
- **bases**: The editor of a base cannot be opened (#961) (#963)
- A base cannot be extended in the UI (#960) (#964)
- **e2e**: The base and epub tests find one button each (#965) (#966)
- Right panel is missing as in Poimen (#959) (#962)


### Documentation
- **adr**: I18n with @angular/localize and translations loaded at startup (#327) (#950)


### Features
- **links**: Import a Wallabag export with its reader text (#929) (#937)
- **links**: Import an Omnivore export with its reader text and highlights (#930) (#938)
- **links**: Export the links as a bookmark file with nixe export-links (#931) (#939)
- **links**: Export the links as a bookmark file from the app (#932) (#940)
- **links**: A link to a PDF or an image keeps the file (#924) (#935)
- **links**: The app makes the archive copies of a saved link in the background (#925) (#936)
- **i18n**: Language setting and loading the translation at startup (#328) (#951)
- **i18n**: Error codes for the Git and sync commands (#333) (#954)
- **i18n**: Native menu in the chosen language (#332) (#953)
- **i18n**: Error codes for the file, vault and export commands (#334) (#955)
- **i18n**: Mark the texts of the Git, Review and History views (#331) (#956)
- **i18n**: Mark the texts of the shell, commands and settings (#329) (#957)
- **i18n**: Mark the texts of the note features (#330) (#958)
- **i18n**: German translation, dates and numbers, check for missing texts (#335) (#967)


### Refactoring
- **links**: Clip in stages, a failed fetch is a result and not an error (#923) (#933)


## [1.23.2] — 2026-12-03

### Bug Fixes
- Windows build fails to bundle MSI with a pre-release version (#124) (#893)
- **vault**: New base in the vault root fails with "outside the vault" (#899) (#900)
- **ci**: Issues runs on pull_request instead of pull_request_target (#906)


### Refactoring
- Split git.rs into a module directory by topic (#748) (#901)
- Move the Tauri commands of lib.rs into modules by topic (#895) (#902)
- Hand the commands, shortcuts and window state of app.component.ts to services (#896) (#903)
- Split core/file/backend.ts by topic behind the same exports (#897) (#904)


## [1.23.0] — 2026-12-03

### Bug Fixes
- **pdf**: The highlight menu closes at once after a right click in WebKit (#886) (#888)
- **epub**: The highlight tests report a TypeError of foliate in WebKit (#885) (#887)
- A click on a link to a heading of the same note does nothing in live preview (#881) (#883)


### Features
- **start**: Start page with the app icon, action cards and the date of today (#882) (#884)


## [1.22.0] — 2026-12-02

### Features
- **epub**: Highlight the selected passage of a book, show it again and remove it (#823) (#873)
- **highlights**: A passage link opens the book at the highlight (#825) (#875)
- **epub**: Context menu for highlighting and for a highlight in a book (#824) (#876)
- **highlights**: Create or update a note with the highlights of a source (#826) (#877)
- **highlights**: The search and nixe mcp find highlights and lead to the passage (#828) (#878)
- **links**: Highlight passages in the reader text of a saved link (#827) (#879)
- **pdf**: Highlights in a PDF tab (#829) (#880)


## [1.21.0] — 2026-12-02

### Bug Fixes
- The file watcher loops on its own reads and the tree misses changes (#853) (#854)
- Folders added to a vault are gone after reopening it (#855) (#857)
- **links**: Keep a moved collection archive ignored through undo (#847) (#858)


### Documentation
- List .nixe/epub in what a vault commits (#767) (#859)
- **adr**: Web pages open in the system browser, no web tab (#561) (#861)


### Features
- ADR for the PDF tab: PDF.js, sandbox and storage (#830) (#860)
- Read a PDF of the vault through the Rust core (#831) (#862)
- Bundle PDF.js and load it on demand under the app's CSP (#832) (#863)
- A PDF opens as a tab and scrolls through its pages (#833) (#864)
- Open a PDF as a tab from the file tree, links and bookmarks (#834) (#865)
- Find a PDF in the quick switcher (#835) (#866)
- Page navigation and links in the PDF tab (#836) (#867)
- Keep the reading position of a PDF in the vault (#838) (#869)
- Show the outline of a PDF in the outline panel (#840) (#871)
- Find in a PDF (#839) (#870)
- Zoom, fit to width and themed chrome for the PDF tab (#837) (#868)
- **highlights**: Store highlights as one Markdown file each in the vault (#822) (#872)


## [1.20.0] — 2026-12-01

### Bug Fixes
- **bases**: YAML conflict stays after a tab switch and the toggle name changes (#848) (#849)
- **tree**: New folder shows no folder (#844) (#846)


### Features
- **scripts**: Folder trigger UI: trust statement, offered files, settings, status (#794) (#819)
- **bases**: Show every file of the vault as a row (#667) (#841)
- **bases**: Edit the YAML of a base in the app (#668) (#842)
- **tabs**: Close others, to the right and all from the tab menu (#845) (#850)
- **bases**: Create a new base (#669) (#851)
- **bases**: List all bases in a view of the activity bar (#670) (#852)


## [1.19.0] — 2026-11-30

### Bug Fixes
- The terminal renders agent CLIs worse than in Poimen (#673) (#775)
- **terminal**: The terminal panel has no button to hide and show it (#674) (#776)
- **epub**: The keys do not turn the page of a book (#615) (#768)
- Piped stdin content stays in a shared temp file (#777) (#780)
- **tree**: CLAUDE.md and AGENTS.md show in the file tree (#676) (#785)
- A link in a table inside a callout does not open (#781) (#801)
- Ctrl+click on a URL in a table cell opens it twice (#782) (#802)


### Features
- **epub**: Book CSS from the theme tokens of the app (#620) (#769)
- **epub**: Override the text colors of the book (#621) (#770)
- **epub**: Line width, margins and two columns in paged mode (#622) (#771)
- **epub**: Reader header with chapter and mode switch in the Helix style (#623) (#772)
- **epub**: Table of contents styled like the outline panel (#625) (#773)
- **epub**: Page turn zones and progress line replace the pager bar (#624) (#778)
- **epub**: Resize and hide the table of contents (#626) (#774)
- **links**: Navigation column with search, collections and tags (#678) (#786)
- **links**: New Link dialog saves a URL as a link note (#675) (#787)
- **links**: Link cards with favicon, archive badges and collection (#679) (#788)
- **settings**: Adopt provideHxSettings and make HxTheme.mode the color mode (#728) (#796)
- **links**: Dashboard with counts, recent links and a row per collection (#680) (#798)
- **links**: Edit, pin, move and delete a link from its menu (#682) (#799)
- **review**: Review a script branch against its input commit (#793) (#805)
- **scripts**: Run a trusted agent script from the Rust core with the embedded runner (#297) (#803)
- **settings**: Register the nixe groups and pages with the helix registry and host hx-settings-view (#730) (#800)
- **mcp**: --allow-write and the create_note tool (#789) (#804)
- **mcp**: Append_note tool for a note or the daily note (#790) (#810)
- **mcp**: Set_property tool (#791) (#811)
- **scripts**: Create and edit agent scripts in the vault (#298) (#812)
- **mcp**: --review-branch commits MCP writes to a review branch (#795) (#818)


### Refactoring
- **settings**: Extract the shortcut, token and locations rows into components (#729) (#797)
- **settings**: Remove the own settings registry and the old settings layout (#731) (#806)


## [1.18.3] — 2026-11-30

### Bug Fixes
- **deps**: Update dependency zod to v4 [security]
- **deps**: Update dependency zod to v4 [security] (#807)


## [1.18.2] — 2026-11-27

### Bug Fixes
- **ui**: A size class for every hx-dialog (#721) (#723)
- **settings**: Search in the navigation column, aligned locations and token rows, no redundant card titles (#722) (#725)


## [1.18.1] — 2026-11-27

### Bug Fixes
- **settings**: Inputs and selects have different widths (#629) (#701)
- **clone**: Show what to enter instead of disabling Clone for an invalid form (#715) (#718)
- **clone**: Keep a running clone from being dismissed by the mask or Escape (#716) (#719)
- **clone**: Footer buttons with the severity of their job, no repeated retry (#717) (#720)


### Documentation
- UI rules in AGENTS.md (UX rules, Helix primitives) (#686) (#703)
- App style guide on the Helix base guide (#696) (#711)


### Refactoring
- **clone**: Clone dialog as the Helix reference form (#688) (#704)
- **ui**: Dialog footers and fields of the other dialogs on helix-ui (#689) (#705)
- **settings**: Settings on hx-field, hx-input, hx-select and hx-switch (#690) (#706)
- **ui**: List rows on hx-list-row (#691) (#707)
- **ui**: Buttons and fields of properties, review and git on helix-ui (#692) (#708)
- **ui**: Buttons of the remaining panels and toolbars on hx-button (#693) (#709)
- **ui**: Drop the component control CSS, font sizes from the type scale (#694) (#710)
- **ui**: Bookmarks and changes controls on helix-ui, allowlist entries removed (#713) (#714)


## [1.18.0] — 2026-11-26

### Features
- **links**: Links view with cards, table and an unread inbox (#516) (#671)


## [1.17.0] — 2026-11-26

### Bug Fixes
- **properties**: A numeric or boolean key is duplicated or quoted when its value is set (#652) (#655)


### Documentation
- **adr**: Keep the role suffixes of Angular classes (#657) (#660)


### Features
- **bases**: Open a .base file as a table of the notes (#630) (#641)
- **bases**: Filter notes with expressions and file fields (#631) (#642)
- **bases**: Formulas and text and number functions (#632) (#643)
- **bases**: Date, duration and list functions (#633) (#644)
- **bases**: Switch views, sort, limit and group (#634) (#645)
- **bases**: Cards view (#635) (#646)
- **bases**: Edit cells and write them into the frontmatter (#636) (#647)
- **bases**: Render base code blocks in the reading view (#637) (#648)
- **bases**: Embed a .base file in a note (#638) (#649)
- **bases**: Show embedded bases in the live preview (#639) (#650)
- **terminal**: Offer to enable the terminal and fall back to the shell when an agent CLI is missing (#661) (#664)


### Refactoring
- **app**: Move NavIconDirective into its own file (#659) (#663)


## [1.16.0] — 2026-11-25

### Bug Fixes
- Nixe export --format html returns before the file exists when Nixe is running (#596) (#608)


### Documentation
- **adr**: Agent scripts in Nixe (#296)
- **adr**: Close the review findings on agent scripts (#296)
- **adr**: Define handled files and runner needs for agent scripts (#296)


### Features
- **export**: Vertical layout for Mermaid timelines that do not fit the page (#597) (#610)
- **export**: Write a folder as PDFs without the print dialog (#600) (#612)


## [1.15.0] — 2026-11-25

### Bug Fixes
- Added folders show no books, the tree misses file changes and EPUB links do not open (#568) (#572)
- **extension**: The Firefox add-on id does not match the native host (#602) (#604)


### Documentation
- ADR and vault convention for link notes (#500) (#569)
- How to back-merge main into release/next (#606)
- How to back-merge main into release/next (#606) (#607)


### Features
- **links**: Find dead links with nixe check --links (#509) (#571)
- **links**: Clip a web page into a link note with nixe clip (#502) (#574)
- **links**: A URL saved twice opens the existing link note (#503) (#575)
- **links**: The links folder comes from the folder role links (#504) (#576)
- **links**: Optional single-file HTML archive in Links/.archive (#505) (#577)
- **links**: Optional screenshot and PDF archive from the desktop app (#506) (#578)
- **capture**: Save a URL from the capture window as a link note (#507) (#579)
- **mcp**: Opt-in clip_link tool that creates link notes (#508) (#580)
- **links**: Import browser bookmarks and Pocket exports (#510) (#583)
- **links**: Import Raindrop and Linkwarden exports (#511) (#584)
- **links**: Native Messaging host nixe native-host (#513) (#585)
- **extension**: Save the current page with its rendered HTML (#514) (#587)


## [1.14.1] — 2026-11-24

### Bug Fixes
- **tests**: Remove test directories when the test ends (#581)


## [1.14.0] — 2026-11-24

### Bug Fixes
- A click on a link in live preview still starts editing instead of opening it (#550) (#560)


### Documentation
- ADR 0009 EPUB reader: foliate-js, sandbox and storage (#484) (#551)


### Features
- **epub**: Rust command reads a book from a root or the vault (#486) (#553)
- **epub**: Links to .epub and the file tree open the reader (#488) (#556)
- **epub**: Reading position remembered per book, stored as text in the vault (#489) (#557)
- **epub**: Light and dark theme and the app zoom in the reader (#490) (#558)
- **epub**: Remote EPUB URLs are downloaded to a folder outside git (#491) (#559)


## [1.13.0] — 2026-11-23

### Bug Fixes
- **e2e**: The fake and the demo backend answer the log and gitignore commands (#542) (#543)
- **deps**: Update dependency zod to ^3.25.76 [security] (#476)
- **deps**: Update dependency @modelcontextprotocol/sdk to ^1.32.2 [security] (#475)


### Documentation
- ADR vault configuration in .nixe (#438) (#523)
- Cutover, settings texts and vault docs for .nixe (#442) (#528)
- What a vault commits and what not (#444) (#530)
- ADR location variables and own root names (#492) (#532)


### Features
- **vault**: Read the settings from .nixe/config.json, .obsidian as fallback (#439) (#525)
- **bookmarks**: Bookmarks in .nixe/bookmarks.json (#440) (#526)
- **vault**: Import the .obsidian settings into .nixe at start (#441) (#527)
- **git**: Warn when the vault .gitignore lacks the standard entries (#443) (#529)
- **workspace**: Root paths with $Home and $Documents resolve per device (#493) (#533)
- **workspace**: $OneDrive and $iCloud, a choice among several accounts (#494) (#534)
- **settings**: Own location variables per device (#495) (#535)
- **workspace**: A root with an unresolved variable is skipped with a message (#496) (#536)
- **workspace**: Own root names independent of the folder name (#497) (#537)
- **workspace**: Choose a variable when adding a root (#498) (#538)
- **log**: Failed commands go to the log without wrapping Tauri's invoke (#522) (#539)
- **vault**: Update the vault skills from Nixe (#445) (#545)
- **settings**: The settings pages keep a readable width on a wide window (#544) (#546)


## [1.12.1] — 2026-11-23

### Bug Fixes
- The app starts although Tauri's invoke is read-only (#520)


## [1.12.0] — 2026-11-23

### Bug Fixes
- Links do not open from the editor, a click starts editing (#459) (#469)


### Features
- **log**: Frontend errors and failed commands go to the log (#411) (#478)
- **log**: Show log, Copy log and the log level setting (#412) (#481)
- **navigation**: Back and forward return to the position of a link click (#480) (#482)


## [1.11.0] — 2026-11-22

### Bug Fixes
- **git**: Sign in with GitHub (gh) shows no result when gh is already signed in (#407) (#449)
- **settings**: The access token setting in Sync is cramped and hides the GitHub sign-in (#408) (#451)
- The command palette is an ungrouped list and its input is narrow (#413) (#452)
- An empty frame stays after Install and restart (#429) (#454)
- **toolbar**: The toolbar path is off centre and the view mode switch is wide (#447) (#456)


### Features
- **tabs**: Preview tab on a single click, pinned tab on a double click (#416) (#453)


## [1.10.2] — 2026-11-22

### Bug Fixes
- **ci**: The e2e job of the CI never ends (#427) (#433)


## [1.10.0] — 2026-11-21

### Bug Fixes
- Table header columns are narrower than the body in the live preview (#370) (#386)
- Tables and other block widgets have their own background and text size in the live preview (#371) (#387)
- A click on a rendered table does not put the cursor into it (#372) (#388)
- Frontmatter is drawn as a large bold heading in the editor (#379) (#394)
- **sidebar**: The file tree does not fill the height of the sidebar (#384) (#397)


### Documentation
- **roadmap**: Add the milestone M005.1 to the roadmap (#380) (#381)


### Features
- **appearance**: Text size setting for notes with a smaller desktop default (#374) (#389)
- **editor**: Frontmatter as a folded properties block in the live preview (#375) (#390)
- **properties**: Properties panel in the sidebar (#376) (#391)
- **editor**: View mode switch for live preview, source and read-only reading (#377) (#392)
- **editor**: Edit table cells in place in the live preview (#378) (#393)
- **sidebar**: Target icon for Reveal the active note (#382) (#395)
- **sidebar**: Show the file filter field only after a click on a magnifier button (#383) (#396)


## [1.9.0] — 2026-11-21

### Documentation
- ADR 0006 for the terminal and agent panel (#358) (#364)


### Features
- **git**: Sign in to GitHub through the gh CLI, optional GitHub Enterprise (#353) (#355)
- **editor**: No edit mode, the block under the cursor shows its source (#243) (#357)
- **vault**: Watch the whole vault so changes by an agent show up (#363) (#366)
- **terminal**: Bottom panel with xterm.js, toggle command and opt-in setting (#360) (#367)
- **terminal**: Several terminal tabs (#361) (#368)
- **terminal**: Claude and Copilot presets start the CLI in the vault (#362) (#369)


## [1.8.0] — 2026-11-21

### Features
- **compare**: Compare two versions of a note in the main area (#317) (#338)
- **git**: Status header, change list and save box in plain language (#318) (#341)
- **git**: Discard the changes of a note (#319) (#342)
- **settings**: Sync settings for token, automatic sync and author (#320) (#343)
- **git**: Changes since a version picked from a list (#321) (#344)
- **review**: Review a suggestion in the main area (#322) (#345)
- **icon**: Markdown mark with N and fluke as the app icon (#346) (#347)
- **history**: Timeline grouped by day with readable entries (#323) (#348)
- **history**: Compare and restore versions in the main area (#324) (#349)
- **history**: Trash for deleted notes and recently changed notes (#325) (#350)
- **git**: Choose the notes that go into a save (#326) (#351)


### Refactoring
- **ui**: Shared sections, note rows and empty states for the side panels (#316) (#336)


## [1.6.1] — 2026-11-20

### Bug Fixes
- **capture**: Command stubs for mobile builds (#118)
- History panel flickers and loses its selection on every save (#289) (#306)
- Tauri build fails on mismatched clipboard-manager versions (#312) (#311)
- **deps**: Align tauri-plugin-clipboard-manager with the npm package (#309) (#310)


### Documentation
- ADR 0003, Nixe as a vault app with editing and Git sync (#44) (#45)


### Features
- **workspace**: Open several folders in one window (#116) (#292)
- **search**: Search and quick switcher across all folders of the workspace (#117) (#294)
- **capture**: Global shortcut with a capture window (#118)
- **palette**: One input for notes, commands, headings, tags and templates (#239) (#302)
- **panel**: Related notes of the open note (#240) (#303)
- **git**: Every structural operation is one commit that can be undone (#241) (#304)
- **sync**: Merge a sync conflict side by side (#242) (#305)
- **properties**: Fold the properties panel with a summary line (#290) (#307)
- **export**: Export a folder as a static site (#120) (#308)


## [1.6.0] — 2026-11-20

### Bug Fixes
- **tabs**: Check the file of every tab when the focus moves (#283)
- **editor**: Compare opens when the editor text is empty (#247)


### Features
- **editor**: Fold headings and lists (#110) (#257)
- **workspace**: Bookmarks for notes, headings and searches (#111) (#259)
- **editor**: Word count and reading time in the status bar (#112) (#260)
- **vault**: Merge notes and extract a selection into a new note (#113) (#261)
- **appearance**: Themes and CSS snippets (#114) (#262)
- **sidebar**: Header actions for the file tree (#230) (#264)
- **sidebar**: Arrow keys, multi-select and drag to move in the file tree (#231) (#265)
- **shell**: Start page with recent notes and the daily note (#232) (#266)
- **shell**: Separate views from actions in the activity bar (#233) (#267)
- **toolbar**: Path of the note as breadcrumb (#234) (#268)
- **panel**: Tabs for outline and links, and unlinked mentions (#235) (#269)
- **search**: Result count, sorting and collapsible results (#236) (#270)
- **status-bar**: Backlink count of the open note (#237) (#271)
- **shell**: Commands to move the focus between file tree, note and panel (#238) (#272)
- **viewer**: Copy button and language label on code blocks (#245) (#274)
- **viewer**: Open an image in a zoom dialog (#246) (#276)
- **sidebar**: Git status and a name filter in the file tree (#248) (#278)
- **switcher**: Highlighted matches and key hints in the quick switcher (#249) (#279)
- **panel**: Resizable right panel and collapse the outline to a level (#250) (#280)
- **a11y**: Reduced motion and one focus ring (#253) (#282)
- **tabs**: Missing-file state on a tab (#283)
- **editor**: Compare before choosing in the external-change bar (#247)
- **ui**: Shortcuts in menus and helix tooltips (#252) (#288)


### Refactoring
- **ui**: Dialogs, context menu and toast from helix-ui (#251) (#281)
- Templates move to .html files, lint findings fixed (#273)


## [1.5.0] — 2026-11-20

### Bug Fixes
- **shell**: Helix desktop shell is not fully styled, tab bar renders unstyled (#222) (#224)


### Features
- **viewer**: Center the note content like Obsidian (#223) (#226)
- **git**: History of a note with a diff between versions (#105) (#227)
- **git**: Restore an older version of a note (#106) (#228)
- **git**: Show what changed since the last sync (#107) (#254)
- **review**: List branches waiting for review and show their changes per note (#108) (#255)
- **review**: Accept or reject changes per note and hunk and merge the result (#109) (#256)


## [1.4.0] — 2026-11-19

### Bug Fixes
- **deps**: Exempt the helix packages from the minimum release age (#212)


### Features
- **tabs**: HxTabBar and settings and vault health as tabs (#200) (#211)
- **shell**: Activity bar with one active sidebar view (#199) (#218)
- **status-bar**: Always visible with Git, zoom, version and update state (#201) (#219)
- **toolbar**: Slim toolbar for the open note (#202) (#220)


### Refactoring
- **theme**: Adopt the helix tokens and HxTheme (#198) (#209)
- **styles**: CSS as the default, keep styles.scss as the documented exception (#216) (#217)


## [1.3.4] — 2026-11-18

### Bug Fixes
- **index**: Retry the WAL switch while another opener holds the new database (#207)


## [1.3.2] — 2026-11-18

### Bug Fixes
- **deps**: Renovate opens its pull requests against the default branch (#203)


## [1.3.1] — 2026-11-18

### Bug Fixes
- **deps**: 7-day minimum release age (#193)


## [1.3.0] — 2026-11-17

### Bug Fixes
- **ci**: Grant pull-requests: write to the pr-checks job (#191) (#192)
- **updater**: Set the updater public key (#168) (#190)
- **updater**: Align the npm plugin with the crate version (#194) (#195)


### Features
- **git**: Show the vault's Git status and commit with a message (#73) (#169)
- **git**: Store the HTTPS token in the OS keychain (#74) (#171)
- **git**: Pull with rebase and push with a sync command (#75) (#172)
- **git**: Keep both versions on a conflict and mark the note (#76) (#173)
- **git**: Auto-commit and auto-sync on an interval and on focus (#77) (#174)
- **git**: Clone a vault from a URL (#78) (#175)
- **templates**: Insert templates with {{date}}, {{time}} and {{title}} (#79) (#177)
- **daily-notes**: Open today's daily note (#80) (#178)
- **editor**: Paste and drop attachments into the attachment folder (#81) (#179)
- **properties**: Edit properties in the properties panel (#82) (#180)
- **outline**: Outline panel of the open note (#83) (#181)
- **vault**: Open, switch and remember vaults (#84) (#182)
- **editor**: Find and replace in the note (#95) (#183)
- **viewer**: Toggle task checkboxes in the reading view (#96) (#184)
- **workspace**: Tabs and split view (#97) (#185)
- **viewer**: Preview a note when hovering a link (#98) (#186)
- **settings**: Settings page (#99) (#187)
- **settings**: Customizable keyboard shortcuts (#100) (#188)
- **updater**: Auto-update via tauri-plugin-updater (#168) (#176)


## [1.2.0] — 2026-11-16

### Bug Fixes
- **ci**: Add release notes to the GitHub release (#167) (#159)


### Features
- **cli**: Query the vault from the command line (#101) (#161)
- **mcp**: Read-only MCP server for the vault (#102) (#163)
- **cli**: Create notes and append text from the command line (#103) (#164)
- **health**: Vault health view and `nixe check` (#104) (#165)
- **editor**: Toggle the editor from the toolbar (#160) (#166)


## [1.1.0] — 2026-11-16

### Bug Fixes
- **release**: Build the Windows MSI with a numeric pre-release version (#150)
- **release**: Derive the MSI version from any pre-release label
- **release**: Build pre-releases without an MSI


### Documentation
- Update roadmap, README and architecture docs for ADR 0003 (#86) (#141)


### Features
- Render callouts, ==highlights== and %%comments%% (#20) (#136)
- Detect the vault root and resolve [[wikilinks]] to notes (#18) (#135)
- Render ![[embeds]] of notes, headings, blocks and images (#19) (#142)
- **index**: Extract note metadata in the Rust core (#62) (#143)
- **index**: Build the vault index in SQLite with typed properties and full text (#63) (#144)
- **index**: Keep the index current through a vault-wide file watcher (#64) (#145)
- **backlinks**: Backlinks panel with outgoing and unresolved links (#65) (#146)
- **search**: Full-text search panel with tag and path filters (#66) (#147)
- **switcher**: Quick switcher with fuzzy matching over titles and aliases (#67) (#148)
- **release**: SHA256SUMS for the installers (#48) (#140)
- **editor**: Edit the open note in CodeMirror 6 with styled Markdown and save to disk (#68) (#154)
- **vault**: Create, rename and delete notes and folders (#69) (#155)
- **vault**: Rewrite wikilinks in referring notes on rename or move (#70) (#156)
- **editor**: Wikilink and tag autocomplete (#71) (#157)
- **commands**: Command registry and command palette (#72) (#158)


## [1.0.7] — 2026-11-15

### Bug Fixes
- Team ID, spike commands in release builds and signing env handling (#129) (#130)


### Documentation
- **adr**: Record the iOS go/no-go and the Git strategy (#61) (#127)


## [1.0.5] — 2026-11-01

### Documentation
- Spec 0001, roadmap and plugin system spec for the AI knowledge base (#33)
- Drop the Obsidian rewrite, keep Nixe a lean viewer (#9)


## [1.0.0] — 2026-09-28


