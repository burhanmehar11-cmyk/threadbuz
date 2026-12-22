import { z } from 'zod';

// The library speeds itself up by building code from text. The content policy forbids that in a browser, and even a
// caught attempt is reported as a violation, so it is told not to try.
if ('document' in globalThis) z.config({ jitless: true });

export { z };
