/**
 * The outcome of a request to open a form dialog.  `opened` is false when the
 * dialog was already open, and the request only focused it.  Otherwise the
 * request opened the dialog, and the dialog has since closed.  `result` holds
 * the dialog's values, or is missing when the user cancelled.
 */
export type FormDialogOutcome<T> = { opened: false } | { opened: true, result?: T };
