<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>De desktop-databasewerkbank; een opensourcetoepassing in de geest van Microsoft Access.</strong><br>
Bouw tabellen, query's, formulieren en rapporten in één bestand dat gewoon een SQLite-database blijft.<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="licentie: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="geschreven in TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="draait op Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="geen account, geen telemetrie" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="laatste release" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Website</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">Downloaden</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">UI-mockups</a></p>

<img src="../images/screenshot.png" alt="Startmenuformulier van een BaseCraft-voorbeelddatabase, met knoppen en een verkoopgrafiek" width="900">

</div>

BaseCraft brengt de Access-manier van kleine gegevenstoepassingen bouwen terug — tabellen, query's, formulieren, rapporten, macro's en code — met een moderne interface en zonder aan Windows gebonden te zijn. Alles wat een database bevat, staat in **één bestand**, een gewone SQLite-database die elk SQLite-hulpmiddel nog kan openen.

> **Status: vroege ontwikkeling.** Fase A tot en met F zijn voltooid in preview 0.9.4, inclusief Access-import. Verwacht brekende wijzigingen vóór 1.0.

## Schermafbeeldingen

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="Formulier met subformulier" width="440"><br><sub>Formulier met subformulier</sub></td><td align="center"><img src="../images/report-preview.png" alt="Rapportvoorbeeld met groepering en subtotalen" width="440"><br><sub>Rapportvoorbeeld met groepering en subtotalen</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="Ontwerpweergave van een rapport met eigenschappenvenster" width="440"><br><sub>Ontwerpweergave van een rapport met eigenschappenvenster</sub></td><td align="center"><img src="../images/query-design.png" alt="Queryontwerp" width="440"><br><sub>Queryontwerp</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="Relaties" width="440"><br><sub>Relaties</sub></td><td align="center"><img src="../images/datasheet.png" alt="Gegevensblad, gesorteerd en gefilterd" width="440"><br><sub>Gegevensblad, gesorteerd en gefilterd</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="Macro-ontwerper en actiecatalogus" width="440"><br><sub>Macro-ontwerper en actiecatalogus</sub></td></tr>
</table>

## Waarom

Wie op een desktop gestructureerde gegevens beheert, belandt meestal bij:

- **Excel**, dat niet is gemaakt voor invoer via formulieren of voor gerelateerde gegevens;
- **Access**, dat het werk doet maar alleen op Windows draait en bij delen via een netwerk gevoelig is voor bestandscorruptie.

Het doel: een goede Excel-gebruiker bouwt zonder code te schrijven in een middag een kleine toepassing voor gegevensinvoer — gerelateerde tabellen, een invoerformulier, een gefilterde query, een afgedrukt pdf-rapport — en stuurt die naar een collega.

## Principes

- **Vertrouwd.** Dezelfde objectfamilies en concepten als Access: ontwerpweergave en uitvoerweergave voor elk object, QBE-queryraster, gegevensblad, eigenschappenbladen.
- **Uw gegevens blijven van u.** Een `.basecraft`-bestand is een gewone SQLite-database. Gebruikerstabellen zijn echte SQLite-tabellen met de namen die u koos; BaseCraft zet nooit eigen functies of collaties in het schema.
- **Standaard veilig.** Geen gegevensverlies na een crash; de code en macro's van een ontvangen bestand worden pas uitgevoerd als u dat toestaat.
- **Niets te installeren voor solo-gebruik.** Geen server, geen Python, geen extra runtime.
- **Meertalig.** Interface in 11 talen (Engels, Frans, Spaans, Duits, Italiaans, Portugees, Nederlands, Pools, Japans, Chinees, Koreaans), en elke andere taal via een taalbestand (zie [docs/translating.md](../translating.md)); expressies worden in het Frans of Engels weergegeven.

## Wat vandaag werkt

