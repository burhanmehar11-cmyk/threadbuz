import { describe, expect, it } from 'vitest';
import { zip } from '../../server/src/lib/zip.ts';
import { plain, readDay, readExport, roomNameOf } from '../src/lib/slack.ts';
import { unzip } from '../src/lib/unzip.ts';

async function packed(files: Record<string, unknown>): Promise<Blob> {
  const entries = async function* () {
    for (const [name, value] of Object.entries(files)) {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      yield { name, content: name.endsWith('.txt') ? Buffer.from(text) : (async function* () { yield await Promise.resolve(text); })() };
    }
  };
  const parts: Buffer[] = [];
  for await (const part of zip(entries())) parts.push(part);
  return new Blob([new Uint8Array(Buffer.concat(parts))]);
}
const users = [{ id: 'U1', name: 'priya', profile: { display_name: 'Priya', email: 'Priya@Example.com' } }, { id: 'U2', name: 'noah', profile: { display_name: '', real_name: 'Noah Reed' } }];
const names = new Map([['U1', 'Priya'], ['U2', 'Noah Reed']]);

describe('a Slack export', () => {
  it('is read from its ZIP file, public channels only', async () => {
    const file = await packed({
      'channels.json': [{ id: 'C1', name: 'brand', members: ['U1', 'U9'], topic: { value: 'Logo' } }, { id: 'C2', name: 'old', is_archived: true }],
      'users.json': users, 'dms.json': [{ id: 'D1' }], 'groups.json': [{ id: 'G1' }], 'note.txt': 'plain',
      'brand/2023-11-15.json': [], 'brand/2023-11-14.json': [], 'brand/canvas.json': [], 'brands/2023-11-14.json': [], 'D1/2023-11-14.json': [{ text: 'secret' }],
    });
    const entries = await unzip(file);
    expect(await entries.find((entry) => entry.name === 'note.txt')!.text()).toBe('plain');
    const found = await readExport(entries);
    expect(found.leftOut).toBe(2);
    expect(found.names.get('U2')).toBe('Noah Reed');
    expect(found.channels.map(({ name, topic, archived, emails, days }) => [name, topic, archived, emails, days.map((day) => day.name)])).toEqual([
      ['brand', 'Logo', false, ['priya@example.com'], ['brand/2023-11-14.json', 'brand/2023-11-15.json']], ['old', '', true, [], []]]);
    expect(roomNameOf({ ...found.channels[0]!, name: 'Q&A' })).toMatch(/^q-?a$/);
  });
  it('is refused in words when it is something else', async () => {
    await expect(unzip(new Blob(['not a zip']))).rejects.toThrow(/isn’t a complete ZIP file/);
    await expect(readExport(await unzip(await packed({ 'a.json': [] })))).rejects.toThrow(/doesn’t look like a Slack export/);
    await expect(readExport(await unzip(await packed({ 'channels.json': '{', 'users.json': [] })))).rejects.toThrow('channels.json in this export can’t be read.');
  });
  it('turns Slack’s marks into words', () => {
    expect(plain('Hi <@U1> and <@U7>, see <https://a.example/x|the brief> or <https://a.example>, ask <!here> in <#C1|brand> &lt;b&gt; &amp;lt;', names))
      .toBe('Hi @Priya and @somebody, see the brief (https://a.example/x) or https://a.example, ask @here in #brand <b> &lt;');
  });
  it('keeps what people said, with its thread, and names files that stay behind', async () => {
    const text = (value: unknown) => ({ name: 'day', size: 1, text: () => Promise.resolve(JSON.stringify(value)) });
    const { messages, skipped } = await readDay(text([
      { ts: '1700000002.000200', user: 'U2', text: 'Yes', thread_ts: '1700000001.000100' },
      { ts: '1700000001.000100', user: 'U1', text: 'Ready?', thread_ts: '1700000001.000100', files: [{ name: 'logo.png' }] },
      { ts: '1700000003.0', user: 'U1', subtype: 'channel_join', text: 'joined' }, { ts: 'x', user: 'U1', text: 'broken' }, { ts: '1700000004.0', user: 'U1', text: ' ' },
      { ts: '1700000005.0', username: 'Robot', subtype: 'bot_message', text: `${'word '.repeat(1000)}end` },
    ]), names);
    expect(skipped).toBe(3);
    expect(messages.slice(0, 2)).toEqual([
      { key: '1700000001.000100', thread: null, author: 'Priya', text: 'Ready?\n[File not imported: logo.png]', at: '2023-11-14T22:13:21.000Z' },
      { key: '1700000002.000200', thread: '1700000001.000100', author: 'Noah Reed', text: 'Yes', at: '2023-11-14T22:13:22.000Z' }]);
    const long = messages.slice(2);
    expect(long.map((message) => [message.key, message.author])).toEqual([['1700000005.0', 'Robot'], ['1700000005.0#1', 'Robot']]);
    expect(long.every((message) => message.text.length <= 4000)).toBe(true);
    expect(long.map((message) => message.text).join(' ')).toBe(`${'word '.repeat(1000)}end`);
  });
});
