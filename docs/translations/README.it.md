<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>Il banco di lavoro per database desktop; un'applicazione open source nello spirito di Microsoft Access.</strong><br>
Crea tabelle, query, maschere e report in un unico file che resta un semplice database SQLite.<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="licenza: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="scritto in TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="funziona su Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="nessun account, nessuna telemetria" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="ultima versione" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Sito web</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">Download</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">Mockup dell'interfaccia</a></p>

<img src="../images/screenshot.png" alt="Maschera del menu di avvio di un database di esempio BaseCraft, con pulsanti e un grafico delle vendite" width="900">

</div>

BaseCraft riporta il modo di Access di costruire piccole applicazioni di dati — tabelle, query, maschere, report, macro e codice — con un'interfaccia moderna e senza essere legati a Windows. Tutto ciò che un database contiene vive in **un unico file**, un semplice database SQLite che qualsiasi strumento SQLite può ancora aprire.

> **Stato: sviluppo iniziale.** Le fasi da A a F sono complete nell'anteprima 0.9.3, importazione da Access inclusa. Aspettati modifiche incompatibili prima della 1.0.

## Schermate

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="Maschera con sottomaschera" width="440"><br><sub>Maschera con sottomaschera</sub></td><td align="center"><img src="../images/report-preview.png" alt="Anteprima di report con raggruppamento e subtotali" width="440"><br><sub>Anteprima di report con raggruppamento e subtotali</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="Struttura del report e finestra delle proprietà" width="440"><br><sub>Struttura del report e finestra delle proprietà</sub></td><td align="center"><img src="../images/query-design.png" alt="Struttura della query" width="440"><br><sub>Struttura della query</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="Relazioni" width="440"><br><sub>Relazioni</sub></td><td align="center"><img src="../images/datasheet.png" alt="Foglio dati ordinato e filtrato" width="440"><br><sub>Foglio dati ordinato e filtrato</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="Progettazione macro e catalogo azioni" width="440"><br><sub>Progettazione macro e catalogo azioni</sub></td></tr>
</table>

## Perché

Chi gestisce dati strutturati sul desktop di solito finisce con:

- **Excel**, che non è pensato per l'inserimento dati tramite maschere né per i dati correlati;
- **Access**, che fa il suo lavoro ma funziona solo su Windows ed è soggetto a corruzione del file quando viene condiviso in rete.

L'obiettivo: un buon utente di Excel, senza scrivere codice, costruisce in un pomeriggio una piccola applicazione di inserimento dati — tabelle correlate, una maschera di inserimento, una query filtrata, un report PDF stampato — e la invia a un collega.

## Principi

- **Familiare.** Stesse famiglie di oggetti e stessi concetti di Access: visualizzazione Struttura e visualizzazione di esecuzione per ogni oggetto, griglia di query QBE, Foglio dati, finestre delle proprietà.
- **I tuoi dati restano tuoi.** Un file `.basecraft` è un normale database SQLite. Le tabelle utente sono vere tabelle SQLite con i nomi che hai scelto; BaseCraft non inserisce mai funzioni o collazioni personalizzate nello schema.
- **Sicuro per impostazione predefinita.** Nessuna perdita di dati dopo un arresto anomalo; il codice e le macro di un file ricevuto non vengono eseguiti senza il tuo consenso.
- **Niente da installare per l'uso singolo.** Nessun server, nessun Python, nessun runtime aggiuntivo.
- **Multilingue.** Interfaccia in 11 lingue (inglese, francese, spagnolo, tedesco, italiano, portoghese, olandese, polacco, giapponese, cinese, coreano) e qualsiasi altra tramite un file di lingua (vedi [docs/translating.md](../translating.md)); le espressioni sono mostrate in francese o in inglese.

## Cosa funziona oggi

