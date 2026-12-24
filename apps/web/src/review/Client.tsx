import { LOCATOR, PICTURE_TYPES, type ClientItem, type PublicClientPage, type PublicReview } from '@threadbuz/contracts';
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { isCode, messageOf } from '../data/api.ts';
import { fit } from '../lib/fit.ts';
import { calendarDay } from '../lib/time.ts';
import { useTitle } from '../lib/title.ts';
import { RichText } from '../room/RichText.tsx';
import { Button } from '../ui/Button.tsx';
import { FormError } from '../ui/Field.tsx';
import { ArrowLeft, ArrowRight, Check, FileText, Icon, Link2 } from '../ui/Icon.tsx';
import { Door } from './Door.tsx';
import { Opened } from './Opened.tsx';
import { clientPortal, type ClientPortal } from './portal.ts';
import { Around, Message, NO_NOTES, Waiting, type Notes } from './Review.tsx';
import './client.css';

type Stage = { at: 'loading' } | { at: 'broken' } | { at: 'away'; error: unknown } | { at: 'door'; why: 'over' | 'left' | null } | { at: 'open'; data: PublicClientPage };
type Page = NonNullable<PublicClientPage['page']>;
const EVERY_MS = 30_000;

/** The page a team keeps for one client. The door is the same as for a review. */
export function Client({ locator }: { locator: string }) {
  const [client] = useState(() => clientPortal(locator));
  const [stage, setStage] = useState<Stage>(LOCATOR.test(locator) ? { at: 'loading' } : { at: 'broken' });
  const [version, setVersion] = useState<string | null>(null);
  /** The document that is open. */
  const [reading, setReading] = useState<string | null>(null);
  /** What somebody has written so far, by what it answers. It outlives the half hour a code is good for. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useTitle(stage.at === 'open' ? 'Your page' : 'Open your page');

  const show = useCallback((data: PublicClientPage) => setStage({ at: 'open', data }), []);
  const over = useCallback(() => setStage({ at: 'door', why: 'over' }), []);
  const load = useCallback(
    () =>
      client.read().then(show, (error: unknown) =>
        setStage((now) => (isCode(error, 'unauthenticated') ? { at: 'door', why: now.at === 'open' ? 'over' : null } : now.at === 'open' ? now : { at: 'away', error })),
      ),
    [client, show],
  );
  const { at } = stage;
  useEffect(() => {
    if (at === 'loading') void load();
    if (at !== 'open') return;
    const look = () => document.visibilityState === 'visible' && void load();
    const timer = setInterval(look, EVERY_MS);
    window.addEventListener('focus', look);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', look);
    };
  }, [at, load]);
  // Whoever listens instead of looking is taken to what is new. The first view needs no such help.
  const first = useRef(true);
  useEffect(() => {
    if (at === 'loading') return;
    if (first.current) first.current = false;
    else document.querySelector<HTMLElement>('h1')?.focus();
  }, [at, version, reading]);

  const page = stage.at === 'open' ? stage.data.page : null;
  const doc = page?.items.find((item) => item.kind === 'doc' && item.id === reading);
  const tint = page?.tint;
  let body: ReactNode;
  if (stage.at === 'loading') body = <Waiting label="Opening your page" />;
  else if (stage.at === 'broken') body = <Message title="This link isn’t complete" text="Part of it is missing. Open it again from the message, or copy all of it into the address bar." />;
  else if (stage.at === 'away') body = <Message title="Can’t connect" text={messageOf(stage.error)}><Button variant="primary" wide onClick={() => setStage({ at: 'loading' })}>Try again</Button></Message>;
  else if (stage.at === 'door') body = <Door key={stage.why} client={client} why={stage.why} page onOpen={show} />;
  else if (!stage.data.page) body = <Message title="This page is closed" text="The team closed it, or took your address off it. If you still need it, ask them." />;
  else if (version) body = <OneReview key={version} client={client} version={version} onBack={() => { setVersion(null); void load(); }} onOver={over} />;
  else if (doc) body = <Document doc={doc} onBack={() => setReading(null)} />;
  else body = <Home client={client} page={stage.data.page} most={stage.data.uploadBytes ?? 0} onRead={setReading} me={stage.data.email} drafts={drafts} onDraft={(id, text) => setDrafts((now) => ({ ...now, [id]: text }))} onChange={show} onOver={over} onReview={setVersion} />;
  return <Around email={stage.at === 'open' ? stage.data.email : null} logo={page?.logo ? { src: client.logo, alt: page.workspace } : undefined} tint={tint} onLeave={() => void client.leave().then(() => { setVersion(null); setReading(null); setStage({ at: 'door', why: 'left' }); }, () => load())}>{body}</Around>;
}

interface HomeProps {
  client: ClientPortal;
  page: Page;
  /** The largest picture the server takes. */
  most: number;
  onRead: (doc: string) => void;
  me: string;
  drafts: Record<string, string>;
  onDraft: (id: string, text: string) => void;
  onChange: (data: PublicClientPage) => void;
  onOver: () => void;
  onReview: (version: string) => void;
}
function Home({ client, page, most, onRead, me, drafts, onDraft, onChange, onOver, onReview }: HomeProps) {
  const of = (kind: ClientItem['kind']) => page.items.filter((item) => item.kind === kind);
  const asked = of('question').filter(({ answer }) => answer === null);
  const answered = of('question').filter(({ answer }) => answer !== null).toReversed();
  const pending = page.reviews.filter(({ state }) => state === 'pending');
  const decided = page.reviews.filter(({ state }) => state !== 'pending');
  const [steps, links, news, messages, docs, pictures] = [of('step'), of('link'), of('news').toReversed(), of('message'), of('doc'), of('picture')];
  const done = steps.filter((step) => step.done).length;
  /** The ID of a message that hasn't arrived yet, so trying again never writes it twice. */
  const [next, setNext] = useState(() => crypto.randomUUID());
  const send = (work: Promise<PublicClientPage>, draft: string) =>
    work.then(
      (data) => {
        onDraft(draft, '');
        onChange(data);
      },
      (error: unknown) => {
        if (!isCode(error, 'unauthenticated')) throw error;
        onOver();
      },
    );
  const write = (id: string) => ({ value: drafts[id] ?? '', onValue: (text: string) => onDraft(id, text) });
  const count = pending.length + asked.length;
  return (
    <main className="client">
      <header className="intro">
        <p className="from"><b>{page.workspace}</b> keeps this page for you</p>
        <h1 tabIndex={-1} dir="auto">{page.client}</h1>
        {page.welcome ? <p className="lead words" dir="auto">{page.welcome}</p> : null}
      </header>
      <div className="client-main">
        <Part title="Waiting for you" note={count ? String(count) : undefined}>
          {count ? null : <p className="quiet"><Icon as={Check} size={18} />Nothing right now. You’re all caught up.</p>}
          {pending.map((review) => (
            <article key={review.version} className="ask">
              <p className="from">A decision, version {review.ordinal}</p>
              <h3 dir="auto">{review.title}</h3>
              <Button variant="primary" onClick={() => onReview(review.version)}>Look and decide<Icon as={ArrowRight} /></Button>
            </article>
          ))}
          {asked.map((question) => (
            <article key={question.id} className="ask">
              <p className="from">A question{question.dueOn ? `, please answer by ${calendarDay(question.dueOn)}` : ''}</p>
              <h3 dir="auto">{question.title}</h3>
              {question.body ? <p className="words" dir="auto">{question.body}</p> : null}
              <Write label="Your answer" button="Send the answer" choices={question.choices} {...write(question.id)} onSend={(text) => send(client.answer(question.id, text), question.id)} />
            </article>
          ))}
        </Part>
        {news.length ? <Part title="News">{news.map((item) => <article key={item.id} className="note"><h3 dir="auto">{item.title}</h3><p className="from">{calendarDay(item.createdAt.slice(0, 10))}</p>{item.body ? <p className="words" dir="auto">{item.body}</p> : null}</article>)}</Part> : null}
        <Part title="Pictures">
          {pictures.length ? (
            <ul className="shots">
              {pictures.map((item) => <li key={item.id}><a href={client.picture(item.image!.id)} target="_blank" rel="noopener noreferrer"><img src={client.picture(item.image!.id, 'preview')} alt="" width={item.image!.width} height={item.image!.height} loading="lazy" /><b dir="auto">{item.title}</b></a><small>{item.fromTeam ? page.workspace : item.by === me ? 'You' : item.by}</small></li>)}
            </ul>
          ) : <p className="quiet">Send the team a photo, a logo or a screenshot.</p>}
          <SendPicture client={client} most={most} onDone={onChange} onOver={onOver} />
        </Part>
        <Part title="Messages">
          {messages.length ? (
            <ul className="talk">
              {messages.map((item) => <li key={item.id} className={item.fromTeam ? undefined : 'mine'}><b className="from">{item.fromTeam ? page.workspace : item.by === me ? 'You' : item.by}</b><p className="words" dir="auto">{item.body}</p></li>)}
            </ul>
          ) : <p className="quiet">Write to the team whenever something comes up. They answer here.</p>}
          <Write label="Your message" button="Send" {...write('message')} onSend={(text) => send(client.say(next, text), 'message').then(() => setNext(crypto.randomUUID()))} />
        </Part>
      </div>
      <aside className="client-side">
        {steps.length ? (
          <Part title="Next steps">
            <p className="progress"><progress max={steps.length} value={done} aria-label="Steps done" /><small>{done} of {steps.length} done</small></p>
            <ul className="steps-list">
              {steps.map((step) => (
                <li key={step.id} className={step.done ? 'done' : undefined}>
                  <span className="mark" aria-hidden>{step.done ? <Icon as={Check} size={14} /> : null}</span>
                  <div><b dir="auto">{step.title}</b><small>{step.done ? 'Done' : step.dueOn ? `By ${calendarDay(step.dueOn)}` : 'Open'}</small>{step.body ? <p className="words" dir="auto">{step.body}</p> : null}</div>
                </li>
              ))}
            </ul>
          </Part>
        ) : null}
        {docs.length ? <Part title="Documents">{docs.map((item) => <button key={item.id} type="button" className="go" onClick={() => onRead(item.id)}><Icon as={FileText} /><span><b dir="auto">{item.title}</b><small>{calendarDay(item.createdAt.slice(0, 10))}</small></span></button>)}</Part> : null}
        {links.length ? <Part title="Links">{links.map((item) => <a key={item.id} className="go" href={item.url!} target="_blank" rel="noopener noreferrer"><Icon as={Link2} /><span><b dir="auto">{item.title}</b><small>{new URL(item.url!).hostname}</small></span></a>)}</Part> : null}
        {decided.length || answered.length ? (
          <Part title="What you decided">
            {decided.map((review) => <button key={review.version} type="button" className="go" onClick={() => onReview(review.version)}><Icon as={Check} /><span><b dir="auto">{review.title}</b><small>{review.state === 'approved' ? 'Approved' : 'Changes requested'}, version {review.ordinal}</small></span></button>)}
            {answered.map((item) => <article key={item.id} className="note"><b dir="auto">{item.title}</b><p className="words" dir="auto">{item.answer}</p>{item.by === me ? null : <p className="from">{item.by}</p>}</article>)}
          </Part>
        ) : null}
      </aside>
    </main>
  );
}

