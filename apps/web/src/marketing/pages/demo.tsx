import { DISCLOSURE, Artwork } from '../components/frame.tsx';
import { Demo } from '../demo/Demo.tsx';
import { AYAAN, CAPTIONS, DECIDED_AT, FEEDBACK, MAYA, REVIEWER } from '../demo/sample.ts';
import { Island } from '../island.tsx';
import { Onward, type Ctx } from '../page.tsx';

export const DemoPage = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page demo-page">
    <header className="page-top">
      <h1>Try a client review</h1>
      <p className="disclosure">{DISCLOSURE} Nothing is sent to a client. Reset anytime.</p>
    </header>
    <noscript>
      <div className="prose">
        <p className="notice">The interactive steps need JavaScript. Here is the same example in order.</p>
        <ol>
          <li><b>The team’s thread.</b> Maya writes “{MAYA.text}” Ayaan answers “{AYAAN.text}”</li>
          <li><b>Version 1, as the client sees it.</b> <q>{CAPTIONS[1]}</q> The client answers “{FEEDBACK}”</li>
          <li><b>Version 2, with the change.</b> <q>{CAPTIONS[2]}</q></li>
          <li><b>The decision.</b> Version 2 approved. {REVIEWER}. {DECIDED_AT}.</li>
        </ol>
        <Artwork />
      </div>
    </noscript>
    <Island name="Demo" of={Demo} props={{ offer: ctx.offer }} />
    <Onward to="client_approvals" placement="example">Read how client approvals work</Onward>
  </div>
);
