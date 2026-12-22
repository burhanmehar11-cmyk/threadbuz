import { ClipboardCheck, Hash, MessageSquareText, Search } from 'lucide-react';
import { ArrowRight, Check, Icon, LockKeyhole } from '../../ui/Icon.tsx';
import halden from '../art/halden.svg';
import mono from '../art/mono.svg';
import ayaan from '../art/people/ayaan-tall.webp?no-inline';
import maya from '../art/people/maya-tall.webp?no-inline';
import zoe from '../art/people/zoe-tall.webp?no-inline';
import tidewater from '../art/tidewater.svg';
import { Boundary } from '../components/Boundary.tsx';
import { Devices } from '../components/Devices.tsx';
import { Avatar, Disclosure } from '../components/frame.tsx';
import { HeroExample } from '../components/HeroExample.tsx';
import { Versions } from '../components/Versions.tsx';
import { Walkthrough } from '../components/Walkthrough.tsx';
import { ARTICLES } from '../content/articles.ts';
import { COMPARISONS } from '../content/comparisons.ts';
import { faq } from '../content/faq.ts';
import { NEXT, PRIVACY, TODAY } from '../content/features.ts';
import { HIDDEN, PROPOSED, summary } from '../content/plans.ts';
import { ART, PEOPLE } from '../demo/sample.ts';
import { Island } from '../island.tsx';
import { ActionBar, Closing, Onward, type Ctx } from '../page.tsx';
import { COMPARE, isBuilt, PAGES, POSTS, type PageKey } from '../routes.ts';
import type { SiteSettings } from '../settings.ts';
import { ApprovalScene, ChannelsScene, River, SearchScene, ThreadScene } from './home-scenes.tsx';

/** The four things to read more about. The label says honestly whether it works today or only in the sample campaign. */
const essentials = ({ released }: SiteSettings) => [
  { to: 'team_chat', look: 'violet', icon: Hash, state: 'today', title: 'A channel for every client and project', text: 'Open a channel to the whole studio, or keep it to the people who work on it. Quick questions go into a direct message.', more: 'Explore team chat', scene: ChannelsScene },
  { to: 'threads', look: 'coral', icon: MessageSquareText, state: 'today', title: 'Feedback stays under the draft', text: 'Answer in a thread and the channel stays easy to read. You see at once how many replies are waiting there.', more: 'See how threads work', scene: ThreadScene },
  { to: 'client_approvals', look: 'mint', icon: ClipboardCheck, state: released.reviews ? 'today' : 'demo', title: 'One draft, one clear answer', text: 'The client sees the picture and the caption, never the discussion. Ask for a change, compare both versions and approve the final wording.', more: 'Explore client approvals', scene: ApprovalScene },
  { to: 'search', look: 'amber', icon: Search, state: released.search ? 'today' : 'demo', title: 'Find it by the word you remember', text: 'Type Friday and see the message next to the decision that came out of it.', more: 'See how search works', scene: SearchScene },
] as const satisfies readonly { to: PageKey; state: keyof typeof STATE; [key: string]: unknown }[];
const STATE = { today: 'Works today', demo: 'Try it in the demo' } as const;

/** The three from the example, beside it. The style sheet lights up whoever it is about at the moment. */
const TILES = [['maya', maya], ['zoe', zoe], ['ayaan', ayaan]] as const;

/** Four invented projects. The advice in them only uses what works today. */
const TEAMS = [
  { art: ART.src, title: 'Social media teams', text: 'One channel for each brand. The caption, the posting day and the last correction stay in the same conversation.', channels: ['sola-launch', 'sola-captions'] },
  { art: halden, title: 'Branding and packaging studios', text: 'Talk about a label in the thread below it. Nobody has to ask which of the two bags you mean.', channels: ['halden-packaging', 'halden-labels'] },
  { art: tidewater, title: 'Web design agencies', text: 'Keep the whole project in one channel, from the first sitemap to the last fix. Settle details in a direct message.', channels: ['tidewater-website', 'tidewater-photos'] },
  { art: mono, title: 'Event and campaign teams', text: 'Plan a line-up that is still secret in a private channel. Colleagues outside it can’t even see that it exists.', channels: ['mono-poster'], locked: 'mono-lineup' },
] as const;

