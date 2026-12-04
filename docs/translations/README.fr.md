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

> **État : développement précoce.** Les étapes A à F sont terminées dans la préversion 0.7.0, import Access compris. Attendez-vous à des changements incompatibles avant la 1.0.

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
- **Sûr par défaut.** Aucune perte de données après un plantage ; un fichier reçu par e-mail ne peut pas nuire à votre machine.
- **Rien à installer pour un usage individuel.** Pas de serveur, pas de Python, pas d'environnement d'exécution supplémentaire.
- **Multilingue.** Interface en 11 langues (anglais, français, espagnol, allemand, italien, portugais, néerlandais, polonais, japonais, chinois, coréen) ; les expressions s'affichent en français ou en anglais.

## Ce qui fonctionne aujourd'hui

- Création et ouverture de fichiers `.basecraft`, avec format versionné et migrations
- Verrou d'écriture avec battement de cœur ; une seconde machine ouvre le fichier en lecture seule
- Détection des partages réseau et des dossiers synchronisés (OneDrive, Dropbox…)
- Tables : mode Création (types de champ, clés, index multichamps, règle de validation de table, modifications sans perte), onglet Champs de la table depuis la Feuille de données
- Feuille de données : saisie, tri, filtres, Rechercher, suppression, enregistrement par ligne
- Propriétés de champ : Format, Valeur par défaut, Règle de validation et Message si erreur, Masque de saisie, champs de liste de choix
- Fenêtre Relations avec intégrité référentielle et cascades ; Générateur d'expressions
- Moteur d'expressions à la sémantique Access (analyseur, évaluateur, générateur SQLite)
- Requêtes : grille QBE et mode SQL, requêtes Sélection, Regroupement, Paramètres et Action
- Formulaires : mode Création, Feuille de propriétés, contrôles, Formulaire simple, Formulaires continus, Feuille de données, sous-formulaires maître/détail, Formulaire automatique
- États : concepteur par sections, regroupements et totaux, Aperçu avant impression, export PDF et impression, État automatique
- Import : fichiers texte (délimités et à largeur fixe) et Excel ; export : fichiers texte et Excel ; Couper, Copier et Coller des objets
- Tables liées : lier les tables d'un autre fichier BaseCraft ou d'un fichier SQLite, Gestionnaire de tables liées
- Fichiers texte liés (CSV, délimités, largeur fixe) et feuilles Excel (`.xlsx`) : en lecture seule, actualisés quand le fichier change (voir [docs/linked-files.md](../linked-files.md))
- Enregistrer sous, Compacter et réparer ; association du type de fichier `.basecraft`
- Ruban, volet de navigation, onglets, thèmes clair et sombre
- Fichier › Options : paramètres du poste de travail (confirmations, bases récentes, dernière base au démarrage, dossier par défaut) et options de la base (menus, menus contextuels, touches spéciales, barre d'état, onglets, compactage à la fermeture), ainsi que les touches Entrée et de direction, le quadrillage, la largeur et la police des feuilles de données, les années sur quatre chiffres et les valeurs par défaut de Rechercher, les valeurs par défaut des concepteurs d'objets (type et taille des nouveaux champs, index automatique, jointure automatique, polices des concepteurs, mode de sélection) et les marges d'impression par défaut, la correction automatique de nom (suivi, exécution et historique des renommages) et les options de mise à jour des propriétés

## Feuille de route

| Étape | Contenu |
|---|---|
| **A — Remplacer Excel** ✅ | Tables, relations et expressions, requêtes (QBE + SQL), formulaires, états avec export PDF, import et export CSV/Excel, programmes d'installation |
| **B — Automatiser et distribuer** ✅ | Événements, macros, AutoExec, BaseCraft Runtime (exécuter une base sans accès à la conception) |
| **C — Travailler ensemble** ✅ | Tables liées vers PostgreSQL, SQL Server, SQLite et Access ; base de données scindée et fichier de données partagé avec verrouillage optimiste ; requêtes directes ; assistant de migration vers un serveur |
| **D — Python** ✅ | Code Python (Pyodide) à la place de VBA, avec les objets BaseCraft : modules, fenêtre Exécution, événements, fonctions Python dans les expressions, conversion des macros en Python |
| **E — Import Access** ✅ | Tables, données, relations, requêtes, formulaires, états et macros depuis `.mdb` / `.accdb`, tables liées reliées, VBA conservé en Python commenté, avec un rapport d'import ; les formulaires, états, macros et modules sont lus par Microsoft Access lui-même (Windows avec Access installé), ou depuis un dossier d'export fait sur un tel PC ; les requêtes sont lues dans le fichier lui-même à partir de la 0.8.0 (avant, par Access aussi) |
| **F — Dernières fonctions des formulaires et états** ✅ | Ordre de tabulation, thèmes, images, graphiques (ECharts) |
| **G — Exécution dans le navigateur** (0.9.0) | Formulaires et états utilisés dans un navigateur web (sans conception), sur une base PostgreSQL ou SQL Server, avec comptes et droits |

Non prévus : l'exécution du VBA (il est traduit en Python à l'import à partir de la 0.8.0), la conception simultanée par plusieurs personnes, la conception dans un navigateur web, une version mobile.

