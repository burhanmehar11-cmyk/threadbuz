import { ArrowRight, Icon } from '../../ui/Icon.tsx';
import { checkedOn, COMPARISONS, type ComparisonKey } from '../content/comparisons.ts';
import { ActionBar, DateOf, Onward, PageHead, type Ctx } from '../page.tsx';
import { COMPARE, isBuilt, PAGES } from '../routes.ts';

export const CompareHub = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page">
    <PageHead ctx={ctx} title="Which tool fits your team?" lead="Compare a campaign handoff, a recurring meeting and a client approval before deciding what to move." />
    <ul className="rows">
      {COMPARE.filter((key) => isBuilt(key, ctx.settings)).map((key) => (
        <li key={key}>
          <h2><a href={PAGES[key].path} data-cta={`comparison:${key}`}>{COMPARISONS[key].heading}</a></h2>
          <p>{COMPARISONS[key].question}</p>
          <Icon as={ArrowRight} />
        </li>
      ))}
    </ul>
    <ActionBar ctx={ctx} placement="comparison" />
  </div>
);

export function ComparePage({ ctx }: { ctx: Ctx }) {
  const { name, heading, question, rows, verdict, next } = COMPARISONS[ctx.key as ComparisonKey];
  const sources = [...new Map(rows.map(({ claim }) => [claim.source.url, claim])).values()];
  const [keep, move] = verdict.split(/(?<=\.) (?=Try )/);
  return (
    <div className="wrap page">
      <PageHead ctx={ctx} title={heading} lead={question} />
      {/* The roles keep this a table for screen readers when narrow screens stack its cells. */}
      <table className="compare" role="table">
        <caption className="sr">{name} next to the ThreadBuz example, task by task</caption>
        <thead role="rowgroup">
          <tr role="row"><th scope="col" role="columnheader">Task</th><th scope="col" role="columnheader">{name}</th><th scope="col" role="columnheader">ThreadBuz example</th></tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map(({ task, claim, ours }) => (
            <tr key={task} role="row">
              <th scope="row" role="rowheader">{task}</th>
              <td role="cell" data-label={name}>{claim.text}</td>
              <td role="cell" data-label="ThreadBuz example">{ours}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="points">
        <h2 className="wide">Which one fits?</h2>
        <p>{keep}</p>
        <p>{move}</p>
      </section>
      <p className="sources">
        Sources: {sources.map(({ source, plan }, index) => <span key={source.url}>{index > 0 && ', '}<a href={source.url} rel="noreferrer">{source.label}</a> ({plan})</span>)}.
        {' '}Last checked on <DateOf day={checkedOn(COMPARISONS[ctx.key as ComparisonKey])} />. {name} is a trademark of its owner, who has no part in this page. Plans change, so check the source before you decide.
      </p>
      <div className="actions">
        <a className="btn primary" href={PAGES.demo.path} data-cta="comparison:demo">Try the review flow</a>
      </div>
      <Onward to={next.to} placement="comparison">{next.label}</Onward>
    </div>
  );
}