- Creazione e apertura di file `.basecraft`, con formato versionato e migrazioni
- Blocco in scrittura con heartbeat; una seconda macchina apre il file in sola lettura
- Rilevamento delle condivisioni di rete e delle cartelle sincronizzate (OneDrive, Dropbox…)
- Tabelle: visualizzazione Struttura (tipi di campo, chiavi, indici multicampo, regola di convalida della tabella, modifiche senza perdita di dati), scheda Campi tabella dal Foglio dati
- Foglio dati: inserimento, ordinamento, filtri, Trova, eliminazione, salvataggio per riga
- Proprietà dei campi: Formato, Valore predefinito, Regola di convalida e Messaggio di convalida, Maschera di input, campi di ricerca
- Finestra Relazioni con integrità referenziale e propagazioni a catena; Generatore di espressioni
- Motore di espressioni con la semantica di Access (parser, valutatore, generatore SQLite, funzioni di dominio DLookup, DCount, DSum…)
- Query: griglia QBE e visualizzazione SQL, query di selezione, di raggruppamento, con parametri e di comando
- Maschere: visualizzazione Struttura, Finestra delle proprietà, controlli, maschera singola, maschere continue, Foglio dati, sottomaschere master/detail, AutoMaschera
- Report: designer a sezioni, raggruppamenti e totali, Anteprima di stampa, esportazione PDF e stampa, AutoReport; nomi dei controlli nelle espressioni, Somma parziale, Nascondi duplicati, Filtro, Ordinamento, regole di intestazione e piè di pagina e gli eventi Alla pagina, Al ritorno e In caso di errore come in Access (vedi [Reports](../reports.md))
- Importazione: file di testo (delimitati e a larghezza fissa) ed Excel; esportazione: file di testo, Excel, XML, PDF, RTF di Word, HTML, dBASE, Stampa unione Word, database ODBC e un oggetto in Access; Importazioni salvate ed Esportazioni salvate; Taglia, Copia e Incolla di oggetti
- Tabelle collegate: collegamento delle tabelle di un altro file BaseCraft o di un file SQLite, Gestione tabelle collegate
- File di testo collegati (CSV, delimitati, a larghezza fissa) e fogli Excel (`.xlsx`): in sola lettura, aggiornati quando il file cambia (vedi [docs/linked-files.md](../linked-files.md))
- Esportazione in Access: File › Salva con nome › Database di Access (`.accdb`) scrive tabelle, dati, relazioni, query, maschere, report, macro e codice VBA. Richiede Windows con Microsoft Access; gli altri sistemi scrivono una cartella da completare lì
- In un browser web (sperimentale): maschere e report usati da Chrome o Edge, serviti dal proprio PC o da un server con Docker o Node.js (vedi [docs/web.md](../web.md))
- Riga di comando: `basecraft-cli` crea e modifica database da uno script JSON, per script e agenti di IA (vedere [docs/command-line.md](../command-line.md), in inglese)
- Salva con nome, Compatta e ripristina; associazione dei file `.basecraft`
- Barra multifunzione, riquadro di spostamento, schede, temi chiaro e scuro
- File › Opzioni: impostazioni della postazione (conferme, database recenti, ultimo database all'avvio, cartella predefinita) e opzioni del database (menu, menu di scelta rapida, tasti speciali, barra di stato, schede, compattazione alla chiusura), inoltre i tasti Invio e freccia, le linee della griglia, la larghezza e il tipo di carattere dei fogli dati, gli anni a quattro cifre e i valori predefiniti di Trova, i valori predefiniti degli strumenti di progettazione degli oggetti (tipo e dimensione dei nuovi campi, AutoIndex, AutoJoin, caratteri dei designer, comportamento di selezione) e i margini di stampa predefiniti, la correzione automatica dei nomi (rilevamento, esecuzione e registro delle ridenominazioni) e le opzioni di aggiornamento delle proprietà

## Roadmap

| Fase | Contenuto |
|---|---|
| **A — Sostituire Excel** ✅ | Tabelle, relazioni ed espressioni, query (QBE + SQL), maschere, report con esportazione PDF, importazione ed esportazione CSV/Excel, programmi di installazione |
| **B — Automatizzare e distribuire** ✅ | Eventi, macro, AutoExec, modalità runtime (`.basecraftr`: eseguire un database senza accesso alla progettazione) |
| **C — Lavorare insieme** ✅ | Tabelle collegate su PostgreSQL, SQL Server, SQLite e Access; database suddiviso e file dati condiviso con blocco ottimistico; query pass-through; procedura guidata di migrazione verso un server |
| **D — Python** ✅ | Codice Python (Pyodide) al posto di VBA, con gli oggetti BaseCraft: moduli, finestra Immediata, eventi, funzioni Python nelle espressioni, conversione delle macro in Python |
| **E — Importazione da Access** ✅ | Tabelle, dati, relazioni, query, maschere, report e macro da `.mdb` / `.accdb`, tabelle collegate ricollegate, VBA convertito in Python (ciò che non si può convertire è segnato con un TODO), con un rapporto di importazione; tutto viene letto dal file stesso, su Windows, macOS e Linux (un progetto VBA protetto non viene letto); si possono ancora usare Microsoft Access (Windows) o una cartella di esportazione creata con esso |
| **F — Ultime funzioni di maschere e report** ✅ | Ordine di tabulazione, temi, immagini, grafici (ECharts) |
| **G — Esecuzione nel browser** (sperimentale, 0.9.0) | Maschere e report usati in un browser web (senza progettazione), su un back-end PostgreSQL o SQL Server, con account e permessi |

Non previsti: l'esecuzione di VBA (viene tradotto in Python all'importazione), progettazione simultanea da parte di più persone, progettazione in un browser web, una versione mobile.

