import type { Placement } from '@threadbuz/contracts';
import { resolveActions, type Action, type Offer } from '../actions.ts';
import { useWorkspace } from '../session.ts';

export const Cta = ({ action, placement, className }: { action: Action; placement: Placement; className: string }) => (
  <a className={className} href={action.href} data-cta={`${placement}:${action.to}`}>{action.label}</a>
);

/** The main and second action for wherever the visitor is. */
export function Actions({ offer, here, placement, single, plum }: { offer: Offer; here: string; placement: Placement; single?: boolean; plum?: boolean }) {
  const { primary, secondary } = resolveActions(offer, useWorkspace(), here);
  return (
    <div className="actions">
      {primary && <Cta action={primary} placement={placement} className={plum ? 'btn on-plum' : 'btn primary'} />}
      {secondary && !single && <Cta action={secondary} placement={placement} className="btn" />}
    </div>
  );
}
