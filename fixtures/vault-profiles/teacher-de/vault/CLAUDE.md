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

## Unterrichtsbereich

Der Unterrichtsbereich sammelt das Material einer Lehrkraft für Einheiten, Stunden, Arbeitsblätter und Klassenarbeiten. Er ist der Ordner der Rolle `teaching` zusammen mit den Notizen in `assessments`, `curricula` und `classes`.

Die folgenden Regeln gelten nur im Unterrichtsbereich; andere Notizen folgen dem Rest dieser Datei.

- Lies vor jeder Aufgabe die Profildatei (`files.teacher-profile`); Niveau, Länge und Aufgabenformate richten sich danach. Fehlende Angaben: nachfragen und ins Profil eintragen.
- Ordner nur über die Rollen der `.nixe/config.json`: `<teaching>/<Fach>/<Jahrgang>/<Einheit>/` mit dem Ordner `sources` darin, Klassenarbeiten in `assessments`, Lehrpläne in `curricula`, ein Log je Lerngruppe in `classes`.
- Material beruht auf den Transkriptionen im Quellenordner. Ergänzungen werden mit `> [!info] Ergänzung (nicht aus den Quellen)` markiert; nichts erfinden.
- Keine Namen, Noten oder Diagnosen von Schülerinnen und Schülern in einer Notiz; eine Lerngruppe nur als Gruppe beschreiben. Einen Scan mit Schülerarbeiten oder einer Klassenliste nicht transkribieren.
- Eine Schulbuchseite wird zitiert (Buch, Seite), in Ausgeteiltem nicht abgedruckt. Ein Blatt für Schüler und seine Lösung sind zwei Notizen.
- Nie eine Notiz löschen oder überschreiben; abgelegte Originale nie ändern.

| Befehl | Zweck |
| --- | --- |
| `/vault-inbox` | Import des Inbox-Ordners vorschlagen, freigegebenes transkribieren und ablegen |
| `/teach-summary <Einheit oder Thema>` | Sachanalyse eines Themas |
