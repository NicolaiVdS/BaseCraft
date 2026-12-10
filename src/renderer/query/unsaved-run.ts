import type { DesignDoc } from '../../shared/design/model';

// SQL d'une requête jamais enregistrée, exécutée telle quelle (Access) : posée par la conception à la sortie, lue par la feuille de données.
export const unsavedRunSql = new Map<string, string>();
// Définition d'un formulaire ou d'un état jamais enregistré (ou modifié), affiché tel quel comme une requête : posée par la conception
// à la sortie (Mode Formulaire, Aperçu avant impression), lue par la vue qui s'ouvre.
export const unsavedRunDoc = new Map<string, DesignDoc>();
// Enregistrement de la conception d'un formulaire montré non enregistré en mode Formulaire (nouveau, ou modifié) : posé par la conception
// restée derrière, appelé par Enregistrer (Ctrl+S, barre d'outils Accès rapide) de la vue quand l'enregistrement courant n'a rien à enregistrer.
export const unsavedDesignSave = new Map<string, () => Promise<boolean>>();
// Les conceptions enregistrées avec le texte même que la feuille de données montre (Ctrl+S, Enregistrer sous) : la feuille garde ses
// enregistrements, l'enregistrement ne la relance pas (lot 35). Posé par la conception, lu une fois par QueryRunView.
export const runKept = new Set<string>();
