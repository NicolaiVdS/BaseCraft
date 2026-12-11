<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>A bancada de bancos de dados para desktop; um aplicativo de código aberto no espírito do Microsoft Access.</strong><br>
Crie tabelas, consultas, formulários e relatórios em um único arquivo que continua sendo um banco de dados SQLite comum.<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="licença: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="escrito em TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="roda no Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="sem conta, sem telemetria" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="última versão" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Site</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">Download</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">Protótipos da interface</a></p>

<img src="../images/screenshot.png" alt="Formulário de menu inicial de uma base de exemplo do BaseCraft, com botões e um gráfico de vendas" width="900">

</div>

O BaseCraft traz de volta o jeito Access de criar pequenos aplicativos de dados — tabelas, consultas, formulários, relatórios, macros e código — com uma interface moderna e sem depender do Windows. Tudo o que um banco de dados contém fica em **um único arquivo**, que é um banco de dados SQLite comum, ainda aberto por qualquer ferramenta SQLite.

> **Status: desenvolvimento inicial.** As etapas A a F estão concluídas na prévia 0.9.4, com a importação do Access incluída. Espere mudanças incompatíveis antes da 1.0.

## Capturas de tela

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="Formulário com subformulário" width="440"><br><sub>Formulário com subformulário</sub></td><td align="center"><img src="../images/report-preview.png" alt="Visualização de relatório com agrupamento e subtotais" width="440"><br><sub>Visualização de relatório com agrupamento e subtotais</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="Modo Design de relatório e folha de propriedades" width="440"><br><sub>Modo Design de relatório e folha de propriedades</sub></td><td align="center"><img src="../images/query-design.png" alt="Design de consulta" width="440"><br><sub>Design de consulta</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="Relacionamentos" width="440"><br><sub>Relacionamentos</sub></td><td align="center"><img src="../images/datasheet.png" alt="Folha de dados ordenada e filtrada" width="440"><br><sub>Folha de dados ordenada e filtrada</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="Designer de macros e catálogo de ações" width="440"><br><sub>Designer de macros e catálogo de ações</sub></td></tr>
</table>

## Por quê

Quem gerencia dados estruturados no desktop costuma acabar com:

- o **Excel**, que não foi feito para entrada de dados por formulários nem para dados relacionados;
- o **Access**, que resolve, mas só roda no Windows e está sujeito à corrupção de arquivos quando compartilhado em rede.

O objetivo: um bom usuário de Excel, sem escrever código, monta em uma tarde um pequeno aplicativo de entrada de dados — tabelas relacionadas, um formulário de entrada, uma consulta filtrada, um relatório em PDF para impressão — e o envia a um colega.

## Princípios

- **Familiar.** As mesmas famílias de objetos e conceitos do Access: modo Design e modo de execução para cada objeto, grade de consulta QBE, Folha de Dados, folhas de propriedades.
- **Seus dados continuam seus.** Um arquivo `.basecraft` é um banco de dados SQLite comum. As tabelas do usuário são tabelas SQLite reais, com os nomes que você escolheu; o BaseCraft nunca coloca funções ou collations personalizadas no esquema.
- **Seguro por padrão.** Nenhuma perda de dados após uma falha; o código e as macros de um arquivo recebido não são executados sem a sua permissão.
- **Nada para instalar no uso individual.** Sem servidor, sem Python, sem runtime adicional.
- **Multilíngue.** Interface em 11 idiomas (inglês, francês, espanhol, alemão, italiano, português, holandês, polonês, japonês, chinês, coreano) e qualquer outro por um arquivo de idioma (veja [docs/translating.md](../translating.md)); as expressões são exibidas em francês ou inglês.

## O que funciona hoje