## Download

BaseCraft è gratuito e open source ([AGPL-3.0](../../LICENSE)). Le build di anteprima per Windows, macOS e Linux sono nella [pagina delle Release](https://github.com/gdsolutions-dev/BaseCraft/releases). Sono anteprime iniziali: conserva copie di backup dei dati importanti.

- **Windows:** `BaseCraft-x.y.z-win-x64.exe` (programma di installazione) o `.zip` (portatile). Le build sono firmate da SARL IN SET. Poiché il certificato è nuovo, Windows SmartScreen potrebbe ancora avvisarti per un po' di tempo: scegli *Ulteriori informazioni*, poi *Esegui comunque*.
- **macOS (Apple silicon):** `BaseCraft-x.y.z-mac-arm64.dmg` o `.zip`, firmate e notarizzate da Apple. macOS le apre senza avvisi (verificato su un Mac con la versione 0.8.0).
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (rendilo eseguibile, poi avvialo) o `.tar.gz`. Anche per ARM64: `-linux-arm64.deb`, `-linux-arm64.AppImage` e `-linux-arm64.tar.gz`. **Non ancora testato su una macchina ARM:** segnala qualsiasi problema nelle issue.

### Modalità runtime: file `.basecraftr`

Come il `.accdr` di Access, un database salvato con l'estensione **`.basecraftr`** si apre in **modalità runtime** in BaseCraft: nessuna visualizzazione Struttura, nessuno strumento di progettazione, nessuna importazione da Access, modalità esecuzione sempre attiva e nessuna possibilità di ignorare le opzioni di avvio con Maiusc. Il formato del file è lo stesso di `.basecraft` (un normale database SQLite), quindi BaseCraft è l'unica cosa che i vostri utenti devono installare. BaseCraft è gratuito.

1. **Preparate il database** in BaseCraft, in File › Opzioni › Database corrente: impostate **Titolo applicazione**, scegliete in **Visualizza maschera** la maschera mostrata all'apertura e deselezionate **Visualizza riquadro di spostamento** se gli utenti devono restare nelle vostre maschere. Una macro di nome `AutoExec` viene eseguita a ogni apertura, dopo la maschera di avvio.
2. **Provate l'anteprima:** selezionate **Apri in modalità esecuzione**, poi chiudete e riaprite il database. Tenete premuto Maiusc durante l'apertura per ignorare le opzioni di avvio.
3. **Salvatelo per il runtime:** File › **Salva per il runtime (.basecraftr)**. Viene scritta una copia verificata e il vostro database resta aperto; conservate il file `.basecraft` per la progettazione.
4. **Consegnate il file `.basecraftr`** agli utenti, che installano BaseCraft dalla [pagina Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). Un doppio clic lo apre in modalità runtime (BaseCraft registra `.basecraftr`; su Linux dichiara `application/x-basecraft-runtime`).
5. **Macro e query di comando:** ogni utente fa clic una volta su **Abilita contenuto**, oppure un amministratore dichiara attendibile la cartella (vedi sotto).
6. **Più utenti:** dividete il database con **Dividi database**, poi mettete il file di dati e il front-end su una condivisione. Salvate il front-end per il runtime; BaseCraft apre da una copia locale un front-end `.basecraftr` che si trova su una condivisione; sostituite il front-end sulla condivisione e ogni postazione prende la nuova versione all'apertura successiva.
7. **Dopo un aggiornamento di BaseCraft:** aprite il `.basecraft` una volta per aggiornarlo, poi salvatelo di nuovo per il runtime. Un database `.basecraftr` non aggiorna mai il formato e viene rifiutato quando ne ha bisogno.

La modalità runtime impedisce le modifiche alla struttura; non protegge i dati. Un file `.basecraftr` resta un normale database SQLite e, a meno che il database non lo nasconda, il riquadro di spostamento elenca tutti gli oggetti. In Access si rinomina `.accdb` in `.accdr`; in BaseCraft si usa File › Salva per il runtime, che scrive una copia verificata (`VACUUM INTO`) e lascia aperto il vostro `.basecraft` per la progettazione.


### Macro, query di comando e cartelle attendibili

Le query di comando, Python e le azioni di macro che scrivono o escono dalla base di dati (SetValue, RunSQL, RunCode, SetWarnings, Echo, importazioni ed esportazioni, posta, stampa, apertura di un modulo e copia, eliminazione, ridenominazione o salvataggio di oggetti) in una base che apri sono bloccate finché non fai clic su **Abilita contenuto** (« Activer le contenu ») nella barra di sicurezza, oppure finché il file non si trova in una cartella approvata da un amministratore. Come in Access, una macro che usa solo azioni sicure (aprire una maschera o un report, finestra di messaggio, filtri, variabili temporanee…) viene eseguita subito, AutoExec compresa. Le basi create prima della 0.3 che contengono già query di comando salvate lo chiedono una volta.

Gli amministratori elencano le cartelle attendibili in un file di sistema che BaseCraft si limita a leggere:

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Crea la cartella che contiene questo file con permesso di scrittura riservato agli amministratori, altrimenti qualsiasi utente potrebbe rendere attendibili le proprie cartelle.

### Avviso di nuova versione

BaseCraft non si collega mai alla rete da solo. Al primo avvio chiede una volta, senza impegno, se desideri essere avvisato quando è disponibile una nuova versione. La risposta è No finché non dici Sì; puoi cambiarla in File › Opzioni › Generale › Nuove versioni, dove si trova anche **Controlla ora**. Quando è attivo, BaseCraft chiede a GitHub l'elenco pubblico delle versioni di questo repository (`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`), al massimo una volta al giorno, dal processo principale: nessun cookie, nessun identificatore, uno `User-Agent` generico, al massimo 10 secondi e 1 MB. Non viene inviato nulla su di te o sui tuoi database; GitHub vede il tuo indirizzo IP, come per qualsiasi pagina web. Un errore resta silenzioso. Se esiste una versione più recente, una barra discreta lo segnala, con **Novità** (apre la pagina di quella versione nel browser), **Più tardi** e **Ignora questa versione**. BaseCraft non scarica né installa nulla. Una versione le cui note contengono il contrassegno `<!-- basecraft:important -->` (perdita di dati o sicurezza) ottiene una barra più visibile, che non si può ignorare per sempre. Le basi runtime (`.basecraftr`), la riga di comando, il server web e i browser non controllano mai. Un amministratore disattiva l'avviso per tutti con `"updateCheck": false` nel file delle cartelle attendibili indicato sopra.

## Compilare dai sorgenti

Requisiti: [Node.js](https://nodejs.org/) 24 o successivo (BaseCraft usa il modulo integrato `node:sqlite`).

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

## Documentazione

- [Mockup dell'interfaccia](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## Licenza

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access è un marchio di Microsoft Corporation. BaseCraft è un progetto indipendente, non affiliato né approvato da Microsoft.
