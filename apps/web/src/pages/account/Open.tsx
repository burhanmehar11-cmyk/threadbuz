import type { Me } from '@threadbuz/contracts';
import { Link, Navigate } from 'react-router';
import { useMe } from '../../data/session.ts';
import { lastWorkspace, nextPath, pendingInvite } from '../../lib/pending.ts';
import { ArrowRight, Icon } from '../../ui/Icon.tsx';
import { Frame, Problem, Splash } from './Frame.tsx';

/** Decides where a visit continues: an invitation, the page asked for before signing in, or a workspace. */
export function Open() {
  const me = useMe();
  if (me.isPending) return <Splash />;
  if (me.isError) return <Problem error={me.error} onRetry={() => me.refetch()} />;
  if (pendingInvite()) return <Navigate to="/join" replace />;
  if (!me.data) return <Navigate to="/signin" replace />;
  const next = nextPath();
  if (next) return <Navigate to={next} replace />;
  const { workspaces, user } = me.data;
  if (!workspaces.length) return <Navigate to="/start" replace />;
  // This browser only remembers a choice. The list comes from the server, so a workspace somebody left is not in it.
  const last = lastWorkspace(user.id);
  const open = workspaces.find((item) => item.id === last) ?? (last === null && workspaces.length === 1 ? workspaces[0] : undefined);
  return open ? <Navigate to={`/w/${open.id}`} replace /> : <Choose me={me.data} left={last !== null} />;
}

const Choose = ({ me, left }: { me: Me; left: boolean }) => (
  <Frame
    title="Choose a workspace"
    lead={left ? 'The workspace you had open here isn’t available to you anymore. You still have these.' : undefined}
    footer={`Signed in as ${me.user.email}`}
  >
    <ul className="choices">
      {me.workspaces.map((item) => <li key={item.id}><Link to={`/w/${item.id}`}><b>{item.name}</b><Icon as={ArrowRight} /></Link></li>)}
    </ul>
    {me.canCreateWorkspace ? <p className="switch"><Link to="/start">Create another workspace</Link></p> : null}
  </Frame>
);
