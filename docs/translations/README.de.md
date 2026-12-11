<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>Die Desktop-Datenbank-Werkbank; eine Open-Source-Anwendung im Geiste von Microsoft Access.</strong><br>
Erstellen Sie Tabellen, Abfragen, Formulare und Berichte in einer einzigen Datei, die eine ganz normale SQLite-Datenbank bleibt.<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="Lizenz: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="geschrieben in TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="läuft unter Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="kein Konto, keine Telemetrie" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="neueste Version" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Website</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">Download</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">UI-Mockups</a></p>

<img src="../images/screenshot.png" alt="Startmenü-Formular einer BaseCraft-Beispieldatenbank mit Schaltflächen und Umsatzdiagramm" width="900">

</div>

BaseCraft bringt die Access-Art, kleine Datenanwendungen zu bauen, zurück – Tabellen, Abfragen, Formulare, Berichte, Makros und Code – mit moderner Oberfläche und ohne Bindung an Windows. Alles, was eine Datenbank enthält, liegt in **einer einzigen Datei**, einer gewöhnlichen SQLite-Datenbank, die sich mit jedem SQLite-Werkzeug weiterhin öffnen lässt.

> **Status: frühe Entwicklung.** Die Stufen A bis F sind in der Vorschauversion 0.9.4 abgeschlossen, Access-Import eingeschlossen. Bis 1.0 sind inkompatible Änderungen zu erwarten.

## Screenshots

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="Formular mit Unterformular" width="440"><br><sub>Formular mit Unterformular</sub></td><td align="center"><img src="../images/report-preview.png" alt="Berichtsvorschau mit Gruppierung und Zwischensummen" width="440"><br><sub>Berichtsvorschau mit Gruppierung und Zwischensummen</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="Berichtsentwurf und Eigenschaftenblatt" width="440"><br><sub>Berichtsentwurf und Eigenschaftenblatt</sub></td><td align="center"><img src="../images/query-design.png" alt="Abfrageentwurf" width="440"><br><sub>Abfrageentwurf</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="Beziehungen" width="440"><br><sub>Beziehungen</sub></td><td align="center"><img src="../images/datasheet.png" alt="Datenblatt, sortiert und gefiltert" width="440"><br><sub>Datenblatt, sortiert und gefiltert</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="Makro-Designer und Aktionskatalog" width="440"><br><sub>Makro-Designer und Aktionskatalog</sub></td></tr>
</table>

## Warum

Wer strukturierte Daten am Desktop verwaltet, landet meist bei:

- **Excel**, das weder für formularbasierte Dateneingabe noch für verknüpfte Daten gemacht ist;
- **Access**, das die Aufgabe erfüllt, aber nur unter Windows läuft und bei Freigabe über ein Netzwerk zu Dateibeschädigungen neigt.

Das Ziel: Ein versierter Excel-Anwender baut ohne Programmierung an einem Nachmittag eine kleine Dateneingabe-Anwendung – verknüpfte Tabellen, ein Eingabeformular, eine gefilterte Abfrage, ein gedruckter PDF-Bericht – und schickt sie einem Kollegen.

## Prinzipien

- **Vertraut.** Dieselben Objektfamilien und Konzepte wie in Access: Entwurfsansicht und Ausführungsansicht für jedes Objekt, QBE-Abfrageraster, Datenblatt, Eigenschaftenblätter.
- **Ihre Daten gehören Ihnen.** Eine `.basecraft`-Datei ist eine gewöhnliche SQLite-Datenbank. Benutzertabellen sind echte SQLite-Tabellen mit den von Ihnen gewählten Namen; BaseCraft legt niemals eigene Funktionen oder Sortierfolgen im Schema ab.
- **Standardmäßig sicher.** Kein Datenverlust nach einem Absturz; Code und Makros einer erhaltenen Datei werden erst ausgeführt, wenn Sie es erlauben.
- **Für den Einzelgebrauch nichts zu installieren.** Kein Server, kein Python, keine zusätzliche Laufzeitumgebung.
- **Mehrsprachig.** Oberfläche in 11 Sprachen (Englisch, Französisch, Spanisch, Deutsch, Italienisch, Portugiesisch, Niederländisch, Polnisch, Japanisch, Chinesisch, Koreanisch), jede weitere über eine Sprachdatei (siehe [docs/translating.md](../translating.md)); Ausdrücke werden auf Französisch oder Englisch angezeigt.

