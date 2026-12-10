<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>L'atelier de bases de données de bureau ; une application open source dans l'esprit de Microsoft Access.</strong><br>
Créez tables, requêtes, formulaires et états dans un seul fichier qui reste une simple base SQLite.<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="licence : AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="écrit en TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="fonctionne sur Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="sans compte, sans télémétrie" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="dernière version" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Site web</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">Télécharger</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">Maquettes de l'interface</a></p>

<img src="../images/screenshot.png" alt="Formulaire de menu de démarrage d'une base exemple BaseCraft, avec boutons et graphique des ventes" width="900">

</div>

BaseCraft retrouve la manière Access de construire de petites applications de données — tables, requêtes, formulaires, états, macros et code — avec une interface moderne, sans être lié à Windows. Tout ce qu'une base contient vit dans **un seul fichier**, une simple base SQLite que n'importe quel outil SQLite peut encore ouvrir.

> **État : développement précoce.** Les étapes A à F sont terminées dans la préversion 0.9.3, import Access compris. Attendez-vous à des changements incompatibles avant la 1.0.

## Captures d'écran

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="Formulaire avec sous-formulaire" width="440"><br><sub>Formulaire avec sous-formulaire</sub></td><td align="center"><img src="../images/report-preview.png" alt="Aperçu d'un état avec regroupement et sous-totaux" width="440"><br><sub>Aperçu d'un état avec regroupement et sous-totaux</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="Mode Création d'un état et feuille de propriétés" width="440"><br><sub>Mode Création d'un état et feuille de propriétés</sub></td><td align="center"><img src="../images/query-design.png" alt="Création de requête" width="440"><br><sub>Création de requête</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="Relations" width="440"><br><sub>Relations</sub></td><td align="center"><img src="../images/datasheet.png" alt="Feuille de données triée et filtrée" width="440"><br><sub>Feuille de données triée et filtrée</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="Concepteur de macros et catalogue d'actions" width="440"><br><sub>Concepteur de macros et catalogue d'actions</sub></td></tr>
</table>

## Pourquoi

Les personnes qui gèrent des données structurées sur un poste de bureau finissent généralement avec :

- **Excel**, qui n'est pas conçu pour la saisie par formulaire ni pour les données liées ;
- **Access**, qui fait le travail mais ne fonctionne que sous Windows et risque la corruption du fichier lorsqu'il est partagé sur un réseau.

L'objectif : un bon utilisateur d'Excel, sans écrire de code, construit en un après-midi une petite application de saisie — tables liées, formulaire de saisie, requête filtrée, état PDF imprimé — et l'envoie à un collègue.

## Principes

- **Familier.** Les mêmes familles d'objets et les mêmes concepts qu'Access : mode Création et mode exécution pour chaque objet, grille de requête QBE, Feuille de données, feuilles de propriétés.
- **Vos données restent à vous.** Un fichier `.basecraft` est une base SQLite ordinaire. Les tables utilisateur sont de vraies tables SQLite portant les noms que vous avez choisis ; BaseCraft n'ajoute jamais de fonctions ni de collations personnalisées dans le schéma.
- **Sûr par défaut.** Aucune perte de données après un plantage ; le code et les macros d'un fichier reçu ne s'exécutent pas sans votre accord.
- **Rien à installer pour un usage individuel.** Pas de serveur, pas de Python, pas d'environnement d'exécution supplémentaire.
- **Multilingue.** Interface en 11 langues (anglais, français, espagnol, allemand, italien, portugais, néerlandais, polonais, japonais, chinois, coréen), et toute autre langue par un fichier de langue (voir [docs/translating.md](../translating.md)) ; les expressions s'affichent en français ou en anglais.

## Ce qui fonctionne aujourd'hui

