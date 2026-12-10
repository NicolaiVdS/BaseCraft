// Bouton de commande : un <button> ; son clic (souris, Entrée, Espace) déclenche Sur clic (ctlAttrs).
// Son image (incorporée ou partagée) se dessine avant la légende, 16 px de haut ; sans image, la légende seule.
// Hover Color / Pressed Color: the class `frun-looks` and the variables controlLook gives (form.css).
import { Caption } from '../Caption';
import { useModal } from '../../shell/Modal';
import { followLink, linkOf } from '../open-link';
import { HOVER_VAR, prop } from '../run-model';
import { useImageSource } from './ImageCtl';
import { ctlAttrs, type CtlProps } from './run-ctx';

export function CommandButtonCtl({ c, x, style }: CtlProps) {
  const caption = String(prop(c, 'Caption') ?? '');
  const pic = useImageSource(c);
  const modal = useModal(), link = linkOf(c), attrs = ctlAttrs(c, x);
  const click = link ? (e: Parameters<NonNullable<typeof attrs.onClick>>[0]) => { attrs.onClick?.(e); void followLink(modal, link); } : attrs.onClick;   // On Click first, then the link
  return <button type="button" {...attrs} onClick={click} aria-label={caption ? undefined : c.name} className={HOVER_VAR in style ? 'frun-button frun-looks' : 'frun-button'} style={style} disabled={prop(c, 'Enabled') === false}>
    {pic && <img src={pic} alt="" className="frun-button-pic" draggable={false} />}<Caption text={caption} /></button>;
}
