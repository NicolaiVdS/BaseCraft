// External Data › New Data Source (Access's menu): its entries open side lists, From File, From Database, From Online Services, From Other
// Sources. The entries are the old buttons' commands (test ids cmd-<id>, same handlers); clicking one closes the menu and runs it.
import { Cable, Cloud, Database, DatabaseZap, FileCode, FileSpreadsheet, FileText, Globe, Link, ListChecks, Server, Cylinder, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { RibbonPopup, SideList, useSideList } from '../designer/RibbonPopup';
import { commandEnabledNow, runCommand, type CommandId } from './ribbon-model';

/** The ribbon's New Data Source command opens the menu (App registers its handler; the component below sets `open`). */
export const externalDataOps: { open?: () => void } = {};

type Group = 'file' | 'database' | 'online' | 'other';
interface Entry { id: CommandId; icon: LucideIcon; mode?: 'link' }
const FILE: Entry[] = [{ id: 'importExcel', icon: FileSpreadsheet }, { id: 'importXml', icon: FileCode }, { id: 'importText', icon: FileText }];
const DATABASE: Entry[] = [
  { id: 'importAccess', icon: Database }, { id: 'importBaseCraft', icon: DatabaseZap }, { id: 'importSqlServer', icon: Server }, { id: 'importPostgreSql', icon: Cylinder },
  { id: 'linkAccess', icon: Database, mode: 'link' }, { id: 'linkBaseCraft', icon: DatabaseZap, mode: 'link' }, { id: 'linkSqlServer', icon: Server, mode: 'link' }, { id: 'linkPostgreSql', icon: Cylinder, mode: 'link' },
];

export function ExternalDataMenus() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const list = useSideList<Group>();
  externalDataOps.open = () => setOpen(true);
  if (!open) return null;
  const close = () => { setOpen(false); list.set(null); };
  const item = (e: Entry) => (
    <button key={e.id} type="button" role="menuitem" data-testid={`cmd-${e.id}`} disabled={!commandEnabledNow(e.id)}
      onClick={() => { close(); runCommand(e.id); }}>
      <e.icon className="ic" aria-hidden />{e.mode === 'link' ? `${t('ribbon.cmd.importModeLink')}: ` : ''}{t(`ribbon.cmd.${e.id}`)}
    </button>
  );
  const grey = (id: string, labelKey: string, icon: LucideIcon, tip: string) => {
    const Icon = icon;
    return <button key={id} type="button" role="menuitem" data-testid={`nds-${id}`} disabled aria-disabled="true" title={t(tip)}><Icon className="ic" aria-hidden />{t(labelKey).replace(/\(&.\)|&/g, '')}</button>;
  };
  return createPortal(
    <RibbonPopup anchor="newDataSource" testId="ribbon-new-data-source" labelKey="ribbon.cmd.newDataSource" onClose={close} onOver={() => list.over(null)}>
      <SideList k="file" list={list} inMenu testId="nds-file" label={t('ribbon.cmd.importFromFile')} icon={<FileText className="ic" aria-hidden />}>
        {item(FILE[0]!)}
        <button type="button" role="menuitem" data-testid="nds-html" disabled aria-disabled="true" title={t('ribbon.cmd.importHtmlWhy')}><Globe className="ic" aria-hidden />{t('ribbon.cmd.importHtml')}</button>
        {FILE.slice(1).map(item)}
      </SideList>
      <SideList k="database" list={list} inMenu testId="nds-database" label={t('ribbon.cmd.importFromDatabase')} icon={<Database className="ic" aria-hidden />}>
        {DATABASE.map(item)}
      </SideList>
      <SideList k="online" list={list} inMenu testId="nds-online" label={t('ribbon.cmd.importFromOnline')} icon={<Cloud className="ic" aria-hidden />}>
        {grey('sharepoint', 'nav.menu.exportSharePoint', ListChecks, 'nav.menu.exportOnline')}
        {grey('dataverse', 'nav.menu.exportDataverse', Cloud, 'nav.menu.exportOnline')}
      </SideList>
      <SideList k="other" list={list} inMenu testId="nds-other" label={t('ribbon.cmd.importFromOther')} icon={<Link className="ic" aria-hidden />}>
        {item({ id: 'importOdbc', icon: Cable })}
      </SideList>
    </RibbonPopup>, document.body);
}
