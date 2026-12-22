import { ClipboardCheck, Hash, MessageSquareText, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { ArrowRight, Icon } from '../../ui/Icon.tsx';
import { ChannelsExample } from '../components/ChannelsExample.tsx';
import { SearchExample } from '../components/SearchExample.tsx';
import { ThreadExample } from '../components/ThreadExample.tsx';
import { Versions } from '../components/Versions.tsx';
import type { Released } from '../content/released.ts';
import { Island } from '../island.tsx';
import { ActionBar, Onward, PageHead, type Ctx } from '../page.tsx';
import { FEATURES, isBuilt, PAGES, type PageKey } from '../routes.ts';

export const FEATURE_ICON = { team_chat: Hash, threads: MessageSquareText, client_approvals: ClipboardCheck, search: Search } as const;

interface Feature {
  title: string;
  lead: string;
  example: ReactNode;
  /** Shown under the example. */
  after?: ReactNode;
  points: readonly [string, string][];
  /** What is still missing, until it has been released. */
  soon?: { needs: keyof Released; text: string };
  next: { label: string; to: PageKey };
}
export const FEATURE: Record<(typeof FEATURES)[number], Feature> = {
  team_chat: {
    title: 'Give every client a channel.',
    lead: 'Follow a campaign in one place, from the first brief to the final headline.',
    example: <Island name="ChannelsExample" of={ChannelsExample} props={{}} />,
    points: [
      ['Keep the brief close', 'Put the deadline and a link to the brief in the channel’s topic. It stays at the top, so a teammate joining on Friday can get up to speed.'],
      ['Take a question aside', 'Use a direct message for a quick check. Bring any decision the whole team needs back to the channel.'],
    ],
    next: { label: 'Follow the conversation in a thread', to: 'threads' },
  },
  threads: {
    title: 'Keep the feedback beside the draft.',
    lead: 'Open the replies on one image and follow the ideas that shaped the final caption.',
    example: <Island name="ThreadExample" of={ThreadExample} props={{}} />,
    points: [
      ['Answer in context', 'Ask about the launch date under the artwork so the designer knows exactly which post you mean.'],
      ['Separate discussion from approval', 'A thumbs-up in a thread can mean ‘looks good to me’. Use a review when you need a decision on a specific version.'],
    ],
    next: { label: 'See a client review', to: 'client_approvals' },
  },
  client_approvals: {
    title: 'Get a clear answer on one version.',
    lead: 'Choose an image and caption, preview the client’s view and follow a revision through to approval.',
    example: <Island name="Versions" of={Versions} props={{ layout: 'columns' as const }} />,
    after: <Onward to="demo" placement="example">Try the review</Onward>,
    points: [
      ['Check what leaves the team', 'Read the caption as your reviewer will see it. The internal conversation stays in the channel.'],
      ['Keep the decision with the work', 'Open the approved version to check the exact wording. A later edit needs a new review.'],
    ],
    soon: { needs: 'reviews', text: 'Reviews with real clients come next.' },
    next: { label: 'Use the approval checklist', to: 'approval_checklist' },
  },
  search: {
    title: 'Find the caption you agreed on.',
    lead: 'Try a word you remember and jump back to the message or decision that contains it.',
    example: <Island name="SearchExample" of={SearchExample} props={{}} />,
    points: [
      ['Go back to the source', 'Find the launch date in the thread and see the rest of the discussion around it.'],
      ['Check the version', 'Open the decision to confirm the wording before you copy it into a publishing tool.'],
    ],
    soon: { needs: 'search', text: 'Searching your own messages comes next.' },
    next: { label: 'Learn to name versions', to: 'name_creative_versions' },
  },
};

export const FeaturesHub = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page">
    <PageHead ctx={ctx} title="Team chat from brief to approval" lead="Pick the part of the campaign you want to try first." />
    <ul className="rows">
      {FEATURES.map((key) => (
        <li key={key}>
          <Icon as={FEATURE_ICON[key]} size={24} />
          <h2><a href={PAGES[key].path} data-cta={`feature:${key}`}>{PAGES[key].label}</a></h2>
          <p>{FEATURE[key].lead}</p>
          <Icon as={ArrowRight} />
        </li>
      ))}
    </ul>
    <ActionBar ctx={ctx} placement="feature" />
  </div>
);

export function FeaturePage({ ctx }: { ctx: Ctx }) {
  const feature = FEATURE[ctx.key as (typeof FEATURES)[number]];
  return (
    <div className="wrap page">
      <PageHead ctx={ctx} title={feature.title} lead={feature.lead} />
      <section className="example" aria-labelledby="example-title">
        <h2 id="example-title" className="example-title">Interactive preview</h2>
        <p className="disclosure">Sample data only. Northstar Studio and its campaign are fictional.{feature.soon && !ctx.settings.released[feature.soon.needs] && ` ${feature.soon.text}`}</p>
        {feature.example}
        {feature.after}
      </section>
      <div className="points">{feature.points.map(([title, text]) => <section key={title}><h2>{title}</h2><p>{text}</p></section>)}</div>
      {isBuilt(feature.next.to, ctx.settings) && <Onward to={feature.next.to} placement="feature">{feature.next.label}</Onward>}
      <ActionBar ctx={ctx} placement="feature" />
    </div>
  );
}
