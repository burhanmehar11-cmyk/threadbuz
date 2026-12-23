import { QueryClientProvider } from '@tanstack/react-query';
import { OPEN_PATH, type Me } from '@threadbuz/contracts';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { leftOnPurpose, queryClient, useConfig, useMe } from './data/session.ts';
import { keepNext } from './lib/pending.ts';
import { Frame, Problem, Splash } from './pages/account/Frame.tsx';
import { Join } from './pages/account/Join.tsx';
import { Open } from './pages/account/Open.tsx';
import { Forgot, Reset, Verify } from './pages/account/Recovery.tsx';
import { SignIn } from './pages/account/SignIn.tsx';
import { SignUp } from './pages/account/SignUp.tsx';
import { Start } from './pages/account/Start.tsx';
import { Crash } from './ui/Crash.tsx';
import { ToastProvider } from './ui/Toast.tsx';

const Operator = lazy(() => import('./pages/operator/Operator.tsx'));
const Workspace = lazy(() => import('./pages/workspace/Workspace.tsx'));

export function App() {
  return (
    <Crash>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <BrowserRouter>
            <Suspense fallback={<Splash />}>
              <Routes>
                <Route path={OPEN_PATH} element={<Open />} />
                <Route path="/signin" element={<SignIn />} />
                <Route path="/signup" element={<SignUp />} />
                <Route path="/forgot" element={<Forgot />} />
                <Route path="/reset" element={<Reset />} />
                <Route path="/verify" element={<Verify />} />
                <Route path="/join" element={<Join />} />
                <Route path="/start" element={<SignedIn otherwise={<NewHere />}>{(me) => <Start me={me} />}</SignedIn>} />
                <Route path="/operator" element={<SignedIn>{(me) => (me.operator ? <Operator me={me} /> : <Missing />)}</SignedIn>} />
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

function SignedIn({ children, otherwise = <ToSignIn /> }: { children: (me: Me) => ReactNode; otherwise?: ReactNode }) {
  const me = useMe();
  if (me.data) return children(me.data);
  if (me.isPending) return <Splash />;
  if (me.isError) return <Problem error={me.error} onRetry={() => me.refetch()} />;
  return otherwise;
}

/** The public pages send people here to start a workspace. Where anyone can register, most of them have no account yet. */
function NewHere() {
  const config = useConfig();
  if (config.isPending) return <Splash account />;
  return <Navigate to={config.data?.publicSignup && !leftOnPurpose() ? '/signup' : '/signin'} replace />;
}

/** Remembers where the person was going, unless they left on purpose. */
function ToSignIn() {
  const { pathname, search } = useLocation();
  useEffect(() => keepNext(leftOnPurpose() ? null : pathname + search), [pathname, search]);
  return <Navigate to="/signin" replace />;
}

const Missing = () => (
  <Frame title="Page not found" lead="The address may be incomplete, or the page has moved.">
    <Link className="btn primary wide" to={OPEN_PATH}>Go to ThreadBuz</Link>
  </Frame>
);
