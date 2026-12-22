import { PLANS } from '@threadbuz/contracts';
import { PlanFit } from '../components/PlanFit.tsx';
import { fitPlans, HIDDEN, PLAN_TEXT, planRows, PROPOSED } from '../content/plans.ts';
import { Island } from '../island.tsx';
import { ActionBar, PageHead, type Ctx } from '../page.tsx';

export function Pricing({ ctx }: { ctx: Ctx }) {
  const rows = planRows(ctx.settings);
  const rulesAreTrue = ctx.settings.released.entitlements;
  return (
    <div className="wrap page">
      <PageHead ctx={ctx} title="Choose a workspace for your team." lead="Compare staff seats, active client projects and the number of reviews you send." />
      {ctx.settings.pricing === 'proposed' && <p className="notice">{PROPOSED}</p>}
      {rows ? (
        <ul className="plans">
          {rows.map((plan) => (
            <li key={plan.id}>
              <h2>{plan.name}</h2>
              <p>{plan.text}</p>
              <p className="price">{plan.price}</p>
              <dl>{plan.limits.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <p className="notice">{HIDDEN}</p>
          <ul className="plans brief">{PLANS.map((plan) => <li key={plan.id}><h2>{plan.name}</h2><p>{PLAN_TEXT[plan.id]}</p></li>)}</ul>
        </>
      )}
      {rows && (rulesAreTrue || ctx.settings.review) && (
        <p className="prose">
          One active project means one client label. Archiving a project frees the active slot. Stored files still count toward storage. Reviewers do not take staff seats.
          {!rulesAreTrue && <span className="draft">Draft until the limits are tested in M7</span>}
        </p>
      )}
      {rows && (
        <section className="band-small" aria-labelledby="fit-title">
          <h2 id="fit-title">Which plan fits?</h2>
          <p>Suggests a monthly plan. The trial is separate, because its review invitations are a total.</p>
          <Island name="PlanFit" of={PlanFit} props={{ plans: fitPlans() }} />
        </section>
      )}
      <ActionBar ctx={ctx} placement="pricing" />
    </div>
  );
}