- Criar e abrir arquivos `.basecraft`, com formato versionado e migrações
- Bloqueio de gravação com heartbeat; uma segunda máquina abre o arquivo somente para leitura
- Detecção de compartilhamentos de rede e pastas sincronizadas (OneDrive, Dropbox…)
- Tabelas: modo Design (tipos de campo, chaves, índices com vários campos, regra de validação da tabela, alterações sem perdas), guia Campos da Tabela a partir da Folha de Dados
- Folha de Dados: entrada, ordenação, filtros, Localizar, exclusão, salvamento por linha
- Propriedades de campo: Formato, Valor Padrão, Regra de Validação e Texto de Validação, Máscara de Entrada, campos de Pesquisa
- Janela Relacionamentos com integridade referencial e cascatas; Construtor de Expressões
- Mecanismo de expressões com a semântica do Access (analisador, avaliador, gerador SQLite, funções de domínio DLookup, DCount, DSum…)
- Consultas: grade QBE e modo SQL, Seleção, Agrupar Por, consultas de Parâmetro e de ação
- Formulários: modo Design, Folha de Propriedades, controles, Formulário Único, Formulários Contínuos, Folha de Dados, subformulários mestre/detalhe, AutoFormulário
- Relatórios: designer de seções, agrupamento e totais, Visualização de Impressão, exportação para PDF e impressão, AutoRelatório; nomes de controles em expressões, Soma Acumulada, Ocultar Duplicatas, Filtro, ordenação, regras de cabeçalho e rodapé de página e os eventos Ao Paginar, Ao Retroceder e Ao Ocorrer Erro como no Access (veja [Reports](../reports.md))
- Importação: arquivos de texto (delimitados e de largura fixa) e Excel; exportação: arquivos de texto, Excel, XML, PDF, RTF do Word, HTML, dBASE, Mala direta do Word, banco de dados ODBC e um objeto para o Access; Importações Salvas e Exportações Salvas; Recortar, Copiar e Colar de objetos
- Tabelas vinculadas: vincule as tabelas de outro arquivo BaseCraft ou de um arquivo SQLite, Gerenciador de Tabelas Vinculadas
- Arquivos de texto vinculados (CSV, delimitados, largura fixa) e planilhas do Excel (`.xlsx`): somente leitura, atualizados quando o arquivo muda (veja [docs/linked-files.md](../linked-files.md))
- Exportação para o Access: Arquivo › Salvar como › Banco de dados do Access (`.accdb`) grava tabelas, dados, relacionamentos, consultas, formulários, relatórios, macros e código VBA. Exige Windows com o Microsoft Access; os outros sistemas gravam uma pasta a ser concluída nele
- Em um navegador (experimental): formulários e relatórios usados no Chrome ou no Edge, servidos pelo seu próprio PC ou por um servidor com Docker ou Node.js (veja [docs/web.md](../web.md))
- Linha de comando: `basecraft-cli` cria e altera bancos a partir de um script JSON, para scripts e agentes de IA (veja [docs/command-line.md](../command-line.md), em inglês)
- Salvar Como, Compactar e Reparar; associação do arquivo `.basecraft`
- Faixa de opções, painel de navegação, guias, temas claro e escuro
- Arquivo › Opções: configurações da estação de trabalho (confirmações, bancos recentes, último banco na inicialização, pasta padrão) e opções do banco de dados (menus, menus de atalho, teclas especiais, barra de status, guias, compactar ao fechar), além das teclas Enter e de direção, das linhas de grade, da largura e da fonte das folhas de dados, dos anos com quatro dígitos e dos valores padrão de Localizar, os valores padrão dos designers de objetos (tipo e tamanho dos novos campos, AutoIndex, AutoJoin, fontes dos designers, comportamento de seleção) e as margens de impressão padrão, a autocorreção de nomes (rastreamento, execução e registro das renomeações) e as opções de atualização de propriedades

## Roteiro

