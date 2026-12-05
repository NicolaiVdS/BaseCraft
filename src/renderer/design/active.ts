import { isRuntimeNow } from '../shell/startup';
import { design } from '../design/entry';

/** The designers for the open base: null in BaseCraft Runtime (no designers in its build) and for a runtime base (.basecraftr),
 *  whose design channels the main process refuses. Read at use, not at import: the base changes under a running window. */
export const activeDesign = (): typeof design => (isRuntimeNow() ? null : design);
