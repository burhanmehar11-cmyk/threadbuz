import type { Bookmark, BookmarkList, FoundContent, Note, NoteList, NoteVersions, Task, TaskList } from '@threadbuz/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkspace, PASSWORD, startServer, type Browser, type TestServer } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.close());
const sql = async (text: string, values: unknown[] = []) => (await server.db.pool('migrator').query(text, values)).rows;
type Place = Awaited<ReturnType<typeof createWorkspace>>;

async function inner(name: string) {
  const place = await createWorkspace(server, name);
  const [maya, leo, zoe] = [await place.add('Maya'), await place.add('Leo'), await place.add('Zoe')];
  const room = await place.createRoom(place.owner, 'inner', 'private', [maya.userId, leo.userId]);
  return { place, maya, leo, zoe, room };
}
const write = async (place: Place, who: Browser, room: string, title: string, body = '') => (await who.post<Note>(`${place.url}/rooms/${room}/notes`, { title, body })).body;
const task = (place: Place, who: Browser, room: string, input: object) => who.post<Task>(`${place.url}/rooms/${room}/tasks`, input);

describe('notes', () => {
  it('refuse a change made on an old version, and keep what was before', async () => {
    const { place, maya, leo, room } = await inner('Two pens');
    const note = await write(place, maya, room, 'Agenda', 'one');
    const save = (who: Browser, body: string, revision: number) => who.put<Note>(`${place.url}/notes/${note.id}`, { title: 'Agenda', body, revision });
    const answers = await Promise.all([save(maya, 'from Maya', 1), save(leo, 'from Leo', 1)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(answers.find(({ status }) => status === 409)!.code).toBe('stale_version');
    const { body: now } = await maya.get<Note>(`${place.url}/notes/${note.id}`);
    expect(now).toMatchObject({ revision: 2, body: answers.find(({ status }) => status === 200)!.body.body });
    await save(leo, 'later', 2);
    const { versions } = (await maya.get<NoteVersions>(`${place.url}/notes/${note.id}/versions`)).body;
    expect(versions.at(-1)).toMatchObject({ revision: 1, authorId: maya.userId });
    expect((await leo.get<{ body: string }>(`${place.url}/notes/${note.id}/versions/1`)).body.body).toBe('one');
    // Its author and managers delete it, with everything it ever said.
    expect((await leo.del(`${place.url}/notes/${note.id}`)).status).toBe(403);
    expect((await maya.del(`${place.url}/notes/${note.id}`)).status).toBe(200);
    expect(await sql('SELECT 1 FROM note_versions WHERE note_id = $1', [note.id])).toEqual([]);
  });

  it('and tasks and links stay with the people of their conversation, also in search', async () => {
    const { place, maya, leo, zoe, room } = await inner('Kept inside');
    const note = await write(place, maya, room, 'Merger', 'The secret budget');
    const { body: one } = await task(place, maya, room, { title: 'Check the secret contract', ownerId: leo.userId, dueOn: '2026-12-24' });
    const { body: link } = await maya.post<Bookmark>(`${place.url}/rooms/${room}/bookmarks`, { title: 'Budget', url: 'https://example.com/budget' });
    const found = async (who: Browser) => {
      const { notes, tasks } = (await who.get<FoundContent>(`${place.url}/found?q=secret`)).body;
      return [notes.length, tasks.length];
    };
    expect([await found(maya), await found(zoe)]).toEqual([[1, 1], [0, 0]]);
    for (const path of [`/notes/${note.id}`, `/notes/${note.id}/versions/1`]) expect((await zoe.get(place.url + path)).status).toBe(404);
    for (const what of ['notes', 'tasks', 'bookmarks']) expect(JSON.stringify((await zoe.get(`${place.url}/rooms/${room}/${what}`)).body)).not.toMatch(/ecret|udget/);
    expect((await zoe.get<NoteVersions>(`${place.url}/notes/${note.id}/versions`)).body.versions).toEqual([]);
    expect((await zoe.put(`${place.url}/notes/${note.id}`, { title: 'x', body: '', revision: 1 })).status).toBe(404);
    expect((await zoe.patch(`${place.url}/tasks/${one.id}`, { done: true })).status).toBe(404);
    expect((await zoe.del(`${place.url}/bookmarks/${link.id}`)).status).toBe(404);
    expect((await zoe.post(`${place.url}/rooms/${room}/notes`, { title: 'x' })).status).toBe(404);
    // Another workspace is another world.
    const other = await createWorkspace(server, 'Elsewhere');
    expect((await other.owner.get(`${other.url}/notes/${note.id}`)).status).toBe(404);
    // Whoever is taken out loses all of it, and their tasks wait for somebody else.
    expect((await leo.get<TaskList>(`${place.url}/tasks`)).body.tasks).toHaveLength(1);
    await place.owner.del(`${place.url}/rooms/${room}/members/${leo.userId}`);
    expect([await found(leo), (await leo.get<TaskList>(`${place.url}/tasks`)).body.tasks]).toEqual([[0, 0], []]);
    expect((await maya.get<TaskList>(`${place.url}/rooms/${room}/tasks`)).body.tasks[0]!.ownerId).toBeNull();
    // A deleted note is found by nobody.
    await maya.del(`${place.url}/notes/${note.id}`);
    expect(await found(maya)).toEqual([0, 1]);
  });

  it('can be read but not changed in an archived channel', async () => {
    const { place, maya, room } = await inner('Archive');
    const note = await write(place, maya, room, 'Old', 'text');
    const { body: one } = await task(place, maya, room, { title: 'Old task', ownerId: maya.userId });
    await place.owner.patch(`${place.url}/rooms/${room}`, { archived: true });
    expect((await maya.get<Note>(`${place.url}/notes/${note.id}`)).body.body).toBe('text');
    expect((await maya.put(`${place.url}/notes/${note.id}`, { title: 'x', body: '', revision: 1 })).status).toBe(403);
    expect((await maya.patch(`${place.url}/tasks/${one.id}`, { done: true })).status).toBe(403);
    expect((await task(place, maya, room, { title: 'New' })).status).toBe(403);
    expect((await maya.get<TaskList>(`${place.url}/tasks`)).body.tasks).toEqual([]);
  });
});

describe('tasks', () => {
  it('come from a message, and outlive it without its words', async () => {
    const { place, maya, leo, zoe, room } = await inner('From a message');
    const { messageId } = (await place.send(maya, room, 'Please send the invoice')).body;
    const { body: made } = await task(place, leo, room, { title: 'Send the invoice', messageId, ownerId: maya.userId, list: 'Money' });
    expect(made).toMatchObject({ list: 'Money', message: { id: messageId, gone: false }, ownerId: maya.userId });
    expect((await task(place, leo, room, { title: 'x', ownerId: zoe.userId })).status).toBe(404);
    expect((await task(place, leo, place.generalId, { title: 'x', messageId })).status).toBe(404);
    // Two people change different things at the same moment. Both count.
    await Promise.all([maya.patch(`${place.url}/tasks/${made.id}`, { done: true }), leo.patch(`${place.url}/tasks/${made.id}`, { dueOn: '2027-01-15' })]);
    await maya.del(`${place.url}/messages/${messageId}`);
    const [now] = (await leo.get<TaskList>(`${place.url}/rooms/${room}/tasks`)).body.tasks;
    expect(now).toMatchObject({ title: 'Send the invoice', dueOn: '2027-01-15', doneBy: maya.userId, message: { id: messageId, gone: true } });
    expect((await maya.patch(`${place.url}/tasks/${made.id}`, { dueOn: '2027-02-31' })).status).toBe(422);
  });

  it('and notes go with a workspace that is deleted', async () => {
    const { place, maya, room } = await inner('Goes');
    await write(place, maya, room, 'Note');
    await task(place, maya, room, { title: 'Task', ownerId: maya.userId });
    await maya.post(`${place.url}/rooms/${room}/bookmarks`, { title: 'Link', url: 'https://example.com' });
    for (const url of ['javascript:alert(1)', 'ftp://example.com', 'nothing']) expect((await maya.post(`${place.url}/rooms/${room}/bookmarks`, { title: 'x', url })).status).toBe(422);
    expect((await maya.get<BookmarkList>(`${place.url}/rooms/${room}/bookmarks`)).body.bookmarks).toHaveLength(1);
    expect((await maya.get<NoteList>(`${place.url}/rooms/${room}/notes`)).body.notes).toHaveLength(1);
    expect((await place.owner.post(`${place.url}/deletion`, { name: 'Goes', password: PASSWORD })).status).toBe(200);
    await sql('UPDATE deletions SET purge_after = now()');
    for (let round = 0; round < 10; round++) await sql('SELECT authz.purge_due()');
    for (const table of ['notes', 'tasks', 'bookmarks', 'note_versions', 'workspaces']) expect(await sql(`SELECT 1 FROM ${table} WHERE ${table === 'workspaces' ? 'id' : 'workspace_id'} = $1`, [place.id])).toEqual([]);
  });
});