| Etapa | Conteúdo |
|---|---|
| **A — Substituir o Excel** ✅ | Tabelas, relacionamentos e expressões, consultas (QBE + SQL), formulários, relatórios com exportação em PDF, importação e exportação de CSV/Excel, instaladores |
| **B — Automatizar e distribuir** ✅ | Eventos, macros, AutoExec, modo runtime (`.basecraftr`: executar um banco de dados sem acesso ao design) |
| **C — Trabalhar em conjunto** ✅ | Tabelas vinculadas em PostgreSQL, SQL Server, SQLite e Access; banco de dados dividido e arquivo de dados compartilhado com bloqueio otimista; consultas pass-through; assistente de migração para um servidor |
| **D — Python** ✅ | Código Python (Pyodide) no lugar do VBA, com objetos do BaseCraft: módulos, janela Imediata, eventos, funções Python em expressões, converter macros em Python |
| **E — Importação do Access** ✅ | Tabelas, dados, relacionamentos, consultas, formulários, relatórios e macros de `.mdb` / `.accdb`, tabelas vinculadas revinculadas, VBA convertido em Python (o que não pode ser convertido é marcado com TODO), com um relatório de importação; tudo é lido do próprio arquivo, no Windows, macOS e Linux (um projeto VBA protegido não é lido); ainda se pode usar o Microsoft Access (Windows) ou uma pasta de exportação criada com ele |
| **F — Últimos recursos de formulários e relatórios** ✅ | Ordem de tabulação, temas, imagens, gráficos (ECharts) |
| **G — Execução no navegador** (experimental, 0.9.0) | Formulários e relatórios usados em um navegador web (sem design), com back-end PostgreSQL ou SQL Server, contas e permissões |

Fora do planejamento: executar VBA (ele é traduzido para Python na importação), design simultâneo por várias pessoas, design em um navegador web, versão móvel.

## Download

O BaseCraft é gratuito e de código aberto ([AGPL-3.0](../../LICENSE)). As versões de prévia para Windows, macOS e Linux estão na [página de Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). São prévias iniciais: mantenha backups dos dados importantes.

- **Windows:** `BaseCraft-x.y.z-win-x64.exe` (instalador) ou `.zip` (portátil). As compilações são assinadas pela SARL IN SET. Como o certificado é novo, o Windows SmartScreen ainda pode exibir um aviso por algum tempo: escolha *Mais informações* e depois *Executar assim mesmo*.
- **macOS (Apple silicon):** `BaseCraft-x.y.z-mac-arm64.dmg` ou `.zip`, assinadas e notarizadas pela Apple. O macOS as abre sem aviso (verificado em um Mac com a versão 0.8.0).
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (torne-o executável e depois execute) ou `.tar.gz`. Também para ARM64: `-linux-arm64.deb`, `-linux-arm64.AppImage` e `-linux-arm64.tar.gz`. **Ainda não testado em uma máquina ARM:** relate qualquer problema nas issues.

### Modo runtime: arquivos `.basecraftr`

Como o `.accdr` do Access, uma base salva com a extensão **`.basecraftr`** abre em **modo runtime** no BaseCraft: sem modo Design, sem ferramentas de design, sem importação do Access, modo de execução sempre ativo e sem desvio por Shift das opções de inicialização. É o mesmo formato de arquivo do `.basecraft` (um banco de dados SQLite comum); assim, o BaseCraft é a única coisa que seus usuários precisam instalar. O BaseCraft é gratuito.

