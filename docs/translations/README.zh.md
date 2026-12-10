<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>桌面数据库工作台；一款秉承 Microsoft Access 精神的开源应用。</strong><br>
在单个文件中构建表、查询、窗体和报表，而该文件始终是一个普通的 SQLite 数据库。<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="许可证：AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="使用 TypeScript 编写" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="运行于 Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="无需账号，无遥测" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="最新版本" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>网站</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">下载</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">界面原型</a></p>

<img src="../images/screenshot.png" alt="BaseCraft 示例数据库的启动菜单窗体，含按钮和销售图表" width="900">

</div>

BaseCraft 重现了 Access 构建小型数据应用的方式——表、查询、窗体、报表、宏和代码——并配以现代化的界面，且不再受限于 Windows。数据库包含的一切都存放在**单个文件**中，这个文件就是一个普通的 SQLite 数据库，任何 SQLite 工具都能打开。

> **状态：早期开发中。** 阶段 A 至 F 已在预览版 0.9.3 中完成，包括 Access 导入。1.0 之前可能出现不兼容的变更。

## 截图

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="带子窗体的窗体" width="440"><br><sub>带子窗体的窗体</sub></td><td align="center"><img src="../images/report-preview.png" alt="含分组与小计的报表预览" width="440"><br><sub>含分组与小计的报表预览</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="报表设计视图与属性表" width="440"><br><sub>报表设计视图与属性表</sub></td><td align="center"><img src="../images/query-design.png" alt="查询设计" width="440"><br><sub>查询设计</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="关系" width="440"><br><sub>关系</sub></td><td align="center"><img src="../images/datasheet.png" alt="已排序并筛选的数据表" width="440"><br><sub>已排序并筛选的数据表</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="宏设计器与操作目录" width="440"><br><sub>宏设计器与操作目录</sub></td></tr>
</table>

## 为什么做 BaseCraft

在桌面上管理结构化数据的人，通常最终会面对：

- **Excel**：它并不适合基于窗体的数据录入，也不适合处理关联数据；
- **Access**：能完成任务，但只能在 Windows 上运行，通过网络共享时文件容易损坏。

我们的目标：一位熟练的 Excel 用户，无需编写代码，一个下午就能搭建出小型数据录入应用——关联表、录入窗体、筛选查询、打印的 PDF 报表——并发送给同事。

## 原则

- **熟悉。** 与 Access 相同的对象类别和概念：每个对象都有设计视图和运行视图、QBE 查询网格、数据表、属性表。
- **数据归你所有。** `.basecraft` 文件就是普通的 SQLite 数据库。用户表是真正的 SQLite 表，名称由你决定；BaseCraft 绝不会在架构中放入自定义函数或排序规则。
- **默认安全。** 崩溃后不丢失数据；收到的文件中的代码和宏在你允许之前不会运行。
- **单机使用无需安装任何东西。** 无需服务器、Python 或额外的运行时。
- **多语言。** 界面支持 11 种语言（英语、法语、西班牙语、德语、意大利语、葡萄牙语、荷兰语、波兰语、日语、中文、韩语），其他语言可通过语言文件添加（参见 [docs/translating.md](../translating.md)）；表达式以法语或英语显示。

## 目前可用的功能

- 创建和打开 `.basecraft` 文件，带版本化格式和迁移
- 带心跳的写锁定；第二台机器以只读方式打开文件
- 检测网络共享和同步文件夹（OneDrive、Dropbox 等）
- 表：设计视图（字段类型、键、多字段索引、表验证规则、无损更改），数据表中的“表字段”选项卡
- 数据表：录入、排序、筛选、查找、删除、逐行保存
- 字段属性：格式、默认值、验证规则和验证文本、输入掩码、查阅字段
- 带参照完整性和级联的关系窗口；表达式生成器
- 采用 Access 语义的表达式引擎（解析器、求值器、SQLite 生成器、域函数 DLookup、DCount、DSum 等）
- 查询：QBE 网格和 SQL 视图，选择、分组、参数及操作查询
- 窗体：设计视图、属性表、控件、单个窗体、连续窗体、数据表、主/子窗体、自动窗体
- 报表：分区设计器、分组与汇总、打印预览、PDF 导出和打印、自动报表；表达式中的控件名、累计求和、隐藏重复内容、筛选、排序、页眉页脚规则以及“页时”“退回时”“出错时”事件，与 Access 一致（见 [Reports](../reports.md)）
- 导入：文本文件（分隔符和固定宽度）及 Excel；导出：文本文件、Excel、XML、PDF、Word RTF、HTML、dBASE、Word 邮件合并、ODBC 数据库，以及将单个对象导出到 Access；已保存的导入和已保存的导出；对象的剪切、复制和粘贴
- 链接表：链接另一个 BaseCraft 文件或 SQLite 文件的表，链接表管理器
- 链接文本文件（CSV、分隔符、固定宽度）和 Excel 工作表（`.xlsx`）：只读，文件更改时刷新（参见 [docs/linked-files.md](../linked-files.md)）
- 导出到 Access：“另存为”中的 Access 数据库（`.accdb`）写出表、数据、关系、查询、窗体、报表、宏和 VBA 代码。需要装有 Microsoft Access 的 Windows；其他系统写出一个文件夹，在那台电脑上完成
- 在网页浏览器中使用（实验性）：在 Chrome 或 Edge 中使用窗体和报表，由您自己的电脑或装有 Docker 或 Node.js 的服务器提供（参见 [docs/web.md](../web.md)）
- 命令行:`basecraft-cli` 根据 JSON 脚本创建和修改数据库,适用于脚本和 AI 代理(参见 [docs/command-line.md](../command-line.md),英文)
- 另存为、压缩和修复；`.basecraft` 文件关联
- 功能区、导航窗格、选项卡、浅色和深色主题
- 文件 › 选项：工作站设置（确认提示、最近使用的数据库、启动时打开上次的数据库、默认文件夹）和数据库选项（菜单、快捷菜单、特殊键、状态栏、选项卡、关闭时压缩）。另有 Enter 键和方向键、数据表的网格线、列宽和字体、四位数年份以及查找的默认值、对象设计器的默认值（新字段的类型和大小、自动索引、自动联接、设计器字体、选择行为）默认打印边距、名称自动更正（跟踪、执行并记录重命名）以及属性更新选项

