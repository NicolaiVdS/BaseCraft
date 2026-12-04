<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>El banco de trabajo de bases de datos de escritorio; una aplicación de código abierto en el espíritu de Microsoft Access.</strong><br>
Crea tablas, consultas, formularios e informes en un único archivo que sigue siendo una base de datos SQLite normal.<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="licencia: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="escrito en TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="funciona en Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="sin cuenta, sin telemetría" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="última versión" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Sitio web</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">Descargar</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">Maquetas de la interfaz</a></p>

<img src="../images/screenshot.png" alt="Formulario de menú de inicio de una base de ejemplo de BaseCraft, con botones y un gráfico de ventas" width="900">

</div>

BaseCraft recupera la forma de construir pequeñas aplicaciones de datos al estilo Access (tablas, consultas, formularios, informes, macros y código) con una interfaz moderna y sin depender de Windows. Todo lo que contiene una base de datos vive en **un único archivo**, que es una base de datos SQLite normal que cualquier herramienta SQLite puede seguir abriendo.

> **Estado: desarrollo temprano.** Las etapas A a F están completas en la versión preliminar 0.7.0, con la importación de Access incluida. Se esperan cambios incompatibles antes de la 1.0.

## Capturas de pantalla

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="Formulario con subformulario" width="440"><br><sub>Formulario con subformulario</sub></td><td align="center"><img src="../images/report-preview.png" alt="Vista previa de informe con agrupación y subtotales" width="440"><br><sub>Vista previa de informe con agrupación y subtotales</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="Vista Diseño de informe y hoja de propiedades" width="440"><br><sub>Vista Diseño de informe y hoja de propiedades</sub></td><td align="center"><img src="../images/query-design.png" alt="Diseño de consulta" width="440"><br><sub>Diseño de consulta</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="Relaciones" width="440"><br><sub>Relaciones</sub></td><td align="center"><img src="../images/datasheet.png" alt="Hoja de datos ordenada y filtrada" width="440"><br><sub>Hoja de datos ordenada y filtrada</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="Diseñador de macros y catálogo de acciones" width="440"><br><sub>Diseñador de macros y catálogo de acciones</sub></td></tr>
</table>

## Por qué

Quienes gestionan datos estructurados en el escritorio suelen acabar con:

- **Excel**, que no está pensado para la entrada de datos mediante formularios ni para datos relacionados;
- **Access**, que cumple su función pero solo funciona en Windows y es propenso a la corrupción de archivos cuando se comparte en red.

El objetivo: que un buen usuario de Excel, sin escribir código, construya en una tarde una pequeña aplicación de entrada de datos (tablas relacionadas, un formulario de entrada, una consulta filtrada, un informe en PDF para imprimir) y se la envíe a un compañero.

## Principios

- **Familiar.** Las mismas familias de objetos y conceptos que en Access: vista Diseño y vista de ejecución para cada objeto, cuadrícula de consulta QBE, Hoja de datos, hojas de propiedades.
- **Tus datos siguen siendo tuyos.** Un archivo `.basecraft` es una base de datos SQLite corriente. Las tablas de usuario son tablas SQLite reales con los nombres que elegiste; BaseCraft nunca incluye funciones ni colaciones personalizadas en el esquema.
- **Seguro por defecto.** Sin pérdida de datos tras un fallo; un archivo recibido por correo electrónico no puede dañar tu equipo.
- **Nada que instalar para uso individual.** Sin servidor, sin Python, sin entorno de ejecución adicional.
- **Multilingüe.** Interfaz en 11 idiomas (inglés, francés, español, alemán, italiano, portugués, neerlandés, polaco, japonés, chino, coreano); las expresiones se muestran en francés o en inglés.

## Qué funciona hoy

