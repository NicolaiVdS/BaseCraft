<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>Desktopowe narzędzie do pracy z bazami danych; aplikacja open source w duchu Microsoft Access.</strong><br>
Twórz tabele, kwerendy, formularze i raporty w jednym pliku, który pozostaje zwykłą bazą SQLite.<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="licencja: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="napisane w TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="działa na Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="bez konta, bez telemetrii" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="najnowsze wydanie" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Strona internetowa</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">Pobierz</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">Makiety interfejsu</a></p>

<img src="../images/screenshot.png" alt="Formularz menu startowego przykładowej bazy BaseCraft z przyciskami i wykresem sprzedaży" width="900">

</div>

BaseCraft przywraca sposób budowania małych aplikacji danych znany z Accessa — tabele, kwerendy, formularze, raporty, makra i kod — we współczesnym interfejsie i bez przywiązania do Windows. Wszystko, co zawiera baza danych, mieści się w **jednym pliku**, który jest zwykłą bazą SQLite, nadal możliwą do otwarcia w dowolnym narzędziu SQLite.

> **Status: wczesny etap rozwoju.** Etapy od A do F są ukończone w wersji zapoznawczej 0.9.4, wraz z importem z Accessa. Przed wersją 1.0 spodziewaj się zmian łamiących zgodność.

## Zrzuty ekranu

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="Formularz z podformularzem" width="440"><br><sub>Formularz z podformularzem</sub></td><td align="center"><img src="../images/report-preview.png" alt="Podgląd raportu z grupowaniem i sumami częściowymi" width="440"><br><sub>Podgląd raportu z grupowaniem i sumami częściowymi</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="Widok projektu raportu i arkusz właściwości" width="440"><br><sub>Widok projektu raportu i arkusz właściwości</sub></td><td align="center"><img src="../images/query-design.png" alt="Projekt kwerendy" width="440"><br><sub>Projekt kwerendy</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="Relacje" width="440"><br><sub>Relacje</sub></td><td align="center"><img src="../images/datasheet.png" alt="Arkusz danych posortowany i przefiltrowany" width="440"><br><sub>Arkusz danych posortowany i przefiltrowany</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="Projektant makr i katalog akcji" width="440"><br><sub>Projektant makr i katalog akcji</sub></td></tr>
</table>

## Dlaczego

Osoby zarządzające danymi strukturalnymi na komputerze zwykle trafiają na:

- **Excela**, który nie jest stworzony do wprowadzania danych przez formularze ani do danych powiązanych;
- **Accessa**, który spełnia swoje zadanie, ale działa tylko w Windows i łatwo ulega uszkodzeniu pliku, gdy jest udostępniany w sieci.

Cel: dobry użytkownik Excela, bez pisania kodu, w jedno popołudnie buduje małą aplikację do wprowadzania danych — powiązane tabele, formularz, filtrowaną kwerendę, raport PDF do wydruku — i wysyła ją koledze.

## Zasady

- **Znajome.** Te same rodziny obiektów i pojęcia co w Accessie: widok projektu i widok uruchomieniowy każdego obiektu, siatka kwerendy QBE, arkusz danych, arkusze właściwości.
- **Twoje dane pozostają twoje.** Plik `.basecraft` to zwykła baza SQLite. Tabele użytkownika to prawdziwe tabele SQLite o wybranych przez ciebie nazwach; BaseCraft nigdy nie umieszcza w schemacie własnych funkcji ani reguł porównywania.
- **Bezpieczne domyślnie.** Brak utraty danych po awarii; kod i makra otrzymanego pliku nie uruchamiają się bez twojej zgody.
- **Nic do instalowania przy pracy indywidualnej.** Bez serwera, bez Pythona, bez dodatkowego środowiska uruchomieniowego.
- **Wielojęzyczne.** Interfejs w 11 językach (angielski, francuski, hiszpański, niemiecki, włoski, portugalski, niderlandzki, polski, japoński, chiński, koreański), a każdy inny z pliku językowego (zob. [docs/translating.md](../translating.md)); wyrażenia są wyświetlane po francusku lub angielsku.

## Co działa dziś