## Téléchargement

BaseCraft est gratuit et open source ([AGPL-3.0](../../LICENSE)). Les versions préliminaires pour Windows, macOS et Linux sont sur la [page des Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). Ce sont de premières préversions : conservez des sauvegardes de vos données importantes.

- **Windows :** `BaseCraft-x.y.z-win-x64.exe` (programme d'installation) ou `.zip` (portable). Les versions sont signées par SARL IN SET. Le certificat étant récent, Windows SmartScreen peut encore vous avertir pendant un certain temps : choisissez *Informations complémentaires*, puis *Exécuter quand même*.
- **macOS (Apple silicon) :** `BaseCraft-x.y.z-mac-arm64.dmg` ou `.zip`. **Pas encore testé sur un Mac :** ces versions sont produites par l'intégration continue mais personne ne les a exécutées ; merci de signaler tout problème dans les issues. Elles ne sont pas non plus notarisées : après avoir copié BaseCraft dans Applications, exécutez une fois `xattr -dr com.apple.quarantine /Applications/BaseCraft.app`, sinon macOS signale l'application comme endommagée.
- **Linux :** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (rendez-le exécutable, puis lancez-le) ou `.tar.gz`. À partir de la 0.8.0, également pour ARM64 : `-linux-arm64.deb`, `-linux-arm64.AppImage` et `-linux-arm64.tar.gz`. **Pas encore testé sur une machine ARM :** merci de signaler tout problème dans les issues.

### BaseCraft Runtime

BaseCraft Runtime exécute une base sans accès à la conception : pas de mode Création, pas d'outils de conception. Vous pouvez le donner aux personnes qui ne font qu'utiliser vos bases. Il est gratuit, comme l'application complète. C'est un produit distinct, avec son propre programme d'installation, `BaseCraft-Runtime-x.y.z-<os>-<arch>`, pour Windows (`.exe` ou `.zip`), Linux (`.deb`, `.AppImage` ou `.tar.gz`) et macOS sur Apple Silicon (`.dmg` ou `.zip`). Les deux produits peuvent être installés côte à côte.

- **Windows :** l'application complète conserve `.basecraft` : lorsque les deux produits sont installés, un double-clic ouvre l'application complète, quel que soit l'ordre d'installation, avec une exception : si le Runtime a été installé pour l'utilisateur courant seulement et l'application complète pour tous les utilisateurs, c'est le Runtime qui ouvre le fichier. BaseCraft Runtime figure sous *Ouvrir avec* (« Ouvrir avec »). Il n'ouvre les fichiers `.basecraft` par double-clic que s'il est installé seul. Si vous désinstallez l'application complète et gardez le Runtime, Windows demande quelle application utiliser au prochain double-clic : choisissez BaseCraft Runtime.
- **Linux :** les deux produits déclarent `application/x-basecraft`. C'est l'environnement de bureau qui choisit le défaut ; pour le voir ou le modifier, exécutez `xdg-mime query default application/x-basecraft` ou `xdg-mime default basecraft.desktop application/x-basecraft` (`basecraft-runtime.desktop` pour le Runtime).
- **macOS :** comme l'application complète, le Runtime n'est ni signé ni notarisé, et pas encore testé sur un Mac ; après l'avoir copié, lancez une fois `xattr -dr com.apple.quarantine "/Applications/BaseCraft Runtime.app"`. Il se déclare comme application secondaire pour les fichiers `.basecraft` : l'application complète reste celle par défaut, *Lire les informations › Ouvrir avec* permet de changer.

#### Distribuer une base avec BaseCraft Runtime

1. **Préparez la base** dans BaseCraft (l'application complète), sous Fichier › Options › Base de données active : renseignez **Titre de l'application**, choisissez dans **Afficher le formulaire** le formulaire affiché à l'ouverture, et décochez **Afficher le volet de navigation** si les utilisateurs doivent rester dans vos formulaires. Une macro nommée `AutoExec` s'exécute à chaque ouverture, après le formulaire de démarrage.
2. **Prévisualisez** sans le Runtime : cochez **Ouvrir en mode exécution**, puis fermez et rouvrez la base. Maintenez Maj pendant l'ouverture pour contourner les options de démarrage ; BaseCraft Runtime n'a pas ce contournement.
3. **Installez BaseCraft Runtime** sur chaque poste, depuis la [page Releases](https://github.com/gdsolutions-dev/BaseCraft/releases).
4. **Donnez le fichier `.basecraft`** à ses utilisateurs. Ils l'ouvrent par double-clic si le Runtime est installé seul, par *Ouvrir avec* sinon.
5. **Macros et requêtes Action :** chaque utilisateur clique une fois sur **Activer le contenu**, ou un administrateur approuve le dossier (voir plus bas).
6. **Plusieurs utilisateurs :** fractionnez la base avec **Fractionner la base de données**, puis placez le fichier de données et l'application frontale sur un partage. Le Runtime ouvre l'application frontale depuis une copie locale ; remplacez-la sur le partage et chaque poste prend la nouvelle version à sa prochaine ouverture.
7. **Après une mise à jour de BaseCraft :** ouvrez la base une fois avec l'application complète. BaseCraft Runtime ne met jamais à niveau le format d'une base et refuse une base qui en a besoin.

BaseCraft Runtime empêche les modifications de conception ; il ne protège pas les données. Un fichier `.basecraft` reste une base SQLite ordinaire et, sauf si la base le masque, le volet de navigation liste tous les objets.

### Macros, requêtes Action et dossiers approuvés

Les macros et les requêtes Action d'une base que vous ouvrez sont désactivées tant que vous n'avez pas cliqué sur **Activer le contenu** (« Activer le contenu ») dans la barre de sécurité, ou que le fichier ne se trouve pas dans un dossier qu'un administrateur a approuvé. Les bases créées avant la 0.3 qui contiennent déjà des requêtes Action enregistrées demandent une fois.

Les administrateurs listent les dossiers approuvés dans un fichier système que BaseCraft ne fait que lire :

- Windows : `%ProgramData%\BaseCraft\trust.json`
- macOS : `/Library/Application Support/BaseCraft/trust.json`
- Linux : `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Créez le dossier contenant ce fichier avec un droit d'écriture réservé aux administrateurs, sinon n'importe quel utilisateur pourrait approuver ses propres dossiers.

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
npm run dist:runtime:win   # BaseCraft Runtime installer and zip, in dist-runtime/ (run on Windows)
npm run dist:runtime:linux # BaseCraft Runtime .deb, AppImage and tar.gz (x64 and ARM64), in dist-runtime/ (run on Linux)
```

Pile technique : Electron, React, TypeScript, Vite, Glide Data Grid, SQLite.

## Documentation

- [Maquettes de l'interface](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## Licence

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access est une marque de Microsoft Corporation. BaseCraft est un projet indépendant, non affilié à Microsoft ni approuvé par celle-ci.