- Crear y abrir archivos `.basecraft`, con formato versionado y migraciones
- Bloqueo de escritura con latido; un segundo equipo abre el archivo en solo lectura
- Detección de recursos compartidos de red y carpetas sincronizadas (OneDrive, Dropbox…)
- Tablas: vista Diseño (tipos de campo, claves, índices de varios campos, regla de validación de la tabla, cambios sin pérdida), pestaña Campos de tabla desde la Hoja de datos
- Hoja de datos: entrada, ordenación, filtros, Buscar, eliminación, guardado por fila
- Propiedades de campo: Formato, Valor predeterminado, Regla de validación y Texto de validación, Máscara de entrada, campos de búsqueda
- Ventana Relaciones con integridad referencial y cascadas; Generador de expresiones
- Motor de expresiones con la semántica de Access (analizador, evaluador, generador SQLite)
- Consultas: cuadrícula QBE y vista SQL, consultas de selección, de agrupación, con parámetros y de acción
- Formularios: vista Diseño, Hoja de propiedades, controles, Formulario simple, Formularios continuos, Hoja de datos, subformularios maestro/detalle, AutoFormulario
- Informes: diseñador de bandas, agrupación y totales, Vista previa de impresión, exportación a PDF e impresión, AutoInforme
- Importación: archivos de texto (delimitados y de ancho fijo) y Excel; exportación: archivos de texto y Excel; Cortar, Copiar y Pegar objetos
- Tablas vinculadas: vincula las tablas de otro archivo BaseCraft o de un archivo SQLite, Administrador de tablas vinculadas
- Archivos de texto vinculados (CSV, delimitados, de ancho fijo) y hojas de Excel (`.xlsx`): de solo lectura, se actualizan cuando cambia el archivo (véase [docs/linked-files.md](../linked-files.md))
- Guardar como, Compactar y reparar; asociación de archivos `.basecraft`
- Cinta de opciones, panel de navegación, pestañas, temas claro y oscuro
- Archivo › Opciones: ajustes del equipo (confirmaciones, bases de datos recientes, última base de datos al iniciar, carpeta predeterminada) y opciones de la base de datos (menús, menús contextuales, teclas especiales, barra de estado, pestañas, compactar al cerrar), además de las teclas Entrar y de dirección, las líneas de cuadrícula, el ancho y la fuente de las hojas de datos, los años de cuatro dígitos y los valores predeterminados de Buscar, los valores predeterminados de los diseñadores de objetos (tipo y tamaño de los campos nuevos, AutoIndex, AutoJoin, fuentes de los diseñadores, comportamiento de selección) y los márgenes de impresión predeterminados, la corrección automática de nombres (seguimiento, aplicación y registro de los cambios de nombre) y las opciones de actualización de propiedades

## Hoja de ruta

| Etapa | Contenido |
|---|---|
| **A — Sustituir Excel** ✅ | Tablas, relaciones y expresiones, consultas (QBE + SQL), formularios, informes con exportación a PDF, importación y exportación CSV/Excel, instaladores |
| **B — Automatizar y distribuir** ✅ | Eventos, macros, AutoExec, BaseCraft Runtime (ejecutar una base de datos sin acceso al diseño) |
| **C — Trabajar en equipo** ✅ | Tablas vinculadas en PostgreSQL, SQL Server, SQLite y Access; base de datos dividida y archivo de datos compartido con bloqueo optimista; consultas de paso a través; asistente de migración a un servidor |
| **D — Python** ✅ | Código Python (Pyodide) en lugar de VBA, con objetos de BaseCraft: módulos, ventana Inmediato, eventos, funciones Python en expresiones, convertir macros a Python |
| **E — Importación de Access** ✅ | Tablas, datos, relaciones, consultas, formularios, informes y macros desde `.mdb` / `.accdb`, tablas vinculadas revinculadas, VBA conservado como Python comentado, con un informe de importación; los formularios, informes, macros y módulos los lee el propio Microsoft Access (Windows con Access instalado), o se toma de una carpeta de exportación hecha en un PC así; las consultas se leen del propio archivo a partir de la 0.8.0 (antes, también con Access) |
| **F — Últimas funciones de formularios e informes** ✅ | Orden de tabulación, temas, imágenes, gráficos (ECharts) |
| **G — Ejecución en el navegador** (0.9.0) | Formularios e informes usados en un navegador web (sin diseño), sobre un back-end PostgreSQL o SQL Server, con cuentas y permisos |

No previsto: ejecutar VBA (a partir de la 0.8.0 se traduce a Python al importar), diseño simultáneo por varias personas, diseño en un navegador web, una versión móvil.

## Descarga

BaseCraft es gratuito y de código abierto ([AGPL-3.0](../../LICENSE)). Las compilaciones preliminares para Windows, macOS y Linux están en la [página de Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). Son versiones preliminares tempranas: conserva copias de seguridad de los datos importantes.

- **Windows:** `BaseCraft-x.y.z-win-x64.exe` (instalador) o `.zip` (portátil). Las compilaciones están firmadas por SARL IN SET. Como el certificado es nuevo, es posible que Windows SmartScreen siga mostrando una advertencia durante un tiempo: elige *Más información* y después *Ejecutar de todas formas*.
- **macOS (Apple silicon):** `BaseCraft-x.y.z-mac-arm64.dmg` o `.zip`. **Aún no probado en un Mac:** estas compilaciones las genera la CI pero nadie las ha ejecutado; informa de cualquier problema en las issues. Tampoco están notarizadas: tras copiar BaseCraft a Aplicaciones, ejecuta una vez `xattr -dr com.apple.quarantine /Applications/BaseCraft.app`, o macOS indicará que la aplicación está dañada.
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (hazlo ejecutable y ejecútalo) o `.tar.gz`. A partir de la 0.8.0, también para ARM64: `-linux-arm64.deb`, `-linux-arm64.AppImage` y `-linux-arm64.tar.gz`. **Aún no probado en un equipo ARM:** informa de cualquier problema en las issues.

### BaseCraft Runtime