function Part({ title, note, children }: { title: string; note?: string | undefined; children: ReactNode }) {
  const id = useId();
  return <section className="part" aria-labelledby={id}><h2 id={id}>{title}{note ? <span className="count">{note}</span> : null}</h2>{children}</section>;
}

function Write({ label, button, choices = [], value, onValue, onSend }: { label: string; button: string; choices?: string[]; value: string; onValue: (text: string) => void; onSend: (text: string) => Promise<void> }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!value.trim()) return setProblem(choices.length ? 'Pick one first.' : 'Write something first.');
    setBusy(true);
    setProblem(null);
    await onSend(value).catch((error: unknown) => setProblem(messageOf(error)));
    setBusy(false);
  };
  return (
    <form className="write" onSubmit={(event) => void submit(event)} noValidate>
      {choices.length ? <fieldset className="choices"><legend>{label}</legend>{choices.map((choice) => <label key={choice}><input type="radio" name={id} checked={value === choice} onChange={() => onValue(choice)} /><span dir="auto">{choice}</span></label>)}</fieldset> : <><label htmlFor={id}>{label}</label>
      <textarea id={id} className="textarea" rows={3} maxLength={2000} value={value} onChange={(event) => onValue(event.target.value)} /></>}
      <FormError>{problem}</FormError>
      <Button type="submit" busy={busy}>{button}</Button>
    </form>
  );
}