- Tworzenie i otwieranie plików `.basecraft`, z wersjonowanym formatem i migracjami
- Blokada zapisu z sygnałem aktywności; drugi komputer otwiera plik tylko do odczytu
- Wykrywanie udziałów sieciowych i folderów synchronizowanych (OneDrive, Dropbox…)
- Tabele: widok projektu (typy pól, klucze, indeksy wielopolowe, reguła poprawności tabeli, zmiany bez utraty danych), karta Pola tabeli w arkuszu danych
- Arkusz danych: wprowadzanie, sortowanie, filtry, Znajdź, usuwanie, zapis dla każdego wiersza
- Właściwości pól: Format, Wartość domyślna, Reguła poprawności i Komunikat o naruszeniu reguły, Maska wprowadzania, Pola odnośników
- Okno relacji z więzami integralności i kaskadami; Konstruktor wyrażeń
- Silnik wyrażeń z semantyką Accessa (parser, interpreter, generator SQLite, funkcje domenowe DLookup, DCount, DSum…)
- Kwerendy: siatka QBE i widok SQL, kwerendy wybierające, grupujące, z parametrami i kwerendy funkcjonalne
- Formularze: widok projektu, Arkusz właściwości, kontrolki, formularz pojedynczy, formularze ciągłe, arkusz danych, podformularze nadrzędny/podrzędny, AutoFormularz
- Raporty: projektant sekcji, grupowanie i sumy, Podgląd wydruku, eksport do PDF i drukowanie, AutoRaport; nazwy kontrolek w wyrażeniach, Suma bieżąca, Ukryj duplikaty, Filtr, sortowanie, reguły nagłówka i stopki strony oraz zdarzenia Przy stronie, Przy powrocie i Przy błędzie jak w Access (zob. [Reports](../reports.md))
- Import: pliki tekstowe (rozdzielane i o stałej szerokości) oraz Excel; eksport: pliki tekstowe, Excel, XML, PDF, RTF programu Word, HTML, dBASE, Korespondencja seryjna programu Word, baza danych ODBC i jeden obiekt do Accessa; Zapisane operacje importu i Zapisane operacje eksportu; Wytnij, Kopiuj i Wklej obiektów
- Tabele połączone: łącz tabele z innego pliku BaseCraft lub pliku SQLite, Menedżer tabel połączonych
- Połączone pliki tekstowe (CSV, rozdzielane, o stałej szerokości) i arkusze Excela (`.xlsx`): tylko do odczytu, odświeżane po zmianie pliku (zobacz [docs/linked-files.md](../linked-files.md))
- Eksport do Accessa: Plik › Zapisz jako › Baza danych programu Access (`.accdb`) zapisuje tabele, dane, relacje, kwerendy, formularze, raporty, makra i kod VBA. Wymaga systemu Windows z programem Microsoft Access; inne systemy zapisują folder do dokończenia na takim komputerze
- W przeglądarce internetowej (eksperymentalnie): formularze i raporty używane w Chrome lub Edge, udostępniane z własnego komputera albo z serwera z Dockerem lub Node.js (zobacz [docs/web.md](../web.md))
- Wiersz poleceń: `basecraft-cli` tworzy i zmienia bazy ze skryptu JSON, dla skryptów i agentów AI (zob. [docs/command-line.md](../command-line.md), po angielsku)
- Zapisz jako, Kompaktuj i napraw; skojarzenie plików `.basecraft`
- Wstążka, okienko nawigacji, karty, motywy jasny i ciemny
- Plik › Opcje: ustawienia stanowiska (potwierdzenia, ostatnio używane bazy, ostatnia baza przy uruchomieniu, folder domyślny) oraz opcje bazy danych (menu, menu kontekstowe, klawisze specjalne, pasek stanu, karty, kompaktowanie przy zamknięciu), a także klawisze Enter i strzałek, linie siatki, szerokość i czcionkę arkuszy danych, czterocyfrowe lata oraz wartości domyślne funkcji Znajdź, wartości domyślne projektantów obiektów (typ i rozmiar nowych pól, AutoIndex, AutoJoin, czcionki projektantów, sposób zaznaczania) oraz domyślne marginesy wydruku, automatyczną korektę nazw (śledzenie, wykonywanie i dziennik zmian nazw) i opcje aktualizacji właściwości

## Plan rozwoju