## Was heute funktioniert

- `.basecraft`-Dateien erstellen und öffnen, mit versioniertem Format und Migrationen
- Schreibsperre mit Heartbeat; ein zweiter Rechner öffnet die Datei schreibgeschützt
- Erkennung von Netzwerkfreigaben und synchronisierten Ordnern (OneDrive, Dropbox …)
- Tabellen: Entwurfsansicht (Feldtypen, Schlüssel, Indizes über mehrere Felder, Tabellengültigkeitsregel, verlustfreie Änderungen), Registerkarte „Tabellenfelder“ im Datenblatt
- Datenblatt: Eingabe, Sortierung, Filter, Suchen, Löschen, Speichern pro Zeile
- Feldeigenschaften: Format, Standardwert, Gültigkeitsregel und Gültigkeitsmeldung, Eingabeformat, Nachschlagefelder
- Beziehungsfenster mit referenzieller Integrität und Weitergaben; Ausdrucks-Generator
- Ausdrucksmodul mit Access-Semantik (Parser, Auswerter, SQLite-Generator, Domänenfunktionen DLookup, DCount, DSum…)
- Abfragen: QBE-Raster und SQL-Ansicht, Auswahl-, Gruppierungs-, Parameter- und Aktionsabfragen
- Formulare: Entwurfsansicht, Eigenschaftenblatt, Steuerelemente, Einzelformular, Endlosformular, Datenblatt, Haupt-/Unterformulare, AutoFormular
- Berichte: Bereichsentwurf, Gruppierung und Summen, Seitenansicht, PDF-Export und Druck, AutoBericht; Steuerelementnamen in Ausdrücken, Laufende Summe, Duplikate ausblenden, Filter, Sortierung, Seitenkopf-Regeln und die Ereignisse Bei Seite, Beim Zurückgehen und Bei Fehler wie in Access (siehe [Reports](../reports.md))
- Import: Textdateien (getrennt und mit fester Breite) und Excel; Export: Textdateien, Excel, XML, PDF, Word-RTF, HTML, dBASE, Seriendruck in Word, ODBC-Datenbank und ein Objekt nach Access; Gespeicherte Importe und Gespeicherte Exporte; Ausschneiden, Kopieren und Einfügen von Objekten
- Verknüpfte Tabellen: Tabellen einer anderen BaseCraft-Datei oder einer SQLite-Datei verknüpfen, Verknüpfte-Tabellen-Manager
- Verknüpfte Textdateien (CSV, getrennt, feste Breite) und Excel-Tabellenblätter (`.xlsx`): schreibgeschützt, aktualisiert, wenn sich die Datei ändert (siehe [docs/linked-files.md](../linked-files.md))
- Export nach Access: Datei › Speichern unter › Access-Datenbank (`.accdb`) schreibt Tabellen, Daten, Beziehungen, Abfragen, Formulare, Berichte, Makros und VBA-Code. Nötig ist Windows mit Microsoft Access; andere Systeme schreiben einen Ordner, der dort fertiggestellt wird
- Im Webbrowser (experimentell): Formulare und Berichte in Chrome oder Edge nutzen, bereitgestellt vom eigenen PC (Datei › Im Netzwerk bereitstellen) oder von einem Server mit Docker oder Node.js (siehe [docs/web.md](../web.md))
- Befehlszeile: `basecraft-cli` erstellt und ändert Datenbanken aus einem JSON-Skript, für Skripte und KI-Agenten (siehe [docs/command-line.md](../command-line.md), auf Englisch)
- Speichern unter, Komprimieren und Reparieren; Dateizuordnung für `.basecraft`
- Menüband, Navigationsbereich, Registerkarten, helle und dunkle Designs
- Datei › Optionen: Einstellungen für den Arbeitsplatz (Bestätigungen, zuletzt verwendete Datenbanken, letzte Datenbank beim Start, Standardordner) und Datenbankoptionen (Menüs, Kontextmenüs, Sondertasten, Statusleiste, Registerkarten, Komprimieren beim Schließen), außerdem Eingabe- und Pfeiltasten, Gitternetzlinien, Breite und Schriftart der Datenblätter, vierstellige Jahreszahlen und Standardwerte für Suchen, Standardwerte der Objekt-Designer (Typ und Größe neuer Felder, AutoIndex, AutoJoin, Designer-Schriftarten, Auswahlverhalten) und Standardseitenränder beim Drucken, die automatische Namenskorrektur (Nachverfolgen, Durchführen und Protokollieren von Umbenennungen) und die Optionen zur Aktualisierung von Eigenschaften