1. **Prepare a base** no BaseCraft, em Arquivo › Opções › Banco de Dados Atual: defina o **Título do Aplicativo**, escolha em **Exibir Formulário** o formulário mostrado na abertura e desmarque **Exibir Painel de Navegação** se os usuários devem permanecer nos seus formulários. Uma macro chamada `AutoExec` é executada a cada abertura, depois do formulário de inicialização.
2. **Visualize-a:** marque **Abrir no modo de execução**, depois feche e reabra a base. Mantenha Shift pressionada ao abrir para ignorar as opções de inicialização.
3. **Salve-a para runtime:** Arquivo › **Salvar para runtime (.basecraftr)**. Isso grava uma cópia verificada e deixa seu próprio banco de dados aberto; mantenha seu arquivo `.basecraft` para fazer o design.
4. **Entregue o arquivo `.basecraftr`** aos usuários, que instalam o BaseCraft a partir da [página Releases](https://github.com/gdsolutions-dev/BaseCraft/releases). Um clique duplo o abre em modo runtime (o BaseCraft registra `.basecraftr`; no Linux ele declara `application/x-basecraft-runtime`).
5. **Macros e consultas ação:** cada usuário clica uma vez em **Habilitar Conteúdo**, ou um administrador declara a pasta como confiável (veja abaixo).
6. **Vários usuários:** divida a base com **Dividir Banco de Dados** e coloque o arquivo de dados e o front-end em um compartilhamento. Salve o front-end para runtime; o BaseCraft abre um front-end `.basecraftr` de um compartilhamento a partir de uma cópia local; substitua o front-end no compartilhamento e cada estação pega a nova versão na próxima abertura.
7. **Depois de atualizar o BaseCraft:** abra o `.basecraft` uma vez para atualizá-lo e salve-o para runtime novamente. Uma base `.basecraftr` nunca atualiza o formato e é recusada quando precisa disso.

O modo runtime impede alterações de design; ele não protege os dados. Um arquivo `.basecraftr` continua sendo um banco de dados SQLite comum e, a menos que a base o oculte, o Painel de Navegação lista todos os objetos. No Access você renomeia `.accdb` para `.accdr`; no BaseCraft você usa Arquivo › Salvar para runtime, que grava uma cópia verificada (`VACUUM INTO`) e mantém o seu `.basecraft` aberto para design.


### Macros, consultas de ação e pastas confiáveis

As consultas de ação, o Python e as ações de macro que gravam ou saem do banco (SetValue, RunSQL, RunCode, SetWarnings, Echo, importações e exportações, e-mail, impressão, abertura de um módulo e cópia, exclusão, renomeação ou salvamento de objetos) em um banco que você abre ficam bloqueadas até que você clique em **Habilitar Conteúdo** (« Activer le contenu ») na barra de segurança, ou até que o arquivo esteja em uma pasta aprovada por um administrador. Como no Access, uma macro que usa apenas ações seguras (abrir um formulário ou relatório, caixa de mensagem, filtros, variáveis temporárias…) é executada na hora, AutoExec incluída. Os bancos criados antes da 0.3 que já contêm consultas de ação salvas perguntam uma vez.

Os administradores listam as pastas confiáveis em um arquivo de sistema que o BaseCraft apenas lê:

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Crie a pasta que contém esse arquivo com permissão de gravação apenas para administradores; caso contrário, qualquer usuário poderia tornar confiáveis as suas próprias pastas.

### Aviso de nova versão

O BaseCraft nunca se conecta à rede por conta própria. Na primeira inicialização, ele pergunta uma vez, sem compromisso, se você quer ser avisado quando houver uma nova versão. A resposta é Não até que você diga Sim; você pode mudá-la em Arquivo › Opções › Geral › Novas versões, onde também fica **Verificar agora**. Quando está ativado, o BaseCraft pede ao GitHub, a partir do processo principal, a lista pública de versões deste repositório (`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`), no máximo uma vez por dia: sem cookie, sem identificador, com um `User-Agent` genérico, no máximo 10 segundos e 1 MB. Nada sobre você nem sobre seus bancos de dados é enviado; o GitHub vê seu endereço IP, como em qualquer página da web. Uma falha é silenciosa. Quando existe uma versão mais recente, uma barra discreta avisa, com **Novidades** (abre a página dessa versão no navegador), **Mais tarde** e **Ignorar esta versão**. O BaseCraft não baixa nem instala nada. Uma versão cujas notas contêm a marca `<!-- basecraft:important -->` (perda de dados ou segurança) recebe uma barra mais visível, que não pode ser ignorada definitivamente. Bancos de dados de runtime (`.basecraftr`), a linha de comando, o servidor web e os navegadores nunca verificam. Um administrador desativa o aviso para todos com `"updateCheck": false` no arquivo de pastas confiáveis acima.

## Compilar a partir do código-fonte

Requisitos: [Node.js](https://nodejs.org/) 24 ou posterior (o BaseCraft usa o `node:sqlite` integrado).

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

## Documentação

- [Protótipos da interface](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## Licença

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access é uma marca registrada da Microsoft Corporation. O BaseCraft é um projeto independente, sem afiliação nem endosso da Microsoft.
