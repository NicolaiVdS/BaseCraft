/** A name read from a file, as it may be written in a `#` comment of the Python source: one line (every control character, line end
 *  and Unicode line or paragraph separator becomes a space). A name written into code goes through pyIdent, memberIdent or pyStr instead. */
export const commentName = (name: string): string => name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