- `.basecraft`-bestanden maken en openen, met versiebeheer van het formaat en migraties
- Schrijfvergrendeling met heartbeat; een tweede computer opent het bestand alleen-lezen
- Detectie van netwerkshares en gesynchroniseerde mappen (OneDrive, Dropbox…)
- Tabellen: ontwerpweergave (veldtypen, sleutels, indexen over meerdere velden, validatieregel voor de tabel, verliesvrije wijzigingen), tabblad Tabelvelden vanuit het gegevensblad
- Gegevensblad: invoer, sorteren, filters, Zoeken, verwijderen, opslaan per rij
- Veldeigenschappen: Notatie, Standaardwaarde, Validatieregel en Validatietekst, Invoermasker, Opzoekvelden
- Relatievenster met referentiële integriteit en cascades; Expressiebouwer
- Expressie-engine met Access-semantiek (parser, evaluator, SQLite-generator, domeinfuncties DLookup, DCount, DSum…)
- Query's: QBE-raster en SQL-weergave, selectie-, groeperings-, parameter- en actiequery's
- Formulieren: ontwerpweergave, eigenschappenblad, besturingselementen, enkel formulier, doorlopende formulieren, gegevensblad, hoofd-/detailsubformulieren, AutoFormulier
- Rapporten: banden-ontwerper, groepering en totalen, afdrukvoorbeeld, pdf-export en afdrukken, AutoRapport; besturingselementnamen in expressies, Lopend totaal, Dubbele waarden verbergen, Filter, Sorteren, regels voor paginakop en -voet en de gebeurtenissen Bij pagina, Bij terugkeren en Bij fout zoals in Access (zie [Reports](../reports.md))
- Import: tekstbestanden (gescheiden en met vaste breedte) en Excel; export: tekstbestanden, Excel, XML, PDF, Word RTF, HTML, dBASE, Afdrukkoppeling in Word, ODBC-database en één object naar Access; Opgeslagen importbewerkingen en Opgeslagen exportgegevens; objecten knippen, kopiëren en plakken
- Gekoppelde tabellen: koppel de tabellen van een ander BaseCraft-bestand of een SQLite-bestand, Beheer gekoppelde tabellen
- Gekoppelde tekstbestanden (CSV, gescheiden, vaste breedte) en Excel-bladen (`.xlsx`): alleen-lezen, vernieuwd wanneer het bestand verandert (zie [docs/linked-files.md](../linked-files.md))
- Exporteren naar Access: Bestand › Opslaan als › Access-database (`.accdb`) schrijft tabellen, gegevens, relaties, query's, formulieren, rapporten, macro's en VBA-code. Vereist Windows met Microsoft Access; andere systemen schrijven een map die daar wordt afgemaakt
- In een webbrowser (experimenteel): formulieren en rapporten gebruiken in Chrome of Edge, aangeboden door uw eigen pc of door een server met Docker of Node.js (zie [docs/web.md](../web.md))
- Opdrachtregel: `basecraft-cli` maakt en wijzigt databases vanuit een JSON-script, voor scripts en AI-agents (zie [docs/command-line.md](../command-line.md), in het Engels)
- Opslaan als, Comprimeren en herstellen; bestandskoppeling voor `.basecraft`
- Lint, navigatiedeelvenster, tabbladen, lichte en donkere thema's
- Bestand › Opties: instellingen per werkplek (bevestigingen, recente databases, laatste database bij het opstarten, standaardmap) en database-opties (menu's, snelmenu's, speciale toetsen, statusbalk, tabbladen, comprimeren bij afsluiten), plus de Enter- en pijltoetsen, rasterlijnen, breedte en lettertype van gegevensbladen, jaartallen met vier cijfers en de standaardwaarden van Zoeken, de standaardwaarden van de objectontwerpers (type en grootte van nieuwe velden, AutoIndex, AutoJoin, lettertypen van de ontwerpers, selectiegedrag) en de standaard afdrukmarges, automatische naamcorrectie (bijhouden, uitvoeren en loggen van naamswijzigingen) en de opties voor het bijwerken van eigenschappen

## Roadmap

