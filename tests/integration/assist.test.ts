import type { AssistAnswer, AssistUse, Bootstrap, SearchPage } from '@threadbuz/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Assistant, Passage } from '../../apps/server/src/lib/assistant.ts';
import { createWorkspace, startServer, type Browser, type TestServer } from './support.ts';

let server: TestServer;
/** Stands in for a paid service, so a test can look at what it would have been sent. */
let read: Passage[] = [];
let meanwhile: () => Promise<unknown>;
const paid: Assistant = {
  costPerThousand: 2000,
  async answer(_, passages) {
    read = [...passages];
    await meanwhile();
    return [...passages.map(({ id, text }) => ({ id, text })), { id: '00000000-0000-4000-8000-000000000000', text: 'Made up' }];
  },
};
beforeAll(async () => {
  server = await startServer({ ASSIST_MONTHLY_CHARACTERS: '200' }, undefined, paid);
});
beforeEach(() => {
  read = [];
  meanwhile = () => Promise.resolve();
});
afterAll(() => server.close());
type Place = Awaited<ReturnType<typeof createWorkspace>>;
const ask = (who: Browser, place: Place, q: string) => who.post<AssistAnswer>(`${place.url}/assist`, { q });
async function studio(name: string) {
  const place = await createWorkspace(server, name);
  await place.owner.patch(place.url, { assistEnabled: true });
  return { place, maya: await place.add('Maya'), leo: await place.add('Leo') };
}

describe('a short answer', () => {
  it('is off until a manager switches it on, and search works without it', async () => {
    const place = await createWorkspace(server, 'Off');
    await place.send(place.owner, place.generalId, 'The launch is on Friday');
    expect((await ask(place.owner, place, 'launch')).status).toBe(403);
    expect((await place.owner.get<SearchPage>(`${place.url}/search?q=launch`)).body.messages).toHaveLength(1);
    expect(read).toEqual([]);
    expect((await (await place.add('Maya')).patch(place.url, { assistEnabled: true })).status).toBe(403);
    // Without a service in the settings there is no such address.
    const plain = await startServer();
    try {
      const other = await createWorkspace(plain, 'Plain');
      expect((await other.owner.get<Bootstrap>(`${other.url}/bootstrap`)).body.limits.assist).toBe(false);
      expect((await other.owner.post(`${other.url}/assist`, { q: 'x' })).status).toBe(404);
    } finally {
      await plain.close();
    }
  });

  it('is made only from what the person who asks may read', async () => {
    const { place, maya, leo } = await studio('Rights');
    const secret = await place.createRoom(maya, 'secret', 'private', []);
    await place.send(maya, secret, 'The launch budget is 90');
    await place.send(maya, place.generalId, 'The launch is on Friday');
    expect((await ask(leo, place, 'launch')).body).toMatchObject({ read: 1, points: [{ text: 'The launch is on Friday', roomId: place.generalId }] });
    expect(JSON.stringify(read)).not.toContain('budget');
    expect((await ask(maya, place, 'launch')).body.read).toBe(2);
  });

  it('drops a sentence without a source, and one whose source is gone by then', async () => {
    const { place, maya, leo } = await studio('Gone');
    const { messageId } = (await place.send(maya, place.generalId, 'The launch is on Friday')).body as { messageId: string };
    meanwhile = () => maya.del(`${place.url}/messages/${messageId}`);
    const { body } = await ask(leo, place, 'launch');
    expect(read).toHaveLength(1);
    expect(body.points).toEqual([]);
    // Nothing of it was kept, so the next one doesn't know it either.
    read = [];
    await ask(leo, place, 'launch');
    expect(read).toEqual([]);
    const { rows } = await server.db.pool('migrator').query(`SELECT string_agg(a::text, ' ') AS all FROM assist_months a`);
    expect(rows[0].all).not.toContain('launch');
  });

  it('stops at the budget, also for requests at the same moment, and says what it cost', async () => {
    const { place, maya } = await studio('Budget');
    await place.send(maya, place.generalId, `launch ${'x'.repeat(80)}`);
    const all = await Promise.all([1, 2, 3, 4].map(() => ask(maya, place, 'launch')));
    expect(all.map(({ status }) => status).sort()).toEqual([200, 200, 409, 409]);
    const { body } = await place.owner.get<AssistUse>(`${place.url}/assist`);
    expect(body).toEqual({ requests: 2, characters: 186, limit: 200, cost: expect.closeTo(0.000372, 9) });
    expect((await maya.get(`${place.url}/assist`)).status).toBe(403);
  });

  it('leaves everything else alone when the service fails', async () => {
    const { place, maya } = await studio('Failure');
    await place.send(maya, place.generalId, 'launch');
    meanwhile = () => Promise.reject(new Error('down'));
    expect((await ask(maya, place, 'launch')).status).toBe(503);
    expect((await place.send(maya, place.generalId, 'still here')).status).toBe(200);
  });
});
