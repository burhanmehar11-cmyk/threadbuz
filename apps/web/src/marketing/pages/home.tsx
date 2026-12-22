import { ClipboardCheck, Hash, MessageSquareText, Search } from 'lucide-react';
import { ArrowRight, Icon } from '../../ui/Icon.tsx';
import { Boundary } from '../components/Boundary.tsx';
import { Disclosure } from '../components/frame.tsx';
import { HeroExample } from '../components/HeroExample.tsx';
import { Versions } from '../components/Versions.tsx';
import { Walkthrough } from '../components/Walkthrough.tsx';
import { HIDDEN, PROPOSED, summary } from '../content/plans.ts';
import { Island } from '../island.tsx';
import { ActionBar, Closing, Onward, type Ctx } from '../page.tsx';
import { COMPARE, isBuilt, PAGES } from '../routes.ts';
import type { SiteSettings } from '../settings.ts';

const ESSENTIALS = [
  { to: 'team_chat', icon: Hash, example: 'Where’s the launch brief?' },
  { to: 'threads', icon: MessageSquareText, example: '2 replies on the Friday caption.' },
  { to: 'client_approvals', icon: ClipboardCheck, example: 'Version 2 approved.' },
  { to: 'search', icon: Search, example: 'Find ‘Friday’ in the campaign.' },
] as const;

export const faq = ({ released, pricing }: SiteSettings): [string, string][] => [
  ['Can I try ThreadBuz without an account?', 'Yes. The interactive example uses a fictional campaign. It sends no emails and resets when you start over.'],
  ['Can I use it just for team chat?', 'Yes. In the example, channels and threads work independently of the review. You decide which drafts need feedback.'],
  ['What does the client see?', released.reviews
    ? 'After verifying their email, the reviewer sees the selected version and can approve it or request changes. They do not join your workspace.'
    : 'Switch to Client view to see the selected image and caption. Your team’s thread stays in Team view.'],
  ['What happens when someone requests a change?', 'The team prepares a new version. You can compare the earlier feedback with the revised caption before approving it.'],
  ['Can I invite a real client from this demo?', 'No. This walkthrough uses sample people and sample decisions.'],
  // The pricing page has no sizes or limits to look up while they are held back.
  ['How much does it cost?', pricing === 'hidden' ? 'The demo is free. Prices for workspaces are still being tested.' : 'The demo is free. See the pricing page for workspace sizes, review limits and plan details.'],
];

export function Home({ ctx }: { ctx: Ctx }) {
  const { settings } = ctx;
  const live = settings.released.reviews;
  const comparisons = COMPARE.filter((key) => isBuilt(key, settings));
  return (
    <>
      <section className="hero wrap">
        <div className="hero-copy">
          <p className="eyebrow">Team chat for agencies</p>
          <h1>Your team’s conversations and approvals, together.</h1>
          <p className="lead">
            {live
              ? 'Discuss a draft in a channel. Send your client the image and caption for review. Find the approved version when it’s time to publish.'
              : 'Follow one campaign from the first team message to the exact caption the client approved.'}
          </p>
          <ActionBar ctx={ctx} placement="hero" />
          <p className="small">No account needed for the demo.</p>
        </div>
        <div className="hero-example">
          <Island name="HeroExample" of={HeroExample} props={{}} />
          <Disclosure />
        </div>
      </section>

      <section className="wrap band">
        <h2>Start with a channel for each client.</h2>
        <p className="lead">Give the campaign a home. Ask a quick question in a DM, keep revisions in the thread and search for the answer later.</p>
        <ul className="essentials">
          {ESSENTIALS.map(({ to, icon, example }) => (
            <li key={to}>
              <a href={PAGES[to].path} data-cta={`feature:${to}`}>
                <Icon as={icon} size={22} />
                <b>{PAGES[to].label}</b>
                <span>“{example}”</span>
                <Icon as={ArrowRight} />
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="wrap band" id="how-it-works">
        <h2>Which caption did the client approve?</h2>
        <p className="lead">Walk through a change request and see what stays with your team.</p>
        <Island name="Walkthrough" of={Walkthrough} props={{}} when="visible" />
      </section>

      <section className="wrap band">
        <h2>Share the creative. Keep the discussion private.</h2>
        <p className="lead">Your team can debate the deadline in the thread. The client gets one version to review.</p>
        <Island name="Boundary" of={Boundary} props={{}} when="visible" />
        <Onward to="client_approvals" placement="feature">Explore client approvals</Onward>
      </section>

      <section className="wrap band split history">
        <Island name="Versions" of={Versions} props={{ layout: 'rows' as const }} when="visible" />
        <div>
          <h2>Find the approved version on publishing day.</h2>
          <p className="lead">Search for Friday, open the campaign and check the exact words beside the approved image.</p>
          <Onward to="search" placement="feature">See how search works</Onward>
        </div>
      </section>

      <section className="wrap band">
        <h2>Already using another chat tool?</h2>
        <p className="lead">Compare how your team talks, how clients review a draft and what your workspace would cost.</p>
        <div className="split decide">
          {comparisons.length > 0 && (
            <ul className="lines">
              {comparisons.map((key) => <li key={key}><a href={PAGES[key].path} data-cta={`comparison:${key}`}>ThreadBuz vs {PAGES[key].label}<Icon as={ArrowRight} /></a></li>)}
            </ul>
          )}
          <div className="price-note">
            {settings.pricing === 'proposed' && <p className="notice">{PROPOSED}</p>}
            <p>{summary(settings) ?? HIDDEN}</p>
            <Onward to="pricing" placement="pricing">{settings.pricing === 'hidden' ? 'See plans' : 'See plan limits'}</Onward>
          </div>
        </div>
      </section>

      <section className="wrap band split faq">
        <h2>Frequently asked questions</h2>
        <div>
          {faq(settings).map(([question, answer], index) => (
            <details key={question} open={index === 0}><summary>{question}</summary><p>{answer}</p></details>
          ))}
        </div>
      </section>

      <Closing ctx={ctx} title="Bring one campaign into focus." text={live ? 'Start with one channel, one draft and one client decision.' : 'Try the caption change yourself. It takes just a few clicks.'} />
    </>
  );
}