## Roadmap

| Stufe | Inhalt |
|---|---|
| **A — Excel ersetzen** ✅ | Tabellen, Beziehungen und Ausdrücke, Abfragen (QBE + SQL), Formulare, Berichte mit PDF-Export, CSV-/Excel-Import und -Export, Installationsprogramme |
| **B — Automatisieren und verteilen** ✅ | Ereignisse, Makros, AutoExec, Laufzeitmodus (`.basecraftr`: eine Datenbank ohne Entwurfszugriff ausführen) |
| **C — Zusammenarbeiten** ✅ | Verknüpfte Tabellen für PostgreSQL, SQL Server, SQLite und Access; geteilte Datenbank und gemeinsame Datendatei mit optimistischem Sperren; Pass-Through-Abfragen; Migrationsassistent für einen Server |
| **D — Python** ✅ | Python-Code (Pyodide) anstelle von VBA, mit BaseCraft-Objekten: Module, Direktbereich, Ereignisse, Python-Funktionen in Ausdrücken, Makros in Python konvertieren |
| **E — Access-Import** ✅ | Tabellen, Daten, Beziehungen, Abfragen, Formulare, Berichte und Makros aus `.mdb` / `.accdb`, verknüpfte Tabellen neu verknüpft, VBA in Python umgewandelt (was sich nicht umwandeln lässt, wird mit TODO markiert), mit einem Importbericht; alles wird aus der Datei selbst gelesen, unter Windows, macOS und Linux (ein geschütztes VBA-Projekt wird nicht gelesen); Microsoft Access (Windows) oder ein damit erstellter Exportordner kann weiterhin verwendet werden |
| **F — Letzte Formular- und Berichtsfunktionen** ✅ | Aktivierreihenfolge, Designs, Bilder, Diagramme (ECharts) |
| **G — Ausführung im Browser** (experimentell, 0.9.0) | Formulare und Berichte im Webbrowser nutzen (ohne Entwurf), mit PostgreSQL- oder SQL-Server-Back-End, Konten und Rechten |

Nicht geplant: VBA ausführen (es wird beim Import in Python übersetzt), gleichzeitiger Entwurf durch mehrere Personen, Entwurf im Webbrowser, eine Mobilversion.

## Download

