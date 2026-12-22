/**
 * A mark this browser keeps while someone is signed in. It holds no name and no address. The public pages ask the
 * server about a workspace only if it is there, so everybody else reads them without a single extra request.
 */
const KEY = 'threadbuz.signed-in.v1';

export function mayBeSignedIn(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
export function keepSignedIn(value: boolean): void {
  try {
    if (value) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage the public pages keep their signed-out buttons.
  }
}