export function Home({ ctx }: { ctx: Ctx }) {
  const { settings } = ctx;
  const live = settings.released.reviews;
  const built = <K extends PageKey>(keys: readonly K[]) => keys.filter((key) => isBuilt(key, settings));
  const comparisons = built(COMPARE);
  const guides = built(POSTS);
  const answers = faq(settings);
  return (
    <>
      <section className="hero" data-glow>
        <div className="aurora" aria-hidden="true"><i /><i /><i /><i /></div>
        <div className="wrap hero-copy">
          <p className="eyebrow"><span className="faces" aria-hidden="true"><Avatar who="maya" /><Avatar who="ayaan" /><Avatar who="zoe" /></span>Team chat for agencies</p>
          <h1>Your team’s conversations and <span className="marked">approvals<svg viewBox="0 0 300 20" preserveAspectRatio="none" aria-hidden="true"><path pathLength={1} d="M4 14C60 4 150 2 296 9" /></svg><i className="tick" aria-hidden="true"><Icon as={Check} size={18} /></i></span>, together.</h1>
          <p className="lead">
            {live
              ? 'Discuss a draft in a channel. Send your client the image and caption for review. Find the approved version when it’s time to publish.'
              : 'ThreadBuz gives every client a channel and every draft a thread. Follow one campaign from the first team message to the exact caption the client approved.'}
          </p>
          <ActionBar ctx={ctx} placement="hero" />
          <ul className="promises">
            {['No account needed for the demo', 'Runs in your browser', 'No tracking cookies'].map((text) => <li key={text}><Icon as={Check} size={16} />{text}</li>)}
          </ul>
        </div>
        <div className="wrap hero-example">
          <div className="floaters" aria-hidden="true">
            {TILES.map(([who, face]) => <p key={who} className={`tile ${who}`}><img src={face} width={320} height={400} alt="" loading="lazy" decoding="async" /><span><i />{PEOPLE[who].name}</span></p>)}
          </div>
          <Island name="HeroExample" of={HeroExample} props={{}} />
          <Disclosure />
        </div>
      </section>

      <section className="wrap band">
        <p className="statement"><span>The picture sits in a chat. The caption is in an email. The client’s yes came on a call. <b>ThreadBuz is built to keep all three in one place.</b></span></p>
      </section>

      <section className="band" id="channels">
        <River />
        <div className="wrap">
          <header className="intro" data-scene>
            <h2>Start with a channel for each client.</h2>
            <p className="lead">Give the campaign a home. Ask a quick question in a DM, keep revisions in the thread and {settings.released.search ? 'search for the answer later' : 'find the answer where you left it'}.</p>
          </header>
          <ul className="essentials">
            {essentials(settings).map(({ to, look, icon, state, title, text, more, scene: Scene }) => (
              <li key={to} className={`card ${look}`} data-scene data-glow>
                <div className="card-text">
                  <p className="card-label"><Icon as={icon} size={18} />{PAGES[to].label}<span>{STATE[state]}</span></p>
                  <h3>{title}</h3>
                  <p>{text}</p>
                  <a className="onward" href={PAGES[to].path} data-cta={`feature:${to}`}>{more}<Icon as={ArrowRight} /></a>
                </div>
                <Scene />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="wrap band" id="how-it-works">
        <div className="tray">
          <header className="intro" data-scene>
            <h2>Which caption did the client approve?</h2>
            <p className="lead">Walk through a change request and see what stays with your team.</p>
          </header>
          <Island name="Walkthrough" of={Walkthrough} props={{}} when="visible" />
        </div>
      </section>

      <section className="vault">
        <div className="wrap">
          <header className="intro" data-scene>
            <h2>Share the creative. Keep the discussion private.</h2>
            <p className="lead">Your team can debate the deadline in the thread. The client gets one version to review.</p>
          </header>
          <Island name="Boundary" of={Boundary} props={{}} when="visible" />
          <Disclosure />
          <Onward to="client_approvals" placement="feature">Explore client approvals</Onward>
        </div>
      </section>

      <section className="wrap band split history">
        <div className="history-example" data-scene><Island name="Versions" of={Versions} props={{ layout: 'rows' as const }} when="visible" /></div>
        <div data-scene>
          <h2>Find the approved version on publishing day.</h2>
          <p className="lead">{settings.released.search ? 'Search for Friday' : 'Try it with the sample campaign. Search for Friday'}, open the campaign and check the exact words beside the approved image.</p>
          <Onward to="search" placement="feature">See how search works</Onward>
        </div>
      </section>

      <section className="band today" id="features">
        <div className="wrap">
          <header className="intro" data-scene>
            <h2>What your team can use today.</h2>
            <p className="lead">This list has no promises in it. Every line works in ThreadBuz now and is covered by an automated test.</p>
          </header>
          <div className="groups">
            {TODAY.map(({ id, title, items }) => (
              <section key={id} className={`group ${id}`} data-scene data-glow>
                <h3>{title}</h3>
                <dl>
                  {items.map(({ icon, title: name, text }) => <div key={name}><dt><i><Icon as={icon} size={18} /></i>{name}</dt><dd>{text}</dd></div>)}
                </dl>
              </section>
            ))}
          </div>
          <div className="next" data-scene>
            <h3>Coming next</h3>
            <ul>{NEXT.map((item) => <li key={item.title}>{item.title}{'demo' in item && <span>In the demo</span>}</li>)}</ul>
          </div>
        </div>
      </section>

      <section className="wrap band" id="devices">
        <div className="sunset" data-scene>
          <i className="stars" aria-hidden="true" />
          <header className="intro">
            <h2>Read it here, answer it there.</h2>
            <p className="lead">ThreadBuz opens in the browser of your computer, tablet or phone. What you read on one of them is read on all of them. Pick light or dark, and take a look.</p>
          </header>
          <Island name="Devices" of={Devices} props={{}} when="visible" />
        </div>
      </section>

      <section className="wrap band" id="privacy">
        <header className="intro" data-scene>
          <h2>Private means private.</h2>
          <p className="lead">Client work is confidential. These rules hold in every workspace, and each of them is tested.</p>
        </header>
        <ul className="rules">
          {PRIVACY.map(({ icon, title, text }, index) => (
            <li key={title} className={`tint-${index}`} data-scene data-glow><i><Icon as={icon} size={22} /></i><h3>{title}</h3><p>{text}</p></li>
          ))}
        </ul>
      </section>

      <section className="band teams" id="teams">
        <div className="wrap">
          <header className="intro" data-scene>
            <h2>Built around client work.</h2>
            <p className="lead">Four sample projects show how a studio could set up its channels.</p>
          </header>
          <ul>
            {TEAMS.map((team) => (
              <li key={team.title} data-scene>
                <span className="teams-art"><img src={team.art} width={960} height={540} alt="" loading="lazy" decoding="async" /></span>
                <h3>{team.title}</h3>
                <p>{team.text}</p>
                <p className="tags">
                  {'locked' in team && <span><Icon as={LockKeyhole} size={14} />{team.locked}</span>}
                  {team.channels.map((name) => <span key={name}><Icon as={Hash} size={14} />{name}</span>)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="wrap band">
        <header className="intro" data-scene>
          <h2>Already using another chat tool?</h2>
          <p className="lead">{settings.pricing === 'hidden' ? 'Compare how your team talks and how clients review a draft.' : 'Compare how your team talks, how clients review a draft and what your workspace would cost.'}</p>
        </header>
        <div className="decide" data-scene>
          {comparisons.length > 0 && (
            <ul className="versus">
              {comparisons.map((key) => <li key={key}><a href={PAGES[key].path} data-cta={`comparison:${key}`}><b>ThreadBuz vs {PAGES[key].label}</b><span>{COMPARISONS[key].question}</span><Icon as={ArrowRight} /></a></li>)}
            </ul>
          )}
          <div className="price-note">
            {settings.pricing === 'proposed' && <p className="notice">{PROPOSED}</p>}
            <p>{summary(settings) ?? HIDDEN}</p>
            <Onward to="pricing" placement="pricing">{settings.pricing === 'hidden' ? 'See plans' : 'See plan limits'}</Onward>
          </div>
        </div>
      </section>

      <section className="wrap band guides">
        <header className="intro" data-scene>
          <h2>Guides for the next handoff.</h2>
          <p className="lead">Short, practical and free to use with any tool.</p>
        </header>
        <ul data-scene>
          <li><a href={PAGES.approval_checklist.path}><small>Checklist</small><b>{PAGES.approval_checklist.label}</b><span>{PAGES.approval_checklist.description}</span></a></li>
          {guides.map((key) => <li key={key}><a href={PAGES[key].path}><small>Article</small><b>{ARTICLES[key].title}</b><span>{ARTICLES[key].description}</span></a></li>)}
        </ul>
        <Onward to="resources" placement="feature">All guides</Onward>
      </section>

      <section className="wrap band faq">
        <header>
          <h2>Frequently asked questions</h2>
          <p className="lead">The quickest answer is to try it. The demo takes just a few clicks.</p>
        </header>
        <div>
          {answers.map(([question, answer], index) => (
            <details key={question} open={index === 0}><summary>{question}</summary><p>{answer}</p></details>
          ))}
        </div>
      </section>

      <Closing ctx={ctx} title="Bring one campaign into focus." text={live ? 'Start with one channel, one draft and one client decision.' : 'Try the caption change yourself. It takes just a few clicks.'} />
    </>
  );
}