## 路线图

| 阶段 | 内容 |
|---|---|
| **A — 取代 Excel** ✅ | 表、关系与表达式、查询（QBE + SQL）、窗体、可导出 PDF 的报表、CSV/Excel 导入导出、安装程序 |
| **B — 自动化与分发** ✅ | 事件、宏、AutoExec、运行时模式（`.basecraftr`：无设计权限地运行数据库） |
| **C — 协同工作** ✅ | 链接到 PostgreSQL、SQL Server、SQLite 和 Access 的表；拆分数据库和带乐观锁定的共享数据文件；传递查询；迁移到服务器的迁移向导 |
| **D — Python** ✅ | 以 Python 代码（Pyodide）取代 VBA，可操作 BaseCraft 对象：模块、立即窗口、事件、表达式中的 Python 函数、将宏转换为 Python |
| **E — 导入 Access** ✅ | 从 `.mdb` / `.accdb` 导入表、数据、关系、查询、窗体、报表和宏，链接表重新链接，VBA 转换为 Python（无法转换的部分以 TODO 标出），并附导入报告；所有内容都直接从文件本身读取，支持 Windows、macOS 和 Linux（受保护的 VBA 项目不读取）；仍可使用 Microsoft Access（Windows）或用它生成的导出文件夹 |
| **F — 窗体和报表的其余功能** ✅ | Tab 键次序、主题、图像、图表（ECharts） |
| **G — 在浏览器中运行** (实验性，0.9.0) | 在网页浏览器中使用窗体和报表（不含设计），后端为 PostgreSQL 或 SQL Server，带账户和权限 |

不在计划内：运行 VBA（在导入时转换为 Python）、多人同时设计、在网页浏览器中设计、移动版。

## 下载

