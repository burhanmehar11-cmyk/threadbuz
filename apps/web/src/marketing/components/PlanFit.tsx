import { useRef, useState } from 'react';
import { track } from '../analytics/track.ts';
import { planFor, readNeeds, type FitPlan, type NeedKey } from '../plan-fit.ts';

const FIELDS: Record<NeedKey, { label: string; error: string }> = {
  staff: { label: 'Staff', error: 'Enter a whole number of 1 or more.' },
  projects: { label: 'Active projects', error: 'Enter a whole number of 1 or more.' },
  reviews: { label: 'Review invitations a month', error: 'Enter a whole number of 0 or more.' },
};
const KEYS = Object.keys(FIELDS) as NeedKey[];

/** Suggests a plan from three numbers. The limits arrive with the page, never with the script. */
export function PlanFit({ plans }: { plans: FitPlan[] }) {
  const [typed, setTyped] = useState<Record<NeedKey, string>>({ staff: '', projects: '', reviews: '' });
  const [wrong, setWrong] = useState<NeedKey[]>([]);
  const [result, setResult] = useState<FitPlan | 'none' | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const submit = () => {
    const read = readNeeds(typed);
    if ('wrong' in read) {
      setWrong(read.wrong);
      setResult(null);
      form.current?.querySelector<HTMLInputElement>(`#fit-${read.wrong[0]}`)?.focus();
      return;
    }
    const plan = planFor(read.needs, plans);
    setWrong([]);
    setResult(plan ?? 'none');
    track({ name: 'plan_estimate', result: plan?.id === 'studio' || plan?.id === 'agency' ? plan.id : 'none' });
  };
  return (
    <form
      ref={form}
      className="fit form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="fit-fields">
        {KEYS.map((key) => (
          <div key={key}>
            <label htmlFor={`fit-${key}`}>{FIELDS[key].label}</label>
            <input
              id={`fit-${key}`} type="text" inputMode="numeric" autoComplete="off" maxLength={6} value={typed[key]}
              aria-invalid={wrong.includes(key) || undefined} aria-describedby={wrong.includes(key) ? `fit-${key}-error` : undefined}
              onChange={(event) => {
                setTyped({ ...typed, [key]: event.target.value });
                setWrong(wrong.filter((item) => item !== key));
                // An answer for other numbers would mislead.
                setResult(null);
              }}
            />
            {wrong.includes(key) && <p className="error" id={`fit-${key}-error`}>{FIELDS[key].error}</p>}
          </div>
        ))}
      </div>
      <button type="submit" className="btn primary">Find a plan</button>
      <div className="fit-result" role="status">
        {result === 'none' && <p><b>These plans don’t cover that combination.</b></p>}
        {result && result !== 'none' && (
          <p><b>{result.name} covers this.</b> Up to {result.seats} staff, {result.projects} active projects and {result.reviews} review invitations a month, with {result.storage} of storage.</p>
        )}
        {result && <p className="hint">Estimate based on seats, projects and invitations. Check storage separately.</p>}
      </div>
    </form>
  );
}
