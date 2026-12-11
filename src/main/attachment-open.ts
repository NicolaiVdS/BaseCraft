import { isRunnable } from '../shared/attachments';

/** Whether an attachment may be handed to the system to open. The page's `confirmed` is only its own question to the user; a program or script is also asked about here, in main, whatever the page says. */
export async function mayOpenAttachment(name: string, confirmed: unknown, askRunnable: () => Promise<boolean>): Promise<boolean> {
  if (confirmed !== true) throw new TypeError('bc:invalidArgument');
  return isRunnable(name) ? askRunnable() : true;
}
