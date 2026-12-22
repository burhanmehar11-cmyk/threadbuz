const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text for HTML and XML, inside elements and quoted attributes alike. */
export const escape = (text: string): string => text.replace(/[&<>"']/g, (character) => ENTITIES[character]!);

const UNSAFE = /[<>&\u2028\u2029]/g;
/** JSON for a script element. No text in it can end the element or start another one. */
export const scriptJson = (value: unknown): string => JSON.stringify(value).replace(UNSAFE, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
