# Spike: can the textbooks of the publisher apps be a source for the teach skills?

Issue #1082 (Feature #1072). Read on 2026-12-06. No code, no tool change.

> **Not legal advice.** The legal part is a reading of the published terms and of the statute by a non-lawyer. It lists at the end what a lawyer or the publisher must confirm. The terms change; each source below has the date it was read.

## Question

A teacher has the school textbooks in the apps of the publishers (Westermann BiBox, Klett Lernen, Cornelsen), often with an offline copy. The teach skills (`vault-inbox`, `teach-lesson`, `teach-exam`) take textbook content today only from pages the teacher scans or photographs into the inbox (#1076). lehrer-tools/lehrer-agent reads, and partly decrypts, the offline data of such apps. May the teach skills do something like it?

## Short answer

- Reading or decrypting the offline data of an app: **not allowed by the terms of Klett and Cornelsen** (both ban reverse engineering, extraction, or circumvention of protection; BiBox is silent, which is not a permission), and very likely a circumvention under § 95a UrhG. Described as found, not recommended, not built.
- Page content sent to a model provider: **not allowed by Klett** (AI and TDM clauses), **unclear for BiBox and Cornelsen** (no clause found, or only a summary of one, and the licenses are "own teaching use").
- Allowed ways exist only where the publisher gives them: print and copy-template functions of the apps, and the teacher's own screenshots or scans for the own teaching use. These are what `vault-inbox` already takes.

**Recommendation: stay with scans only** (the decision of #1072 stays), and add the optional step "ask the publishers" as a separate, human-led action. No export path of an app is supported in `vault-inbox`, because none is shown to exist that the terms allow and that delivers text (see the ratings).

## Sources and what they say

### Klett (Klett Lernen, eBook pro, Digitaler Unterrichtsassistent)

Read 2026-12-06:

- Nutzungsbedingungen für digitale Inhalte und Online-Dienste, version "ab 16.04.2025": <https://www.klett.de/inhalt/sixcms/media.php/225/20250416_Klett_Nutzungsbedingungen.pdf>
- Zusätzliche Nutzungsbedingungen eBook, eBook pro, Digitaler Unterrichtsassistent, eCourse, "Stand 16.04.2025": <https://www.klett.de/inhalt/sixcms/media.php/225/20250416_Klett_Nutzungsbedingungen_ebook_dua_ecourse.pdf>

| Point | What the terms say |
|---|---|
| License | Personal single license, Klassen- or Kollegiumslizenz (up to 30 codes for the Unterrichtsassistent); eBook 17 months, eBook pro 14 months (eBook terms 3, 4, 5.3). Right of use "für den privaten und schulinternen Gebrauch" (C/D 3). |
| Offline | Download or streaming and a free app are part of the product (eBook terms 1.2). |
| Copying | C 2.6: "Das bestimmungsgemäße Ausdrucken ... sowie das Anfertigen von Kopien dieser Materialien sind im Rahmen der gesetzlichen Vorschriften gestattet." D 3: copy and store "nur zum privaten und schulinternen Gebrauch". |
| Extraction | C 2.4: no translating, editing, decompiling, reverse engineering or disassembling; "Das Herauslösen, Kopieren und Weitergeben von Daten jeder Art ist ebenfalls untersagt" (rights under § 69e UrhG unaffected). |
| Copy templates | C 2.8: may be reproduced for teaching at schools; no sublicense. |
| Text and data mining | Online services: "nicht für Text- und Data-Mining verwendet werden; eine solche Nutzung wird gemäß § 44b UrhG ausdrücklich vorbehalten". Whether this clause (it is in the online-services part) also covers the offline eBook is unclear. |
| AI | The same list bans use "zur Entwicklung, zum Training und/oder zur Anreicherung von KI-Systemen". Scraping and crawling of the online services are banned. |
| Passing on | Access data and licenses are personal; a pass-on to third parties is not allowed (B, C). |

### Westermann BiBox

Read 2026-12-06; the pages carry no date (the linked AGB PDF is named `AGB_WBV_2026-06.pdf`, not opened). Only the Grundschule license page was read; the Gymnasium and other BiBox pages may differ.

- Lizenzbedingungen: <https://www.bibox.schule/grundschule/preise-lizenzen/lizenzbedingungen/>
- Service: <https://www.bibox.schule/grundschule/service/>
- AGB Westermann Bildungsmedien: <https://www.westermann.de/allgemeine-geschaeftsbedingungen-bildungshaus-schulbuchverlage/>

| Point | What the terms say |
|---|---|
| License | Einzel- or Kollegiumslizenz, one registered account per teacher, online and installed version (Windows, macOS, iOS, Android). "Die Nutzung der in BiBox enthaltenen Materialien ist für den eigenen Unterrichtsgebrauch zulässig." |
| Offline | The installed version works offline after a first online registration and book download. |
| Copying | "Für Kopien (Text oder Bild) aus dem enthaltenen hochaufgelösten Digitalen Schulbuch beachten Sie bitte die üblichen Regeln für Kopien aus Schulbüchern" (refers to schulbuchkopie.de, not read). AGB 10.1 (copies only for private, non-commercial use) is worded for the website. |
| Passing on | AGB 8.3: group of persons and pass-on of content follow the product description; schools may give access only to their employed teachers. |
| Circumvention | Not stated. |
| Text and data mining | Not stated (no reservation found in the pages read). |
| AI | Not stated for the use of the content by the teacher; the BiBox has own AI services whose terms were not read. |
| Export functions | No PDF, Word or image export and no print function found on the pages read; the FAQ and tutorials were not read. |

### Cornelsen (Unterrichtsmanager, E-Books, Cornelsen Lernen / Offline Lernen)

Read 2026-12-06:

- AGB, "Stand: 16. November 2026": <https://www.cornelsen.de/agb> (the first part verbatim, the tail only as a summary of the fetch tool)
- Unterrichtsmanager: <https://www.cornelsen.de/digital/unterrichtsmanager>
- The offline guide PDF and the 2018 AGB PDF could not be extracted and are not used.

| Point | What the terms say |
|---|---|
| License | AGB 7(2): use "für den eigenen Gebrauch"; a school order extends it to the school, a personal license does not (7(4)). Einzellizenz for one teacher, Kollegiumslizenz for 30. |
| Offline | The Unterrichtsmanager page says "online oder offline"; the details are in the offline guide, which was not readable. |
| Copying | 7(5): "Eine digitale Speicherung und Weitergabe von diesen Produkten ist aus urheberrechtlichen Gründen nicht gestattet." Worksheets and copy templates may be copied and passed on for teaching. |
| Circumvention | 7(7): no bypassing or switching off of "Verschlüsselungs-, Sicherheits- oder Authentifizierungsmechanismen". |
| § 60a | 7(3): beyond what the law allows, no transfer or storage in networks such as school intranets without consent. |
| Text and data mining | Summary only, to be confirmed: the publisher reserves it under § 44b UrhG (9(7)). |
| AI | Summary only: § 10 covers the platform Cornelsen.ai; use of publisher content in outputs is limited to the permitted purpose, mainly the own teaching. |
| Export functions | Only the results of the KI-Chat (beta) can be copied or downloaded; no PDF or Word export of textbook pages found. |

## The statute

Read on gesetze-im-internet.de (page "zuletzt geändert durch Art. 2 G v. 26.5.2026"): <https://www.gesetze-im-internet.de/urhg/BJNR012730965.html>.

- **§ 95a (1)**: effective technical measures (access control, encryption, copy control) may not be circumvented without the consent of the rightsholder if the actor knows or must know that it enables access or use. **§ 95a (3)** bans making and distributing tools for it. A tool that decrypts the offline data of an app is such a tool, and publishing or shipping it in a skill would fall under (3), not only the single use under (1). Whether the offline format of each app is an effective measure is a technical question this spike did not test.
- **§ 95b**: the rightsholder must give the beneficiaries of certain exceptions the means to use them; § 60a is on the list (Nr. 8), but (3) limits it to digital use under the responsibility of an educational institution under a § 19a contract. The remedy is a claim against the publisher, not a right to circumvent.
- **§ 60a (1)**: up to 15 % of a published work for non-commercial illustration of teaching; **(2)**: figures and short works in full. **(3) Nr. 2** excludes works "das ausschließlich für den Unterricht an Schulen geeignet, bestimmt und entsprechend gekennzeichnet ist" from copying (without the publisher's consent): school textbooks are the main case. So § 60a does not cover copying a textbook beyond the license, and not its decryption.
- **§ 44b**: text and data mining of lawfully accessible works is allowed unless the rightsholder reserved it; for works accessible online the reservation must be machine-readable (3). Klett and, per summary, Cornelsen state a reservation in their terms. Whether a teacher's skill that sends pages to a model counts as text and data mining, or as an ordinary copy, is not settled by the sources read. **§ 60d** (research) does not apply to teaching.
- **§ 53**: private copies by a natural person are allowed, but not for gainful purposes, and § 95a still bars circumvention for them.

## What leaves the machine

The teach skills run in an agent (Claude Code or the Claude app through Nixe). Page content of a licensed book that the skill reads is sent to the model provider. The terms read:

- Klett: bans use of the content for AI systems, "insbesondere generative"; the reading is that it targets training and enrichment, but it also bans text and data mining. Sending pages to a model is at least **unclear, and likely not allowed** for the online content.
- Cornelsen: the AGB tie publisher content in AI outputs to the own teaching (summary). **Unclear.**
- BiBox: no clause found. **Unclear**; the "eigener Unterrichtsgebrauch" limit stands.

This applies already to the scans of today: a scanned page is still content of the book. The scan path is therefore also not free of this question; it is only free of the circumvention question. A teacher who sends a few pages for the own lesson prep stands on § 60a and the own-use terms, which the publisher can read differently. This is the first point for the publishers.

## Ways to the content, rated

Rating: **allowed** (by the terms read), **unclear**, **not allowed**.

| Way | Klett | BiBox | Cornelsen |
|---|---|---|---|
| Print function of the app, scan of the printout | allowed (C 2.6, "im Rahmen der gesetzlichen Vorschriften") | unclear (no print function found; "übliche Regeln für Kopien aus Schulbüchern") | unclear (no print function found) |
| Copy templates and worksheets as PDF or Word that the publisher offers | allowed (C 2.8, for teaching, no sublicense) | unclear (not covered by the pages read) | allowed (7(5), copy and pass on for teaching) |
| Copy function of the app (text selection, copy and paste) | unclear | unclear | unclear (7(5) bans digital storage) |
| Screenshot of the screen by the teacher, then the inbox | unclear (C 2.4 bans "Herauslösen" of data; a screenshot is not a read of the data, but the terms do not say) | unclear | unclear (7(5) digital storage) |
| Photo of the printed book, scan of the printed book | allowed as a copy for the own teaching in the limits of § 60a and § 53, not a question of the app | same | same |
| Publisher API | none found | none found | none found |
| Reading or decrypting the offline data (lehrer-agent style) | **not allowed** (C 2.4; § 95a) | **unclear in the terms, very likely § 95a** | **not allowed** (7(7); § 95a) |
| Sending pages to a model provider | not allowed or unclear (AI and TDM clauses) | unclear | unclear |

Screenshots are the weak spot of the "allowed" column: no terms read forbid them, none allow them, and the page content still goes to a model provider. They are what `vault-inbox` takes today.

## Found, not recommended, not built

Tools that read or decrypt the offline data of the publisher apps (as in lehrer-tools/lehrer-agent, which also has no license, so nothing of it is copied) circumvent a technical protection or reverse engineer an app. The terms of Klett and Cornelsen forbid it, and § 95a UrhG probably does; § 60a is no exception to § 95a and does not cover the textbooks it excludes. Nixe does not build, ship or recommend them. They were not run against real books.

## Recommendation

**Stay with scans only.** The decision of #1072 stays. Reasons: no way found is both allowed by the terms and better than a scan; the tempting way (offline data) is the one that circumvents; and the question that is left (page content to a model provider) is one a build of the app paths would not answer.

Follow-ups, none of them needed to start the teach skills:

1. A short note in the shared reference of the `teach` skills (in the PBI that writes it): scanned pages are for the own lesson prep, the teacher checks the terms of the own license, copy templates marked for copying are the best source. No PBI of its own.
2. Optional, the owner's call: ask Westermann, Klett and Cornelsen in writing whether sending pages of licensed books to an AI service for the own lesson prep is covered, and whether an export or an interface for teachers exists. Only if a publisher agrees would a PBI "support the export path of app X in `vault-inbox`" make sense.

## A lawyer or the publisher must confirm

- Whether the offline data of each app is an effective technical measure under § 95a (2).
- Whether a teacher's screenshot or print for the own preparation is covered by the license and § 60a (3) Nr. 2, and whether the "übliche Regeln für Kopien aus Schulbüchern" (schulbuchkopie.de, not read) allow it for digital books.
- Whether sending page content to a model provider is a copy for teaching, text and data mining (§ 44b), or an AI use banned by the terms; whether it matters that the provider does not train on it.
- The unread parts: BiBox FAQ, tutorials, Gymnasium license page, schulbuchkopie.de, Cornelsen offline guide and E-Book terms, the verbatim § 9(7) and § 10 of the Cornelsen AGB, the Klett app terms.
- Whether the Klett reservation in the online-services part also binds the offline eBook.
