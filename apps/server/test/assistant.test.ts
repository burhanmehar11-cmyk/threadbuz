import { expect, it } from 'vitest';
import { local } from '../src/lib/assistant.ts';

it('picks the sentence that says most from each message, in its own words', async () => {
  const points = await local.answer(['launch'], [
    { id: 'a', who: 'x', text: 'Good morning! The launch moved to Friday at 10:30. Who brings cake?' },
    { id: 'b', who: 'y', text: 'I like the launch picture a lot' },
    { id: 'c', who: 'y', text: 'Nothing about it here' },
  ], AbortSignal.timeout(1000));
  expect(points).toEqual([{ id: 'a', text: 'The launch moved to Friday at 10:30.' }, { id: 'b', text: 'I like the launch picture a lot' }]);
});