| Fase | Inhoud |
|---|---|
| **A — Excel vervangen** ✅ | Tabellen, relaties en expressies, query's (QBE + SQL), formulieren, rapporten met pdf-export, csv-/Excel-import en -export, installatieprogramma's |
| **B — Automatiseren en verspreiden** ✅ | Gebeurtenissen, macro's, AutoExec, runtime-modus (`.basecraftr`: een database uitvoeren zonder ontwerptoegang) |
| **C — Samenwerken** ✅ | Gekoppelde tabellen op PostgreSQL, SQL Server, SQLite en Access; gesplitste database en gedeeld gegevensbestand met optimistische vergrendeling; pass-through-query's; migratiewizard naar een server |
| **D — Python** ✅ | Python-code (Pyodide) in plaats van VBA, met BaseCraft-objecten: modules, Direct-venster, gebeurtenissen, Python-functies in expressies, macro's omzetten naar Python |
| **E — Access-import** ✅ | Tabellen, gegevens, relaties, query's, formulieren, rapporten en macro's uit `.mdb` / `.accdb`, gekoppelde tabellen opnieuw gekoppeld, VBA omgezet naar Python (wat niet kan worden omgezet, krijgt een TODO), met een importrapport; alles wordt uit het bestand zelf gelezen, op Windows, macOS en Linux (een beveiligd VBA-project wordt niet gelezen); Microsoft Access (Windows) of een daarmee gemaakte exportmap kan nog steeds worden gebruikt |
| **F — Laatste functies voor formulieren en rapporten** ✅ | Tabvolgorde, thema's, afbeeldingen, grafieken (ECharts) |
| **G — Uitvoeren in de browser** (experimenteel, 0.9.0) | Formulieren en rapporten gebruiken in een webbrowser (zonder ontwerp), op een PostgreSQL- of SQL Server-back-end, met accounts en rechten |

Niet gepland: VBA uitvoeren (het wordt bij het importeren naar Python vertaald), gelijktijdig ontwerpen door meerdere personen, ontwerpen in een webbrowser, een mobiele versie.

## Downloaden