BaseCraft Runtime ejecuta una base de datos sin acceso al diseño: sin vista Diseño ni herramientas de diseño. Puedes dárselo a quienes solo utilizan tus bases. Es gratuito, como la aplicación completa. Es un producto independiente con su propio instalador, `BaseCraft-Runtime-x.y.z-<os>-<arch>`, para Windows (`.exe` o `.zip`), Linux (`.deb`, `.AppImage` o `.tar.gz`) y macOS en Apple Silicon (`.dmg` o `.zip`). Ambos productos pueden instalarse en paralelo.

- **Windows:** la aplicación completa conserva `.basecraft`: cuando ambos productos están instalados, un doble clic abre la aplicación completa, sea cual sea el orden de instalación, con una excepción: si el Runtime se instaló solo para el usuario actual y la aplicación completa para todos los usuarios, el Runtime abre el archivo. BaseCraft Runtime aparece en *Abrir con* (« Ouvrir avec »). Solo abre archivos `.basecraft` con doble clic cuando está instalado solo. Si desinstalas la aplicación completa y conservas el Runtime, Windows preguntará qué aplicación usar en el siguiente doble clic: elige BaseCraft Runtime.
- **Linux:** ambos productos declaran `application/x-basecraft`. El escritorio elige el predeterminado; para verlo o cambiarlo, ejecuta `xdg-mime query default application/x-basecraft` o `xdg-mime default basecraft.desktop application/x-basecraft` (`basecraft-runtime.desktop` para el Runtime).
- **macOS:** como la aplicación completa, el Runtime no está firmado ni notarizado y aún no se ha probado en un Mac; después de copiarlo, ejecuta una vez `xattr -dr com.apple.quarantine "/Applications/BaseCraft Runtime.app"`. Se declara como aplicación alternativa para los archivos `.basecraft`: la aplicación completa sigue siendo la predeterminada, y *Obtener información › Abrir con* permite cambiarla.

#### Distribuir una base con BaseCraft Runtime

1. **Prepare la base** en BaseCraft (la aplicación completa), en Archivo › Opciones › Base de datos actual: indique el **Título de la aplicación**, elija en **Mostrar formulario** el formulario que aparece al abrir y desmarque **Mostrar el panel de navegación** si los usuarios deben permanecer en sus formularios. Una macro llamada `AutoExec` se ejecuta en cada apertura, después del formulario de inicio.
2. **Haga una vista previa** sin el Runtime: marque **Abrir en modo de ejecución**, luego cierre y vuelva a abrir la base. Mantenga pulsada la tecla Mayús al abrir para omitir las opciones de inicio; BaseCraft Runtime no tiene esta omisión.
3. **Instale BaseCraft Runtime** en cada puesto, desde la [página Releases](https://github.com/gdsolutions-dev/BaseCraft/releases).
4. **Entregue el archivo `.basecraft`** a sus usuarios. Lo abren con doble clic si el Runtime está instalado solo, o con *Abrir con* en caso contrario.
5. **Macros y consultas de acción:** cada usuario hace clic una vez en **Habilitar contenido**, o un administrador declara la carpeta como de confianza (véase más abajo).
6. **Varios usuarios:** divida la base con **Dividir base de datos** y coloque el archivo de datos y la aplicación cliente en un recurso compartido. El Runtime abre la aplicación cliente desde una copia local; sustitúyala en el recurso compartido y cada puesto toma la nueva versión en su siguiente apertura.
7. **Después de actualizar BaseCraft:** abra la base una vez con la aplicación completa. BaseCraft Runtime nunca actualiza el formato de una base y rechaza una base que lo necesita.

BaseCraft Runtime impide los cambios de diseño; no protege los datos. Un archivo `.basecraft` sigue siendo una base de datos SQLite corriente y, salvo que la base lo oculte, el panel de navegación muestra todos los objetos.

### Macros, consultas de acción y carpetas de confianza

Las macros y consultas de acción de una base que abres están desactivadas hasta que hagas clic en **Habilitar contenido** (« Activer le contenu ») en la barra de seguridad, o hasta que el archivo esté en una carpeta que un administrador haya marcado como de confianza. Las bases creadas antes de la 0.3 que ya contienen consultas de acción guardadas preguntan una vez.

Los administradores enumeran las carpetas de confianza en un archivo de sistema que BaseCraft solo lee:

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Crea la carpeta que contiene este archivo con permiso de escritura solo para administradores; de lo contrario, cualquier usuario podría marcar como de confianza sus propias carpetas.

## Compilar desde el código fuente

Requisitos: [Node.js](https://nodejs.org/) 24 o posterior (BaseCraft usa el módulo integrado `node:sqlite`).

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

Stack: Electron, React, TypeScript, Vite, Glide Data Grid, SQLite.

## Documentación

- [Maquetas de la interfaz](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## Licencia

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access es una marca registrada de Microsoft Corporation. BaseCraft es un proyecto independiente, sin afiliación ni respaldo de Microsoft.
