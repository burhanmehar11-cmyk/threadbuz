import { ArrowRight, Icon } from '../../ui/Icon.tsx';
import { Checklist } from '../components/Checklist.tsx';
import { ARTICLES, isPublished, type ArticleKey, type Inline } from '../content/articles.ts';
import { CHECKLIST } from '../content/checklist.ts';
import { Island } from '../island.tsx';
import { ActionBar, DateOf, Onward, PageHead, type Ctx } from '../page.tsx';
import { holdback, isBuilt, PAGES, POSTS, type PageKey } from '../routes.ts';

const Row = ({ ctx, to, text }: { ctx: Ctx; to: PageKey; text: string }) => (
  <li>
    <h2><a href={PAGES[to].path}>{PAGES[to].label}</a>{holdback(to, ctx.settings) && <span className="draft">Draft</span>}</h2>
    <p>{text}</p>
    <Icon as={ArrowRight} />
  </li>
);

export const ResourcesHub = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page">
    <PageHead ctx={ctx} title="Tools for the next client handoff" lead="Check a draft, write a clearer request or put your campaign files in order." />
    <ul className="rows">
      <Row ctx={ctx} to="approval_checklist" text="Run through these six checks before asking someone to approve a draft." />
      {POSTS.filter((key) => isBuilt(key, ctx.settings)).map((key) => <Row key={key} ctx={ctx} to={key} text={ARTICLES[key].description} />)}
      {isBuilt('export', ctx.settings) && <Row ctx={ctx} to="export" text="Choose the export that matches the information you need." />}
    </ul>
    <ActionBar ctx={ctx} placement="feature" />
  </div>
);

export const ApprovalChecklist = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page printable">
    <PageHead ctx={ctx} title="Client approval checklist" lead="Run through these six checks before asking someone to approve a draft." />
    <Island name="Checklist" of={Checklist} props={{ items: CHECKLIST }} />
    <div className="print-notes" aria-hidden="true"><p>Notes</p></div>
    <Onward to="demo" placement="feature">Practice a client review</Onward>
  </div>
);

export const BlogHub = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page">
    <PageHead ctx={ctx} title="Field notes for agency teams" lead="Short guides for running a campaign from the first brief to the approved version." />
    <ul className="rows">
      {POSTS.filter((key) => isBuilt(key, ctx.settings)).map((key) => <Row key={key} ctx={ctx} to={key} text={ARTICLES[key].description} />)}
    </ul>
    <ActionBar ctx={ctx} placement="article" />
  </div>
);

const Text = ({ of }: { of: Inline[] }) => <>{of.map((part, index) => (part.type === 'code' ? <code key={index}>{part.text}</code> : part.text))}</>;

export function ArticlePage({ ctx }: { ctx: Ctx }) {
  const article = ARTICLES[ctx.key as ArticleKey];
  const related = article.related.filter((key) => key !== article.next.to && isBuilt(key, ctx.settings));
  return (
    <article className="wrap page article">
      <PageHead ctx={ctx} title={article.title}>
        {isPublished(article, ctx.settings.today) && (
          <p className="small">{article.byline && <>{article.byline} · </>}<DateOf day={article.published!} />{article.updated && <> · Updated <DateOf day={article.updated} /></>}</p>
        )}
      </PageHead>
      <div className="prose">
        {article.blocks.map((block, index) => {
          if (block.type === 'heading') return <h2 key={index}>{block.text}</h2>;
          if (block.type === 'quote') return <blockquote key={index}>{block.paragraphs.map((paragraph, at) => <p key={at}><Text of={paragraph} /></p>)}</blockquote>;
          return <p key={index}><Text of={block.content} /></p>;
        })}
      </div>
      <Onward to={article.next.to} placement="article">{article.next.label}</Onward>
      {related.length > 0 && (
        <aside className="related" aria-labelledby="related-title">
          <h2 id="related-title">Read next</h2>
          <ul>{related.map((key) => <li key={key}><a href={PAGES[key].path}>{PAGES[key].label}</a></li>)}</ul>
        </aside>
      )}
      <ActionBar ctx={ctx} placement="article" />
    </article>
  );
}

/** For review on this machine. It becomes public once exporting a workspace works and has been tested. */
export const ExportHelp = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page">
    <PageHead ctx={ctx} title="Keep a copy of your work." lead="Choose the export that matches the information you need." />
    <div className="points">
      <section>
        <h2>From the sample walkthrough</h2>
        <p>The demo on this site copies the approved caption and nothing else. It has no files and no history to take along.</p>
      </section>
      <section>
        <h2>From the original prototype</h2>
        <p>Open <b>Preferences</b> and choose <b>Export messages and reviews</b>. Your browser saves a JSON file with the sample conversations and reviews stored in that browser.</p>
      </section>
      <section>
        <h2>From a workspace</h2>
        <p>[To be written after the workspace export is built and tested: who may start it, what it contains, its format, how long the download works and what it leaves out.]</p>
      </section>
    </div>
    <Onward to="resources" placement="feature">Back to all guides</Onward>
  </div>
);
