import { mergeText, type Note } from '@threadbuz/contracts';
import { describe, expect, it } from 'vitest';
import { ApiError, type Api } from '../src/data/api.ts';
import { NoteEditor } from '../src/data/content.ts';

const lines = (...all: string[]) => all.join('\n');
describe('joining two changes of one text', () => {
  it.each([
    ['different lines', 'a\nb\nc\nd', 'A\nb\nc\nd', 'a\nb\nc\nD', 'A\nb\nc\nD'],
    ['one adds, one deletes elsewhere', 'a\nb\nc\nd', 'a\nx\nb\nc\nd', 'a\nb\nc', 'a\nx\nb\nc'],
    ['both add at the end', 'a', 'a\nmine', 'a\ntheirs', 'a\ntheirs\nmine'],
    ['the same change', 'a\nb', 'a\nB', 'a\nB', 'a\nB'],
    ['from nothing', '', 'mine', '', 'mine'],
    ['an added line after a changed one', 'a\nb', 'a\nb\nc', 'a\nB', 'a\nB\nc'],
  ])('%s', (_, base, mine, theirs, text) => expect(mergeText(base, mine, theirs)).toEqual({ text, clean: true }));
  it('says so when both changed the same line, and then does what is wanted', () => {
    const [base, mine, theirs] = [lines('a', 'b', 'c', 'd', 'e'), lines('a', 'b1', 'c', 'd', 'E'), lines('A', 'b2', 'c', 'd', 'e')];
    expect(mergeText(base, mine, theirs, 'mine')).toEqual({ text: lines('a', 'b1', 'c', 'd', 'E'), clean: false });
    expect(mergeText(base, mine, theirs, 'theirs')).toEqual({ text: lines('A', 'b2', 'c', 'd', 'E'), clean: false });
    expect(mergeText(base, mine, theirs, 'both').text).toBe(lines('A', 'b2', 'a', 'b1', 'c', 'd', 'E'));
  });
  it('gives both sides the same text, whoever comes first, and loses no line', () => {
    let seed = 7;
    const random = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most;
    for (let round = 0; round < 400; round++) {
      const base = Array.from({ length: random(12) }, () => `l${random(6)}`);
      const change = (tag: string) => {
        const text = [...base];
        for (let i = 0; i < 1 + random(3); i++) text.splice(random(text.length + 1), random(3), ...(random(2) ? [`${tag}${round}.${i}`] : []));
        return text;
      };
      const [mine, theirs] = [change('m'), change('t')];
      const joined = mergeText(base.join('\n'), mine.join('\n'), theirs.join('\n')).text.split('\n');
      for (const line of [...mine, ...theirs]) if (/^[mt]\d/.test(line)) expect(joined).toContain(line);
      expect(mergeText(base.join('\n'), base.join('\n'), theirs.join('\n')).text).toBe(theirs.join('\n'));
    }
  });
  it('compares long texts quickly', () => {
    const base = Array.from({ length: 9000 }, (_, i) => `line ${i}`);
    const [mine, theirs] = [base.with(10, 'mine'), base.with(8990, 'theirs')];
    const start = performance.now();
    const { text, clean } = mergeText(base.join('\n'), mine.join('\n'), theirs.join('\n'));
    expect([clean, text.includes('mine') && text.includes('theirs')]).toEqual([true, true]);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe('two people writing one note', () => {
  /** Stands for the server: refuses what was made on an old revision. */
  function server(body: string) {
    let note = { id: 'n', roomId: 'r', title: 'Plan', body, revision: 1, createdBy: 'u', updatedBy: 'u', updatedAt: '' } as Note;
    let away = false;
    const api = {
      get: () => (away ? Promise.reject(new ApiError('offline', '')) : Promise.resolve(note)),
      put: (_: string, input: { title: string; body: string; revision: number }) => {
        if (away) return Promise.reject(new ApiError('offline', ''));
        if (input.revision !== note.revision) return Promise.reject(new ApiError('stale_version', ''));
        return Promise.resolve((note = { ...note, title: input.title, body: input.body, revision: note.revision + 1 }));
      },
    } as unknown as Api;
    return { api, now: () => note, open: () => new NoteEditor(api, note), cut: (off: boolean) => (away = off) };
  }
  it('end with the same text, also after a moment without network', async () => {
    const there = server(lines('one', 'two', 'three', 'four'));
    const [a, b] = [there.open(), there.open()];
    a.write({ body: lines('ONE', 'two', 'three', 'four') });
    b.write({ body: lines('one', 'two', 'three', 'four', 'five'), title: 'The plan' });
    there.cut(true);
    await b.save();
    expect(b.state.status).toBe('offline');
    there.cut(false);
    await Promise.all([a.save(), b.save()]);
    await b.save();
    a.arrived(there.now());
    b.arrived(there.now());
    expect(there.now()).toMatchObject({ title: 'The plan', body: lines('ONE', 'two', 'three', 'four', 'five') });
    for (const editor of [a, b]) expect(editor.state).toMatchObject({ body: there.now().body, title: 'The plan', status: 'saved' });
    a.close();
    b.close();
  });
  it('have to choose when they changed the same line', async () => {
    const there = server('We meet at nine');
    const [a, b] = [there.open(), there.open()];
    a.write({ body: 'We meet at ten' });
    b.write({ body: 'We meet at eight' });
    await a.save();
    await b.save();
    expect(b.state).toMatchObject({ status: 'conflict', body: 'We meet at eight', theirs: { body: 'We meet at ten' } });
    // Nothing is saved over it before somebody decides.
    await b.save();
    expect(there.now().body).toBe('We meet at ten');
    b.settle('both');
    await b.save();
    expect(there.now().body).toBe('We meet at ten\nWe meet at eight');
    a.close();
    b.close();
  });
});
