# Vault

<!-- vault-core:start -->
## Vault core rules

- Read the folder roles in `.nixe/config.json` (`folders`; `pwsh .claude/skills/vault-inbox/scripts/Get-VaultRoles.ps1`) and file notes only into a folder with a role. A note that fits no role stays in the inbox, with a reason.
- Write notes in the vault's `language` (a note's `lang` wins); frontmatter keys stay English.
- Never delete or overwrite a note; append, or ask.
- Use plain Markdown and `[[wikilinks]]`; no feature that only one editor offers.
- Do not commit: the user (or the Git sync of the app) commits.
- Skills and this block are updated with `/vault-setup update`; write your own rules below, in "Vault-specific rules".
<!-- vault-core:end -->

## Vault-specific rules

## PARA-Vault

Die Notizen sind nach PARA geordnet: Projekte (mit Ende), Bereiche (laufend), Ressourcen (Nachschlagewerk), Archiv (abgeschlossen).

- Neues Material landet im Posteingang; `/vault-inbox` schlägt Ziele nach den Rollen vor und legt Freigegebenes ab.
- Eine Notiz gehört zu einem Projekt oder Bereich; alles Weitere mit `[[Wikilinks]]` verknüpfen.
- Abgeschlossene Projekte wandern ins Archiv und werden nie gelöscht.

| Befehl | Zweck |
| --- | --- |
| `/vault-inbox` | Import des Posteingangs vorschlagen, Freigegebenes ablegen |
| `/vault-clip <url>` | Seite ausschneiden |
| `/vault-summarize <Quelle>` | strukturierte Zusammenfassung |
| `/vault-meeting` | Besprechungsnotiz mit Aufgaben |
| `/vault-decision` | Entscheidungsprotokoll |
| `/vault-weekly-review` | Wochenrückblick |
| `/vault-recipe <Quelle>` | Rezeptnotiz (braucht die Rolle `recipes`) |
| `/vault-setup role <Name> <Pfad> [Beschreibung]` | Ordnerrolle setzen |

## Schulbereich

Der Schulbereich sammelt das Unterrichtsmaterial einer Schülerin oder eines Schülers und macht daraus Lernmaterial: Zusammenfassungen, Zeitstrahlen, Übungsaufgaben, Karteikarten und Probeklausuren. Er ist der Ordner der Rolle `subjects`, zusammen mit den Klausurnotizen in `exams`; in einem reinen Schul-Vault kann das der ganze Vault sein.

Die folgenden Regeln gelten nur im Schulbereich; für alle anderen Notizen gilt der Rest dieser Datei.

- Vor jeder Arbeit die Profildatei (`files.school-profile`) lesen; Niveau, Umfang und Aufgabenformate richten sich nach Klasse und Schulform. Fehlende Angaben: nachfragen und im Profil ergänzen.
- Ordner nur über die Rollen der `.nixe/config.json`: `<subjects>/<Fach>/<Thema>/` mit dem Ordner `sources` darin, Klausuren in `exams`.
- Lernmaterial stützt sich auf die Transkriptionen im Quellenordner. Ergänzungen stehen in `> [!info] Ergänzung (nicht aus dem Unterricht)`; nichts erfinden.
- Wortgetreu transkribieren, Seitenangabe je Foto; `[unleserlich]` und `[?]` markieren, nie raten. Abgelegte Originale nie löschen oder ändern (nur `/vault-inbox` konvertiert und verschiebt Dateien der Inbox, nach deiner Freigabe), Notizen nie überschreiben.
- Lösungen im eingeklappten Callout (`> [!success]- Lösung`), Formeln als LaTeX, Diagramme als Mermaid.

| Befehl | Zweck |
| --- | --- |
| `/vault-inbox` | Import der Inbox vorschlagen, Freigegebenes transkribieren und ablegen |
| `/school-summary <Thema>` | Zusammenfassung eines Themas |
| `/school-timeline <Thema>` | Zeitstrahl eines Themas |
| `/school-exercises <Thema>` | Übungsaufgaben mit Lösungen |
| `/school-flashcards <Thema>` | Karteikarten für das Spaced-Repetition-Plugin |
| `/school-exam <Fach> <Datum> <Themen>` | Klausurnotiz mit Lernplan und Probeklausur |