- Création et ouverture de fichiers `.basecraft`, avec format versionné et migrations
- Verrou d'écriture avec battement de cœur ; une seconde machine ouvre le fichier en lecture seule
- Détection des partages réseau et des dossiers synchronisés (OneDrive, Dropbox…)
- Tables : mode Création (types de champ, clés, index multichamps, règle de validation de table, modifications sans perte), onglet Champs de la table depuis la Feuille de données
- Feuille de données : saisie, tri, filtres, Rechercher, suppression, enregistrement par ligne
- Propriétés de champ : Format, Valeur par défaut, Règle de validation et Message si erreur, Masque de saisie, champs de liste de choix
- Fenêtre Relations avec intégrité référentielle et cascades ; Générateur d'expressions
- Moteur d'expressions à la sémantique Access (analyseur, évaluateur, générateur SQLite, fonctions de domaine RechDom, CpteDom, SomDom…)
- Requêtes : grille QBE et mode SQL, requêtes Sélection, Regroupement, Paramètres et Action
- Formulaires : mode Création, Feuille de propriétés, contrôles, Formulaire simple, Formulaires continus, Feuille de données, sous-formulaires maître/détail, Formulaire automatique
- États : concepteur par sections, regroupements et totaux, Aperçu avant impression, export PDF et impression, État automatique ; noms de contrôles dans les expressions, Cumul, Masquer les doublons, Filtre, Trier par, règles des en-têtes et pieds de page et événements Sur page, Sur retour et Sur erreur comme dans Access (voir [Reports](../reports.md))
- Import : fichiers texte (délimités et à largeur fixe) et Excel ; export : fichiers texte, Excel, XML, PDF, RTF Word, HTML, dBASE, publipostage Word, base de données ODBC et un objet vers Access ; Importations enregistrées et Exportations enregistrées ; Couper, Copier et Coller des objets
- Tables liées : lier les tables d'un autre fichier BaseCraft ou d'un fichier SQLite, Gestionnaire de tables liées
- Fichiers texte liés (CSV, délimités, largeur fixe) et feuilles Excel (`.xlsx`) : en lecture seule, actualisés quand le fichier change (voir [docs/linked-files.md](../linked-files.md))
- Export vers Access : Fichier › Enregistrer sous › Base de données Access (`.accdb`) écrit les tables, les données, les relations, les requêtes, les formulaires, les états, les macros et le code VBA. Il faut Windows avec Microsoft Access ; les autres systèmes écrivent un dossier à terminer sur un tel PC
- Dans un navigateur web (expérimental) : formulaires et états utilisés dans Chrome ou Edge, servis par votre PC (Fichier › Servir sur le réseau) ou par un serveur avec Docker ou Node.js (voir [docs/web.md](../web.md))
- Ligne de commande : `basecraft-cli` crée et modifie des bases à partir d'un script JSON, pour les scripts et les agents d'IA (voir [docs/command-line.md](../command-line.md), en anglais)
- Enregistrer sous, Compacter et réparer ; association du type de fichier `.basecraft`
- Ruban, volet de navigation, onglets, thèmes clair et sombre
- Fichier › Options : paramètres du poste de travail (confirmations, bases récentes, dernière base au démarrage, dossier par défaut) et options de la base (menus, menus contextuels, touches spéciales, barre d'état, onglets, compactage à la fermeture), ainsi que les touches Entrée et de direction, le quadrillage, la largeur et la police des feuilles de données, les années sur quatre chiffres et les valeurs par défaut de Rechercher, les valeurs par défaut des concepteurs d'objets (type et taille des nouveaux champs, index automatique, jointure automatique, polices des concepteurs, mode de sélection) et les marges d'impression par défaut, la correction automatique de nom (suivi, exécution et historique des renommages) et les options de mise à jour des propriétés

## Feuille de route

| Étape | Contenu |
|---|---|
| **A — Remplacer Excel** ✅ | Tables, relations et expressions, requêtes (QBE + SQL), formulaires, états avec export PDF, import et export CSV/Excel, programmes d'installation |
| **B — Automatiser et distribuer** ✅ | Événements, macros, AutoExec, mode exécution (`.basecraftr` : exécuter une base sans accès à la conception) |
| **C — Travailler ensemble** ✅ | Tables liées vers PostgreSQL, SQL Server, SQLite et Access ; base de données scindée et fichier de données partagé avec verrouillage optimiste ; requêtes directes ; assistant de migration vers un serveur |
| **D — Python** ✅ | Code Python (Pyodide) à la place de VBA, avec les objets BaseCraft : modules, fenêtre Exécution, événements, fonctions Python dans les expressions, conversion des macros en Python |
| **E — Import Access** ✅ | Tables, données, relations, requêtes, formulaires, états et macros depuis `.mdb` / `.accdb`, tables liées reliées, VBA converti en Python (ce qui ne se convertit pas est marqué d'un TODO), avec un rapport d'import ; tout est lu dans le fichier lui-même, sous Windows, macOS et Linux (un projet VBA protégé n'est pas lu) ; Microsoft Access (Windows) ou un dossier d'export fait avec lui restent possibles |
| **F — Dernières fonctions des formulaires et états** ✅ | Ordre de tabulation, thèmes, images, graphiques (ECharts) |
| **G — Exécution dans le navigateur** (expérimental, 0.9.0) | Formulaires et états utilisés dans un navigateur web (sans conception), sur une base PostgreSQL ou SQL Server, avec comptes et droits |

Non prévus : l'exécution du VBA (il est traduit en Python à l'import), la conception simultanée par plusieurs personnes, la conception dans un navigateur web, une version mobile.

## Téléchargement

BaseCraft est gratuit et open source ([AGPL-3.0](../../LICENSE)). Les versions préliminaires pour Windows, macOS et Linux sont sur la [page des Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). Ce sont de premières préversions : conservez des sauvegardes de vos données importantes.

- **Windows :** `BaseCraft-x.y.z-win-x64.exe` (programme d'installation) ou `.zip` (portable). Les versions sont signées par SARL IN SET. Le certificat étant récent, Windows SmartScreen peut encore vous avertir pendant un certain temps : choisissez *Informations complémentaires*, puis *Exécuter quand même*.
- **macOS (Apple silicon) :** `BaseCraft-x.y.z-mac-arm64.dmg` ou `.zip`, signées et notarisées par Apple. macOS l'ouvre sans avertissement (vérifié sur un Mac avec la version 0.8.0).
- **Linux :** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (rendez-le exécutable, puis lancez-le) ou `.tar.gz`. Également pour ARM64 : `-linux-arm64.deb`, `-linux-arm64.AppImage` et `-linux-arm64.tar.gz`. **Pas encore testé sur une machine ARM :** merci de signaler tout problème dans les issues.

### Mode exécution : fichiers `.basecraftr`

Comme le `.accdr` d'Access, une base enregistrée avec l'extension **`.basecraftr`** s'ouvre en **mode exécution** dans BaseCraft : pas de mode Création, pas d'outils de conception, pas d'import Access, mode exécution toujours actif, et aucun contournement des options de démarrage par la touche Maj. C'est le même format de fichier que `.basecraft` (une base SQLite ordinaire) : BaseCraft est donc la seule chose que vos utilisateurs ont à installer. BaseCraft est gratuit.

1. **Préparez la base** dans BaseCraft, sous Fichier › Options › Base de données active : renseignez **Titre de l'application**, choisissez dans **Afficher le formulaire** le formulaire affiché à l'ouverture, et décochez **Afficher le volet de navigation** si les utilisateurs doivent rester dans vos formulaires. Une macro nommée `AutoExec` s'exécute à chaque ouverture, après le formulaire de démarrage.
2. **Prévisualisez-la :** cochez **Ouvrir en mode exécution**, puis fermez et rouvrez la base. Maintenez Maj pendant l'ouverture pour contourner les options de démarrage.
3. **Enregistrez-la pour l'exécution :** Fichier › **Enregistrer pour le runtime (.basecraftr)**. BaseCraft écrit une copie vérifiée et laisse votre propre base ouverte ; conservez votre fichier `.basecraft` pour la conception.
4. **Donnez le fichier `.basecraftr`** à ses utilisateurs, qui installent BaseCraft depuis la [page Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). Un double-clic l'ouvre en mode exécution (BaseCraft enregistre `.basecraftr` ; sous Linux, il déclare `application/x-basecraft-runtime`).
5. **Macros et requêtes Action :** chaque utilisateur clique une fois sur **Activer le contenu**, ou un administrateur approuve le dossier (voir plus bas).
6. **Plusieurs utilisateurs :** fractionnez la base avec **Fractionner la base de données**, puis placez le fichier de données et l'application frontale sur un partage. Enregistrez l'application frontale pour l'exécution ; BaseCraft ouvre une application frontale `.basecraftr` située sur un partage depuis une copie locale ; remplacez-la sur le partage et chaque poste prend la nouvelle version à sa prochaine ouverture.
7. **Après une mise à jour de BaseCraft :** ouvrez une fois le fichier `.basecraft` pour le mettre à niveau, puis enregistrez-le de nouveau pour l'exécution. Une base `.basecraftr` ne met jamais à niveau le format et est refusée lorsqu'elle en a besoin.

Le mode exécution empêche les modifications de conception ; il ne protège pas les données. Un fichier `.basecraftr` reste une base SQLite ordinaire et, sauf si la base le masque, le volet de navigation liste tous les objets. Dans Access, on renomme `.accdb` en `.accdr` ; dans BaseCraft, on utilise Fichier › Enregistrer pour l'exécution, qui écrit une copie vérifiée (`VACUUM INTO`) et garde votre fichier `.basecraft` ouvert pour la conception.


### Macros, requêtes Action et dossiers approuvés

Les requêtes Action, Python et les actions de macro qui écrivent ou sortent de la base (DéfinirValeur, ExécuterSQL, ExécuterCode, Avertissements, Écho, importations et exportations, courrier, impression, ouverture d'un module, copie, suppression, renommage ou enregistrement d'objets) d'une base que vous ouvrez sont bloquées tant que vous n'avez pas cliqué sur **Activer le contenu** (« Activer le contenu ») dans la barre de sécurité, ou que le fichier ne se trouve pas dans un dossier qu'un administrateur a approuvé. Comme dans Access, une macro qui n'utilise que des actions sûres (ouvrir un formulaire ou un état, boîte de message, filtres, variables temporaires…) s'exécute tout de suite, AutoExec comprise. Les bases créées avant la 0.3 qui contiennent déjà des requêtes Action enregistrées demandent une fois.

Les administrateurs listent les dossiers approuvés dans un fichier système que BaseCraft ne fait que lire :

- Windows : `%ProgramData%\BaseCraft\trust.json`
- macOS : `/Library/Application Support/BaseCraft/trust.json`
- Linux : `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Créez le dossier contenant ce fichier avec un droit d'écriture réservé aux administrateurs, sinon n'importe quel utilisateur pourrait approuver ses propres dossiers.

### Avis de nouvelle version

BaseCraft ne contacte jamais le réseau de lui-même. Au premier démarrage, il demande une fois, sans obligation, si vous voulez être averti quand une nouvelle version est disponible. La réponse est Non tant que vous n'avez pas dit Oui ; vous pouvez la changer dans Fichier › Options › Générales › Nouvelles versions, où se trouve aussi **Vérifier maintenant**. Quand c'est activé, BaseCraft demande à GitHub la liste publique des versions de ce dépôt (`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`), une fois par jour au plus, depuis son processus principal : aucun cookie, aucun identifiant, un `User-Agent` générique, 10 secondes et 1 Mo au plus. Rien sur vous ni sur vos bases de données n'est envoyé ; GitHub voit votre adresse IP, comme pour toute page web. Un échec est silencieux. Quand une version plus récente existe, un bandeau discret l'indique, avec **Nouveautés** (ouvre la page de cette version dans votre navigateur), **Plus tard** et **Ignorer cette version**. BaseCraft ne télécharge ni n'installe rien. Une version dont les notes contiennent le repère `<!-- basecraft:important -->` (perte de données ou sécurité) reçoit un bandeau plus visible, qu'on ne peut pas ignorer définitivement. Les bases runtime (`.basecraftr`), la ligne de commande, le serveur web et les navigateurs ne vérifient jamais. Un administrateur désactive l'avis pour tous avec `"updateCheck": false` dans le fichier des dossiers approuvés ci-dessus.

## Compiler depuis les sources

Prérequis : [Node.js](https://nodejs.org/) 24 ou supérieur (BaseCraft utilise le module intégré `node:sqlite`).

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

Pile technique : Electron, React, TypeScript, Vite, Glide Data Grid, SQLite.

## Documentation

- [Maquettes de l'interface](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## Licence

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access est une marque de Microsoft Corporation. BaseCraft est un projet indépendant, non affilié à Microsoft ni approuvé par celle-ci.
