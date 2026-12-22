import { QueryClientProvider } from '@tanstack/react-query';
import type { Me } from '@threadbuz/contracts';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { leftOnPurpose, queryClient, useMe } from './data/session.ts';
import { keepNext, lastWorkspace, nextPath, pendingInvite } from './lib/pending.ts';
import { Frame, Problem, Splash } from './pages/account/Frame.tsx';
import { Join } from './pages/account/Join.tsx';
import { Forgot, Reset, Verify } from './pages/account/Recovery.tsx';
import { SignIn } from './pages/account/SignIn.tsx';
import { SignUp } from './pages/account/SignUp.tsx';
import { Start } from './pages/account/Start.tsx';
import { Crash } from './ui/Crash.tsx';
import { ToastProvider } from './ui/Toast.tsx';

const Workspace = lazy(() => import('./pages/workspace/Workspace.tsx'));

export function App() {
  return (
    <Crash>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <BrowserRouter>
            <Suspense fallback={<Splash />}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/signin" element={<SignIn />} />
                <Route path="/signup" element={<SignUp />} />
                <Route path="/forgot" element={<Forgot />} />
                <Route path="/reset" element={<Reset />} />
                <Route path="/verify" element={<Verify />} />
                <Route path="/join" element={<Join />} />
                <Route path="/start" element={<SignedIn>{(me) => <Start me={me} />}</SignedIn>} />
                <Route path="/w/:workspaceId/*" element={<SignedIn>{(me) => <Workspace me={me} />}</SignedIn>} />
                <Route path="*" element={<Missing />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </ToastProvider>
      </QueryClientProvider>
    </Crash>
  );
}

function SignedIn({ children }: { children: (me: Me) => ReactNode }) {
  const me = useMe();
  if (me.data) return children(me.data);
  if (me.isPending) return <Splash />;
  if (me.isError) return <Problem error={me.error} onRetry={() => void me.refetch()} />;
  return <ToSignIn />;
}

/** Remembers where the person was going, unless they left on purpose. */
function ToSignIn() {
  const { pathname, search } = useLocation();
  useEffect(() => keepNext(leftOnPurpose() ? null : pathname + search), [pathname, search]);
  return <Navigate to="/signin" replace />;
}

/** Decides where a visit begins. */
function Home() {
  const me = useMe();
  if (me.isPending) return <Splash />;
  if (me.isError) return <Problem error={me.error} onRetry={() => void me.refetch()} />;
  if (pendingInvite()) return <Navigate to="/join" replace />;
  if (!me.data) return <Navigate to="/signin" replace />;
  const next = nextPath();
  if (next) return <Navigate to={next} replace />;
  const { workspaces, user } = me.data;
  const last = lastWorkspace(user.id);
  const workspace = workspaces.find((item) => item.id === last) ?? workspaces[0];
  return <Navigate to={workspace ? `/w/${workspace.id}` : '/start'} replace />;
}

const Missing = () => (
  <Frame title="Page not found" lead="The address may be incomplete, or the page has moved.">
    <Link className="btn primary wide" to="/">Go to ThreadBuz</Link>
  </Frame>
);