| Etap | Zawartość |
|---|---|
| **A — Zastąp Excela** ✅ | Tabele, relacje i wyrażenia, kwerendy (QBE + SQL), formularze, raporty z eksportem do PDF, import i eksport CSV/Excel, instalatory |
| **B — Automatyzuj i dystrybuuj** ✅ | Zdarzenia, makra, AutoExec, tryb uruchomieniowy (`.basecraftr`: uruchamianie bazy bez dostępu do projektowania) |
| **C — Pracuj razem** ✅ | Tabele połączone z PostgreSQL, SQL Server, SQLite i Access; podzielona baza danych i wspólny plik danych z blokowaniem optymistycznym; kwerendy przekazujące; kreator migracji do serwera |
| **D — Python** ✅ | Kod w Pythonie (Pyodide) zamiast VBA, z obiektami BaseCraft: moduły, okno Immediate, zdarzenia, funkcje Pythona w wyrażeniach, konwersja makr na Pythona |
| **E — Import z Accessa** ✅ | Tabele, dane, relacje, kwerendy, formularze, raporty i makra z plików `.mdb` / `.accdb`, tabele połączone łączone ponownie, VBA zamieniony na Pythona (czego nie da się zamienić, oznaczamy jako TODO), z raportem importu; wszystko jest odczytywane z samego pliku, w systemach Windows, macOS i Linux (chroniony projekt VBA nie jest odczytywany); nadal można użyć programu Microsoft Access (Windows) lub utworzonego za jego pomocą folderu eksportu |
| **F — Ostatnie funkcje formularzy i raportów** ✅ | Kolejność tabulacji, motywy, obrazy, wykresy (ECharts) |
| **G — Uruchamianie w przeglądarce** (eksperymentalnie, 0.9.0) | Formularze i raporty używane w przeglądarce internetowej (bez projektowania), z zapleczem PostgreSQL lub SQL Server, kontami i uprawnieniami |

Nie planujemy: uruchamiania VBA (jest tłumaczony na Pythona przy imporcie), równoczesnego projektowania przez kilka osób, projektowania w przeglądarce internetowej, wersji mobilnej.

## Pobieranie

BaseCraft jest darmowy i ma otwarty kod źródłowy ([AGPL-3.0](../../LICENSE)). Wersje zapoznawcze dla Windows, macOS i Linux znajdziesz na [stronie Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). To wczesne wersje zapoznawcze: rób kopie zapasowe ważnych danych.

- **Windows:** `BaseCraft-x.y.z-win-x64.exe` (instalator) lub `.zip` (wersja przenośna). Kompilacje są podpisane przez SARL IN SET. Ponieważ certyfikat jest nowy, Windows SmartScreen może jeszcze przez jakiś czas ostrzegać: wybierz *Więcej informacji*, a następnie *Uruchom mimo to*.
- **macOS (Apple silicon):** `BaseCraft-x.y.z-mac-arm64.dmg` lub `.zip`, podpisane i poddane notaryzacji przez Apple. macOS otwiera je bez ostrzeżenia (sprawdzono na Macu z wersją 0.8.0).
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (nadaj uprawnienie do wykonywania, a potem uruchom) lub `.tar.gz`. Także dla ARM64: `-linux-arm64.deb`, `-linux-arm64.AppImage` i `-linux-arm64.tar.gz`. **Jeszcze nie testowano na komputerze z ARM:** zgłaszaj wszelkie problemy w zgłoszeniach (issues).

### Tryb uruchomieniowy: pliki `.basecraftr`

Tak jak `.accdr` w Accessie, baza zapisana z rozszerzeniem **`.basecraftr`** otwiera się w BaseCraft w **trybie uruchomieniowym**: bez widoku projektu, bez narzędzi projektowych, bez importu z Accessa, tryb uruchomieniowy jest zawsze włączony, a opcji uruchamiania nie można pominąć klawiszem Shift. To ten sam format pliku co `.basecraft` (zwykła baza SQLite), więc jedyne, co muszą zainstalować użytkownicy, to BaseCraft. BaseCraft jest darmowy.

1. **Przygotuj bazę** w BaseCraft, w Plik › Opcje › Bieżąca baza danych: ustaw **Tytuł aplikacji**, wybierz w polu **Wyświetl formularz** formularz pokazywany przy otwarciu i wyłącz **Wyświetlaj okienko nawigacji**, jeśli użytkownicy mają pozostać w Twoich formularzach. Makro o nazwie `AutoExec` jest uruchamiane przy każdym otwarciu, po formularzu startowym.
2. **Sprawdź efekt:** zaznacz **Otwieraj w trybie uruchomieniowym**, a następnie zamknij i otwórz bazę ponownie. Przytrzymaj Shift podczas otwierania, aby pominąć opcje uruchamiania.
3. **Zapisz bazę dla trybu uruchomieniowego:** Plik › **Zapisz dla runtime (.basecraftr)**. Powstaje sprawdzona kopia, a Twoja baza pozostaje otwarta; zachowaj plik `.basecraft`, aby go projektować.
4. **Przekaż plik `.basecraftr`** użytkownikom, którzy instalują BaseCraft ze [strony Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). Dwukrotne kliknięcie otwiera go w trybie uruchomieniowym (BaseCraft rejestruje `.basecraftr`; w Linuksie deklaruje `application/x-basecraft-runtime`).
5. **Makra i kwerendy funkcjonalne:** każdy użytkownik klika raz **Włącz zawartość** albo administrator oznacza folder jako zaufany (zobacz niżej).
6. **Wielu użytkowników:** podziel bazę poleceniem **Podziel bazę danych**, a następnie umieść plik danych i fronton w udziale sieciowym. Zapisz fronton dla trybu uruchomieniowego; BaseCraft otwiera fronton `.basecraftr` z udziału z kopii lokalnej; podmień go w udziale, a każde stanowisko pobierze nową wersję przy następnym otwarciu.
7. **Po aktualizacji BaseCraft:** otwórz plik `.basecraft` raz, aby go zaktualizować, a następnie zapisz go ponownie dla trybu uruchomieniowego. Baza `.basecraftr` nigdy nie aktualizuje formatu i jest odrzucana, gdy tego wymaga.