BaseCraft is gratis en open source ([AGPL-3.0](../../LICENSE)). Previewversies voor Windows, macOS en Linux staan op de [Releases-pagina](https://github.com/gdsolutions-dev/BaseCraft/releases). Het zijn vroege previews: bewaar back-ups van belangrijke gegevens.

- **Windows:** `BaseCraft-x.y.z-win-x64.exe` (installatieprogramma) of `.zip` (portable). De builds zijn ondertekend door SARL IN SET. Omdat het certificaat nieuw is, kan Windows SmartScreen nog een tijd waarschuwen: kies *Meer info* en daarna *Toch uitvoeren*.
- **macOS (Apple silicon):** `BaseCraft-x.y.z-mac-arm64.dmg` of `.zip`, ondertekend en genotariseerd door Apple. macOS opent ze zonder waarschuwing (gecontroleerd op een Mac met versie 0.8.0).
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (uitvoerbaar maken en dan starten) of `.tar.gz`. Ook voor ARM64: `-linux-arm64.deb`, `-linux-arm64.AppImage` en `-linux-arm64.tar.gz`. **Nog niet getest op een ARM-machine:** meld problemen via de issues.

### Runtime-modus: `.basecraftr`-bestanden

Net als `.accdr` in Access opent een database die is opgeslagen met de extensie **`.basecraftr`** in BaseCraft in **runtime-modus**: geen ontwerpweergave, geen ontwerphulpmiddelen, geen Access-import, de uitvoeringsmodus is altijd actief en de opstartopties kunnen niet met Shift worden overgeslagen. Het is hetzelfde bestandsformaat als `.basecraft` (een gewone SQLite-database), dus BaseCraft is het enige wat uw gebruikers hoeven te installeren. BaseCraft is gratis.

1. **Bereid de database voor** in BaseCraft, onder Bestand › Opties › Huidige database: stel de **Toepassingstitel** in, kies bij **Formulier weergeven** het formulier dat bij het openen verschijnt en schakel **Navigatiedeelvenster weergeven** uit als gebruikers in uw formulieren moeten blijven. Een macro met de naam `AutoExec` wordt bij elke opening uitgevoerd, na het opstartformulier.
2. **Bekijk het resultaat:** vink **Openen in uitvoeringsmodus** aan, sluit de database en open haar opnieuw. Houd Shift ingedrukt tijdens het openen om de opstartopties over te slaan.
3. **Sla de database op voor runtime:** Bestand › **Opslaan voor runtime (.basecraftr)**. Er wordt een gecontroleerde kopie geschreven en uw eigen database blijft open; bewaar uw `.basecraft`-bestand om te ontwerpen.
4. **Geef het `.basecraftr`-bestand** aan de gebruikers, die BaseCraft installeren vanaf de [Releases-pagina](https://github.com/gdsolutions-dev/BaseCraft/releases). Een dubbelklik opent het in runtime-modus (BaseCraft registreert `.basecraftr`; onder Linux declareert het `application/x-basecraft-runtime`).
5. **Macro's en actiequery's:** elke gebruiker klikt één keer op **Inhoud inschakelen**, of een beheerder markeert de map als vertrouwd (zie hieronder).
6. **Meerdere gebruikers:** splits de database met **Database splitsen** en plaats het gegevensbestand en de front-end op een gedeelde map. Sla de front-end op voor runtime; BaseCraft opent een `.basecraftr`-front-end op een gedeelde map vanuit een lokale kopie; vervang de front-end op de gedeelde map en elke werkplek neemt de nieuwe versie bij de volgende opening.
7. **Na een update van BaseCraft:** open het `.basecraft`-bestand één keer om het bij te werken en sla het daarna opnieuw op voor runtime. Een `.basecraftr`-database werkt het formaat nooit bij en wordt geweigerd als dat nodig is.

De runtime-modus voorkomt ontwerpwijzigingen; hij beschermt de gegevens niet. Een `.basecraftr`-bestand blijft een gewone SQLite-database en, tenzij de database het verbergt, toont het navigatiedeelvenster alle objecten. In Access hernoemt u `.accdb` naar `.accdr`; in BaseCraft gebruikt u Bestand › Opslaan voor runtime, dat een gecontroleerde kopie schrijft (`VACUUM INTO`) en uw `.basecraft` open laat om te ontwerpen.


### Macro's, actiequery's en vertrouwde mappen

Actiequery's, Python en de macroacties die schrijven of buiten de database reiken (SetValue, RunSQL, RunCode, SetWarnings, Echo, imports en exports, e-mail, afdrukken, het openen van een module en het kopiëren, verwijderen, hernoemen of opslaan van objecten) in een geopende database zijn geblokkeerd totdat u in de beveiligingsbalk op **Inhoud inschakelen** (« Activer le contenu ») klikt, of totdat het bestand in een map staat die een beheerder als vertrouwd heeft aangemerkt. Net als in Access wordt een macro die alleen veilige acties gebruikt (een formulier of rapport openen, berichtvenster, filters, tijdelijke variabelen…) meteen uitgevoerd, AutoExec inbegrepen. Databases die vóór 0.3 zijn gemaakt en al opgeslagen actiequery's bevatten, vragen één keer.

Beheerders vermelden vertrouwde mappen in een systeembestand dat BaseCraft alleen leest:

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Maak de map met dit bestand aan met schrijfrechten uitsluitend voor beheerders, anders kan elke gebruiker zijn eigen mappen als vertrouwd aanmerken.

### Melding van een nieuwe versie

BaseCraft maakt nooit uit zichzelf verbinding met het netwerk. Bij de eerste start vraagt het eenmaal en vrijblijvend of u een melding wilt wanneer er een nieuwe versie is. Het antwoord is Nee totdat u Ja zegt; u kunt het wijzigen onder Bestand › Opties › Algemeen › Nieuwe versies, waar ook **Nu controleren** staat. Als het aan staat, vraagt BaseCraft vanuit het hoofdproces aan GitHub de openbare lijst met versies van deze repository (`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`), hooguit eenmaal per dag: geen cookie, geen identificatie, een algemene `User-Agent`, hooguit 10 seconden en 1 MB. Er wordt niets over u of uw databases verzonden; GitHub ziet uw IP-adres, zoals bij elke webpagina. Een mislukking blijft stil. Bestaat er een nieuwere versie, dan meldt een discrete balk dat, met **Wat is er nieuw** (opent de pagina van die versie in uw browser), **Later** en **Deze versie overslaan**. BaseCraft downloadt of installeert niets. Een versie waarvan de notities de markering `<!-- basecraft:important -->` bevatten (gegevensverlies of beveiliging) krijgt een opvallendere balk die niet definitief kan worden overgeslagen. Runtime-databases (`.basecraftr`), de opdrachtregel, de webserver en browsers controleren nooit. Een beheerder schakelt de melding voor iedereen uit met `"updateCheck": false` in het bestand met vertrouwde mappen hierboven.

## Bouwen vanuit de broncode

Vereisten: [Node.js](https://nodejs.org/) 24 of nieuwer (BaseCraft gebruikt de ingebouwde `node:sqlite`).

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

## Documentatie

- [UI-mockups](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## Licentie

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access is een handelsmerk van Microsoft Corporation. BaseCraft is een onafhankelijk project, niet gelieerd aan of goedgekeurd door Microsoft.