BaseCraft ist kostenlos und Open Source ([AGPL-3.0](../../LICENSE)). Vorschau-Builds für Windows, macOS und Linux finden Sie auf der [Releases-Seite](https://github.com/gdsolutions-dev/BaseCraft/releases). Es sind frühe Vorschauversionen: Sichern Sie wichtige Daten.

- **Windows:** `BaseCraft-x.y.z-win-x64.exe` (Installationsprogramm) oder `.zip` (portabel). Die Builds sind von SARL IN SET signiert. Da das Zertifikat neu ist, kann Windows SmartScreen noch eine Weile warnen: Wählen Sie *Weitere Informationen* und dann *Trotzdem ausführen*.
- **macOS (Apple Silicon):** `BaseCraft-x.y.z-mac-arm64.dmg` oder `.zip`, von Apple signiert und notarisiert. macOS öffnet sie ohne Warnung (auf einem Mac mit Version 0.8.0 geprüft).
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (ausführbar machen, dann starten) oder `.tar.gz`. Auch für ARM64: `-linux-arm64.deb`, `-linux-arm64.AppImage` und `-linux-arm64.tar.gz`. **Noch nicht auf einem ARM-Rechner getestet:** Bitte melden Sie Probleme in den Issues.

### Laufzeitmodus: `.basecraftr`-Dateien

Wie die `.accdr`-Datei von Access wird eine Datenbank, die mit der Erweiterung **`.basecraftr`** gespeichert ist, in BaseCraft im **Laufzeitmodus** geöffnet: keine Entwurfsansicht, keine Entwurfswerkzeuge, kein Access-Import, der Ausführungsmodus ist immer aktiv, und die Startoptionen lassen sich nicht mit der Umschalttaste umgehen. Es ist dasselbe Dateiformat wie bei `.basecraft` (eine gewöhnliche SQLite-Datenbank); BaseCraft ist daher das Einzige, was Ihre Benutzer installieren müssen. BaseCraft ist kostenlos.

1. **Bereiten Sie die Datenbank vor** in BaseCraft, unter Datei › Optionen › Aktuelle Datenbank: Legen Sie den **Anwendungstitel** fest, wählen Sie unter **Formular anzeigen** das Formular, das beim Öffnen erscheint, und deaktivieren Sie **Navigationsbereich anzeigen**, wenn die Benutzer in Ihren Formularen bleiben sollen. Ein Makro namens `AutoExec` wird bei jedem Öffnen nach dem Startformular ausgeführt.
2. **Testen Sie die Vorschau:** Aktivieren Sie **Im Ausführungsmodus öffnen**, schließen Sie die Datenbank und öffnen Sie sie erneut. Halten Sie beim Öffnen die Umschalttaste gedrückt, um die Startoptionen zu umgehen.
3. **Speichern Sie sie für die Laufzeit:** Datei › **Für Runtime speichern (.basecraftr)**. BaseCraft schreibt eine geprüfte Kopie und lässt Ihre eigene Datenbank geöffnet; behalten Sie Ihre `.basecraft`-Datei für den Entwurf.
4. **Geben Sie die `.basecraftr`-Datei** an die Benutzer weiter, die BaseCraft von der [Releases-Seite](https://github.com/gdsolutions-dev/BaseCraft/releases) installieren. Ein Doppelklick öffnet sie im Laufzeitmodus (BaseCraft registriert `.basecraftr`; unter Linux deklariert es `application/x-basecraft-runtime`).
5. **Makros und Aktionsabfragen:** Jeder Benutzer klickt einmal auf **Inhalt aktivieren**, oder ein Administrator stuft den Ordner als vertrauenswürdig ein (siehe unten).
6. **Mehrere Benutzer:** Teilen Sie die Datenbank mit **Datenbank teilen** und legen Sie die Datendatei und das Front-End auf einer Freigabe ab. Speichern Sie das Front-End für die Laufzeit; BaseCraft öffnet ein `.basecraftr`-Front-End auf einer Freigabe aus einer lokalen Kopie; ersetzen Sie das Front-End auf der Freigabe, und jeder Arbeitsplatz übernimmt die neue Version beim nächsten Öffnen.
7. **Nach einem Update von BaseCraft:** Öffnen Sie die `.basecraft`-Datei einmal, um sie zu aktualisieren, und speichern Sie sie dann erneut für die Laufzeit. Eine `.basecraftr`-Datenbank aktualisiert das Format nie und wird abgelehnt, wenn sie dies benötigt.

Der Laufzeitmodus verhindert Entwurfsänderungen; die Daten schützt er nicht. Eine `.basecraftr`-Datei bleibt eine gewöhnliche SQLite-Datenbank, und sofern die Datenbank ihn nicht ausblendet, listet der Navigationsbereich alle Objekte auf. In Access benennen Sie `.accdb` in `.accdr` um; in BaseCraft verwenden Sie Datei › Für Laufzeit speichern, was eine geprüfte Kopie schreibt (`VACUUM INTO`) und Ihre `.basecraft`-Datei für den Entwurf geöffnet lässt.


### Makros, Aktionsabfragen und vertrauenswürdige Ordner

Aktionsabfragen, Python und die Makroaktionen, die schreiben oder die Datenbank verlassen (SetValue, RunSQL, RunCode, SetWarnings, Echo, Importe und Exporte, Mail, Drucken, Öffnen eines Moduls sowie Kopieren, Löschen, Umbenennen oder Speichern von Objekten), sind in einer geöffneten Datenbank blockiert, bis Sie in der Sicherheitsleiste auf **Inhalt aktivieren** (« Activer le contenu ») klicken oder die Datei in einem von einem Administrator genehmigten Ordner liegt. Wie in Access läuft ein Makro, das nur sichere Aktionen enthält (Formular oder Bericht öffnen, Meldungsfeld, Filter, temporäre Variablen…), sofort, AutoExec eingeschlossen. Vor 0.3 erstellte Datenbanken mit gespeicherten Aktionsabfragen fragen einmal nach.

Administratoren führen vertrauenswürdige Ordner in einer Systemdatei auf, die BaseCraft nur liest:

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Legen Sie den Ordner, der diese Datei enthält, so an, dass nur Administratoren Schreibrechte haben, sonst könnte jeder Benutzer seinen eigenen Ordnern vertrauen.

### Hinweis auf neue Versionen

BaseCraft nimmt von sich aus nie Verbindung zum Netzwerk auf. Beim ersten Start fragt es einmal und unverbindlich, ob Sie benachrichtigt werden möchten, wenn eine neue Version erscheint. Die Antwort ist Nein, bis Sie Ja sagen; Sie können sie unter Datei › Optionen › Allgemein › Neue Versionen ändern, wo sich auch **Jetzt prüfen** befindet. Ist der Hinweis aktiv, ruft BaseCraft bei GitHub die öffentliche Liste der Versionen dieses Repositorys ab (`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`), höchstens einmal täglich, aus dem Hauptprozess: kein Cookie, keine Kennung, ein allgemeiner `User-Agent`, höchstens 10 Sekunden und 1 MB. Es werden keine Angaben zu Ihnen oder Ihren Datenbanken gesendet; GitHub sieht Ihre IP-Adresse, wie bei jeder Webseite. Ein Fehler bleibt stumm. Gibt es eine neuere Version, weist ein dezentes Band darauf hin, mit **Neuigkeiten** (öffnet die Seite dieser Version im Browser), **Später** und **Diese Version überspringen**. BaseCraft lädt nichts herunter und installiert nichts. Eine Version, deren Hinweise die Markierung `<!-- basecraft:important -->` enthalten (Datenverlust oder Sicherheit), erhält ein auffälligeres Band, das sich nicht dauerhaft überspringen lässt. Runtime-Datenbanken (`.basecraftr`), die Befehlszeile, der Webserver und Browser prüfen nie. Ein Administrator schaltet den Hinweis für alle mit `"updateCheck": false` in der oben genannten Datei der vertrauenswürdigen Ordner ab.

## Aus dem Quellcode bauen

Voraussetzungen: [Node.js](https://nodejs.org/) 24 oder neuer (BaseCraft verwendet das integrierte `node:sqlite`).

```sh
npm install
npm run dev        # start the app in development mode
npm test           # unit tests (Vitest)
npm run typecheck  # TypeScript checks
npm run e2e        # end-to-end tests (Playwright + Electron)
npm run dist:win   # Windows installer and zip, in dist/ (run on Windows)
npm run dist:linux # Linux .deb, AppImage and tar.gz (x64 and ARM64), in dist/ (run on Linux)
npm run dist:mac   # macOS dmg and zip (arm64), in dist/ (run on macOS)
```

Stack: Electron, React, TypeScript, Vite, Glide Data Grid, SQLite.

## Dokumentation

- [UI-Mockups](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## Lizenz

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access ist eine Marke der Microsoft Corporation. BaseCraft ist ein unabhängiges Projekt, weder mit Microsoft verbunden noch von Microsoft unterstützt.