/** One picture at a time. What arrived stays, whatever happens to the next one. */
function SendPicture({ client, most, onDone, onOver }: { client: ClientPortal; most: number; onDone: (data: PublicClientPage) => void; onOver: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    setProblem(null);
    try {
      for (const file of files) {
        if (!PICTURE_TYPES.some((type) => type === file.type)) throw new Error(`${file.name} isn’t a picture in the format PNG, JPEG or WebP.`);
        setProgress(0);
        onDone(await client.send(crypto.randomUUID(), await fit(file, most), { signal: new AbortController().signal, onProgress: setProgress }));
      }
    } catch (error) {
      if (isCode(error, 'unauthenticated')) onOver();
      else setProblem(error instanceof Error && error.constructor === Error ? error.message : messageOf(error));
    }
    setProgress(null);
  };
  return (
    <div className="send-picture">
      <input ref={input} type="file" className="sr-only" aria-label="Pictures to send" tabIndex={-1} accept={PICTURE_TYPES.join(',')} multiple onChange={(event) => void send(event)} />
      <Button busy={progress !== null} onClick={() => input.current?.click()}>Send pictures</Button>
      {progress === null ? null : <progress value={progress} aria-label="Sending" />}
      <FormError>{problem}</FormError>
    </div>
  );
}