Tryb uruchomieniowy uniemożliwia zmiany projektu; nie chroni danych. Plik `.basecraftr` pozostaje zwykłą bazą danych SQLite, a okienko nawigacji, o ile baza go nie ukrywa, pokazuje wszystkie obiekty. W Accessie zmieniasz nazwę `.accdb` na `.accdr`; w BaseCraft używasz Plik › Zapisz dla trybu uruchomieniowego, co zapisuje sprawdzoną kopię (`VACUUM INTO`) i zostawia otwarty Twój `.basecraft` do projektowania.


### Makra, kwerendy funkcjonalne i foldery zaufane

Kwerendy funkcjonalne, Python i akcje makr, które zapisują dane lub wychodzą poza bazę (SetValue, RunSQL, RunCode, SetWarnings, Echo, importy i eksporty, poczta, drukowanie, otwieranie modułu oraz kopiowanie, usuwanie, zmiana nazwy lub zapis obiektów), w otwieranej bazie są zablokowane, dopóki nie klikniesz **Włącz zawartość** (« Activer le contenu ») na pasku zabezpieczeń lub dopóki plik nie znajdzie się w folderze zatwierdzonym przez administratora. Tak jak w Access, makro używające wyłącznie bezpiecznych akcji (otwarcie formularza lub raportu, okno komunikatu, filtry, zmienne tymczasowe…) uruchamia się od razu, łącznie z AutoExec. Bazy utworzone przed wersją 0.3, które zawierają zapisane kwerendy funkcjonalne, pytają raz.

Administratorzy wymieniają foldery zaufane w pliku systemowym, który BaseCraft jedynie odczytuje:

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Folder z tym plikiem utwórz z uprawnieniem do zapisu wyłącznie dla administratorów, w przeciwnym razie każdy użytkownik mógłby uznać własne foldery za zaufane.

### Powiadomienie o nowej wersji

BaseCraft nigdy sam nie łączy się z siecią. Przy pierwszym uruchomieniu pyta raz, bez zobowiązań, czy ma powiadamiać o nowej wersji. Odpowiedzią jest Nie, dopóki nie powiesz Tak; możesz ją zmienić w Plik › Opcje › Ogólne › Nowe wersje, gdzie jest też **Sprawdź teraz**. Gdy powiadomienie jest włączone, BaseCraft pyta GitHub z procesu głównego o publiczną listę wersji tego repozytorium (`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`), najwyżej raz dziennie: bez ciasteczek, bez identyfikatora, z ogólnym `User-Agent`, najwyżej 10 sekund i 1 MB. Nie są wysyłane żadne informacje o Tobie ani o Twoich bazach danych; GitHub widzi Twój adres IP, tak jak każda strona internetowa. Niepowodzenie jest ciche. Gdy istnieje nowsza wersja, dyskretny pasek o tym informuje, z przyciskami **Co nowego** (otwiera stronę tej wersji w przeglądarce), **Później** i **Pomiń tę wersję**. BaseCraft niczego nie pobiera ani nie instaluje. Wersja, której notatki zawierają znacznik `<!-- basecraft:important -->` (utrata danych lub bezpieczeństwo), dostaje bardziej widoczny pasek, którego nie można pominąć na stałe. Bazy runtime (`.basecraftr`), wiersz poleceń, serwer WWW i przeglądarki nigdy nie sprawdzają. Administrator wyłącza powiadomienie dla wszystkich przez `"updateCheck": false` w pliku zaufanych folderów opisanym wyżej.

## Budowanie ze źródeł

Wymagania: [Node.js](https://nodejs.org/) 24 lub nowszy (BaseCraft korzysta z wbudowanego `node:sqlite`).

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

Stos technologiczny: Electron, React, TypeScript, Vite, Glide Data Grid, SQLite.

## Dokumentacja

- [Makiety interfejsu](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## Licencja

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access jest znakiem towarowym Microsoft Corporation. BaseCraft jest niezależnym projektem, niepowiązanym z Microsoft ani przez niego niezatwierdzonym.
