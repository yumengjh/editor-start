/** What both directions need to know, without either of them. */
export const WORD =
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * One line of Word is as high as its font wants it, and "1.5" is that much
 * again: 14 points at 1.5 are 27.3 points apart in Chinese, measured. Here
 * lines are counted from the size of the letters.
 */
export const oneLine = (hasChinese: boolean) => (hasChinese ? 1.3 : 1.17);
export const HAN = /\p{Script=Han}/u;

/** An old .doc, or a file with a password: both are the same kind of box. */
export class OldWord extends Error {}