/** Something longer to read, as the team wrote it. */
function Document({ doc, onBack }: { doc: ClientItem; onBack: () => void }) {
  return (
    <main className="document">
      <p className="back no-print"><Button variant="quiet" onClick={onBack}><Icon as={ArrowLeft} />Back to your page</Button></p>
      <article className="part"><h1 tabIndex={-1} dir="auto">{doc.title}</h1><p className="from">{calendarDay(doc.createdAt.slice(0, 10))}</p><div className="words rich" dir="auto"><RichText body={doc.body} /></div></article>
    </main>
  );
}

function OneReview({ client, version, onBack, onOver }: { client: ClientPortal; version: string; onBack: () => void; onOver: () => void }) {
  const [review] = useState(() => client.review(version));
  const [data, setData] = useState<PublicReview | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [notes, setNotes] = useState<Notes>(NO_NOTES);
  const load = useCallback(() => review.read().then(setData, (error: unknown) => (isCode(error, 'unauthenticated') ? onOver() : setProblem(error))), [review, onOver]);
  useEffect(() => void load(), [load]);
  return (
    <div className="client-review">
      <p className="back no-print"><Button variant="quiet" onClick={onBack}><Icon as={ArrowLeft} />Back to your page</Button></p>
      {data ? <Opened client={review} data={data} notes={notes} onNotes={setNotes} onChange={setData} onReload={load} onOver={onOver} /> : problem ? <Message title="This isn’t here any more" text={messageOf(problem)} /> : <Waiting />}
    </div>
  );
}