BaseCraft 免费且开源（[AGPL-3.0](../../LICENSE)）。适用于 Windows、macOS 和 Linux 的预览版构建发布在 [Releases 页面](https://github.com/gdsolutions-dev/BaseCraft/releases)。它们只是早期预览版：请备份重要数据。

- **Windows：** `BaseCraft-x.y.z-win-x64.exe`（安装程序）或 `.zip`（便携版）。构建由 SARL IN SET 签名。由于证书是新的，Windows SmartScreen 在一段时间内仍可能发出警告：请选择“更多信息”，然后选择“仍要运行”。
- **macOS（Apple 芯片）：** `BaseCraft-x.y.z-mac-arm64.dmg` 或 `.zip`，由 Apple 签名并公证。macOS 打开时不会出现警告（已在 Mac 上用 0.8.0 版本验证）。
- **Linux：** `BaseCraft-x.y.z-linux-amd64.deb`（`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`）、`BaseCraft-x.y.z-linux-x86_64.AppImage`（赋予可执行权限后运行）或 `.tar.gz`。也提供 ARM64 版本：`-linux-arm64.deb`、`-linux-arm64.AppImage` 和 `-linux-arm64.tar.gz`。**尚未在 ARM 设备上测试：** 如有任何问题，请在 issues 中反馈。

### 运行时模式：`.basecraftr` 文件

与 Access 的 `.accdr` 一样，以扩展名 **`.basecraftr`** 保存的数据库在 BaseCraft 中以**运行时模式**打开：没有设计视图，没有设计工具，没有 Access 导入，始终处于运行模式，也不能用 Shift 绕过启动选项。它与 `.basecraft` 是同一种文件格式（普通的 SQLite 数据库），因此用户只需安装 BaseCraft。BaseCraft 是免费的。

1. **准备数据库。** 在 BaseCraft 的 文件 › 选项 › 当前数据库 中：设置 **应用程序标题**，在 **显示窗体** 中选择打开时显示的窗体；如果希望用户只停留在您的窗体中，请取消勾选 **显示导航窗格**。名为 `AutoExec` 的宏会在每次打开时、启动窗体之后运行。
2. **预览。** 勾选 **以运行模式打开**，然后关闭并重新打开数据库。打开时按住 Shift 键可绕过启动选项。
3. **为运行时保存。** 文件 › **另存为运行时文件 (.basecraftr)**。它会写出一个经过检查的副本，并保持您自己的数据库处于打开状态；请保留您的 `.basecraft` 文件用于设计。
4. **把 `.basecraftr` 文件交给用户。** 用户从 [Releases 页面](https://github.com/gdsolutions-dev/BaseCraft/releases)安装 BaseCraft。双击即可以运行时模式打开（BaseCraft 会注册 `.basecraftr`；在 Linux 上声明为 `application/x-basecraft-runtime`）。
5. **宏和操作查询：** 每位用户单击一次 **启用内容**，或者由管理员将该文件夹设为受信任（见下文）。
6. **多位用户：** 使用 **拆分数据库** 拆分数据库，然后把数据文件和前端放到共享文件夹中。将前端为运行时保存；BaseCraft 从本地副本打开共享文件夹中的 `.basecraftr` 前端；替换共享文件夹中的前端后，每台工作站在下次打开时获取新版本。
7. **更新 BaseCraft 之后：** 用 BaseCraft 打开 `.basecraft` 一次以升级它，然后重新为运行时保存。`.basecraftr` 数据库从不升级格式，需要升级时会被拒绝打开。

运行时模式阻止设计更改，但不保护数据。`.basecraftr` 文件仍然是普通的 SQLite 数据库；除非数据库将其隐藏，否则导航窗格会列出所有对象。在 Access 中，您把 `.accdb` 重命名为 `.accdr`；在 BaseCraft 中，您使用 文件 › 为运行时保存，它会写出一个经过检查的副本（`VACUUM INTO`），并让您的 `.basecraft` 保持打开以便设计。


### 宏、操作查询与受信任文件夹

在你打开的数据库中，操作查询、Python，以及会写入数据或访问数据库之外的宏操作（SetValue、RunSQL、RunCode、SetWarnings、Echo、导入和导出、邮件、打印、打开模块，以及复制、删除、重命名或保存对象）会被阻止，直到你在安全栏中单击**启用内容**（« Activer le contenu »），或文件位于管理员已信任的文件夹中。与 Access 一样，只使用安全操作的宏（打开窗体或报表、消息框、筛选、临时变量等）会立即运行，AutoExec 也不例外。0.3 之前创建且已保存操作查询的数据库会询问一次。

管理员在 BaseCraft 只读取的系统文件中列出受信任的文件夹：

- Windows：`%ProgramData%\BaseCraft\trust.json`
- macOS：`/Library/Application Support/BaseCraft/trust.json`
- Linux：`/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

请将存放此文件的文件夹设为仅管理员可写，否则任何用户都可以信任自己的文件夹。

### 新版本通知

BaseCraft 绝不会自行联网。首次启动时，它会询问一次（并非强制）是否希望在有新版本时收到通知。在您选择“是”之前，答案始终是“否”；您可以在 文件 › 选项 › 常规 › 新版本 中更改，**立即检查**也在那里。启用后，BaseCraft 会在主进程中向 GitHub 请求本仓库公开的版本列表（`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`），每天最多一次：不使用 Cookie，不带标识符，使用通用的 `User-Agent`，最多 10 秒、1 MB。不会发送任何有关您或您的数据库的信息；与访问任何网页一样，GitHub 会看到您的 IP 地址。失败时不会有任何提示。有更新的版本时，会出现一条不显眼的通知栏，并提供**新增功能**（在浏览器中打开该版本的页面）、**稍后**和**跳过此版本**。BaseCraft 不会下载或安装任何内容。如果某个版本的说明含有标记 `<!-- basecraft:important -->`（数据丢失或安全问题），则会显示更醒目的通知栏，且无法永久跳过。运行时数据库（`.basecraftr`）、命令行、Web 服务器和浏览器从不检查。管理员可在上文的受信任文件夹文件中写入 `"updateCheck": false`，为所有人关闭此通知。

## 从源代码构建

要求：[Node.js](https://nodejs.org/) 24 或更高版本（BaseCraft 使用内置的 `node:sqlite`）。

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

技术栈：Electron、React、TypeScript、Vite、Glide Data Grid、SQLite。

## 文档

- [界面原型](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## 许可证

[GNU Affero General Public License v3.0](../../LICENSE)。

Microsoft Access 是 Microsoft Corporation 的商标。BaseCraft 是独立项目，与 Microsoft 无关联，也未获其认可。
