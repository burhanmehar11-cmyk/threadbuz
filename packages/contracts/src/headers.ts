/* Apart from everything that needs the validation library, so that a small page doesn't have to load it. */

/** Header naming the account a page was opened for. The session decides; this only catches a stale tab. */
export const PAGE_USER = 'x-tb-as';
/** The body of an upload is the picture itself. What else the server needs to know travels beside it. */
export const UPLOAD_ID = 'x-tb-upload';
/** Percent-encoded, because a header carries plain letters only. */
export const UPLOAD_NAME = 'x-tb-name';
