import type { PageKey } from '../routes.ts';

/** One statement about another product, with the evidence for it. Nothing about another product is written anywhere else. */
export interface Claim {
  text: string;
  source: { label: string; url: string };
  /** The subscription the statement is about. */
  plan: string;
  /** Edition of the page that was read. Terms can differ elsewhere. */
  market: string;
  /** The day somebody compared the statement with its source. */
  checked: string;
  /** Anything but supported keeps the page out of a public build. */
  state: 'supported' | 'unconfirmed';
  /** What the source said that day, for whoever checks it next. Never shown on the site. */
  evidence: string;
}
export interface Comparison {
  /** Product name as text. No logo, and no suggestion that its owner endorses this. */
  name: string;
  heading: string;
  question: string;
  rows: readonly { task: string; claim: Claim; ours: string }[];
  verdict: string;
  /** The page on this site that goes further into the same question. */
  next: { label: string; to: PageKey };
}

const CHECKED = '2026-12-22';
const SLACK_GUESTS = { label: 'Slack guest access', url: 'https://slack.com/help/articles/202518103-Understand-guest-roles-in-Slack' };
const SLACK_FREE = { label: 'Slack Free limits', url: 'https://slack.com/help/articles/27204752526611-Feature-limitations-on-the-free-version-of-Slack' };
const PUMBLE = { label: 'Pumble plans', url: 'https://pumble.com/pricing' };
const TEAMS = { label: 'Microsoft Teams business plans', url: 'https://www.microsoft.com/en-us/microsoft-teams/compare-microsoft-teams-business-options' };
const PLANABLE = { label: 'Planable pricing and approval options', url: 'https://planable.io/pricing/' };

export type ComparisonKey = 'slack' | 'pumble' | 'microsoft_teams' | 'planable';
export const COMPARISONS: Record<ComparisonKey, Comparison> = {
  slack: {
    name: 'Slack',
    heading: 'ThreadBuz vs Slack for client projects',
    question: 'Does your client need to join a conversation, or simply check one image and caption?',
    rows: [
      {
        task: 'Bring a client into the conversation',
        claim: {
          text: 'Paid Slack plans support guests with access to selected channels.',
          source: SLACK_GUESTS, plan: 'Paid plans', market: 'United States, English', checked: CHECKED, state: 'supported',
          evidence: '“Guests are only available on Slack’s paid plans.” “Multi-Channel Guests have access to only the channels you specify.” Single-channel guests are free and limited to one channel.',
        },
        ours: 'Guests see the channels you choose, and nothing else. A reviewer sees a particular draft in the walkthrough.',
      },
      {
        task: 'Find older work',
        claim: {
          text: 'Slack Free exposes the most recent 90 days of message and file history.',
          source: SLACK_FREE, plan: 'Slack Free', market: 'United States, English', checked: CHECKED, state: 'supported',
          evidence: '“On the free version of Slack, you’ll be limited to the most recent 90 days of message and file history.” Data older than one year is deleted.',
        },
        ours: 'Search messages by word, channel, person and date. How long messages are kept is not promised yet.',
      },
    ],
    verdict: 'Keep Slack if your projects depend on the ready-made apps in its directory. In ThreadBuz you connect programs of your own. Try ThreadBuz if clients usually need to check a deliverable, and your team needs a record of the specific revision.',
    next: { label: 'See how client approvals work', to: 'client_approvals' },
  },
  pumble: {
    name: 'Pumble',
    heading: 'ThreadBuz vs Pumble for small teams',
    question: 'How much of your week goes into team chat, and how much goes into chasing a final answer?',
    rows: [
      {
        task: 'Start a team chat',
        claim: {
          text: 'The free plan supports an unlimited number of users and channels.',
          source: PUMBLE, plan: 'Free', market: 'United States, US dollars', checked: CHECKED, state: 'supported',
          evidence: 'Free card: “$0 for unlimited number of users” and “Unlimited channels”. Other limits apply, such as 10 GB of storage per workspace.',
        },
        ours: 'Browse a sample channel and open its replies.',
      },
      {
        task: 'Look back at work',
        claim: {
          text: 'The free plan lists unlimited message history.',
          source: PUMBLE, plan: 'Free', market: 'United States, US dollars', checked: CHECKED, state: 'supported',
          evidence: 'Free card: “Unlimited message history”. FAQ: “You can have an unlimited number of users and access your entire chat history.”',
        },
        ours: 'Open a decision and compare the accepted caption with the earlier draft.',
      },
    ],
    verdict: 'Choose Pumble if free chat and long-running message history solve the problem. Try the ThreadBuz example if finding which version was approved still takes too much time.',
    next: { label: 'See plans and limits', to: 'pricing' },
  },
  microsoft_teams: {
    name: 'Microsoft Teams',
    heading: 'ThreadBuz vs Microsoft Teams for agency work',
    question: 'Think about the last client meeting. What did you need to find afterward?',
    rows: [
      {
        task: 'Talk through a change',
        claim: {
          text: 'Teams Essentials includes chat, calls and video meetings.',
          source: TEAMS, plan: 'Microsoft Teams Essentials', market: 'United States, English', checked: CHECKED, state: 'supported',
          evidence: 'Listed in the brief as checked on this day. The page refuses automated readers, so it was compared with a search index of Microsoft’s own pages: unlimited chat, video and audio calling, group meetings of up to 30 hours. Open the page by hand at the next check.',
        },
        ours: 'Use a message thread to discuss a caption. Calls are outside this demo.',
      },
      {
        task: 'Return to the work',
        claim: {
          text: 'Teams Essentials supports file sharing and tasks.',
          source: TEAMS, plan: 'Microsoft Teams Essentials', market: 'United States, English', checked: CHECKED, state: 'supported',
          evidence: 'Same way of checking: “file sharing, tasks, and polling” with 10 GB of cloud storage per user. Microsoft’s partner table of April 2022 did not list Planner for this plan, so read this line first at the next check.',
        },
        ours: 'Open the approved image and wording in one sample record.',
      },
    ],
    verdict: 'Choose Teams when meetings and calls drive the work. Try ThreadBuz if the next step after a meeting is usually a written decision on a draft.',
    next: { label: 'Follow a conversation in a thread', to: 'threads' },
  },
  planable: {
    name: 'Planable',
    heading: 'ThreadBuz vs Planable for creative approvals',
    question: 'Do you need to manage a publishing calendar or check the decision behind one piece of work?',
    rows: [
      {
        task: 'Plan a campaign',
        claim: {
          text: 'Workspaces include a calendar and campaigns.',
          source: PLANABLE, plan: 'Basic, Pro and Enterprise', market: 'US dollars', checked: CHECKED, state: 'supported',
          evidence: 'A workspace “holds its own pages, calendar, team, campaigns, and approval flow”. The number of campaigns differs by plan.',
        },
        ours: 'Start with a channel and a draft. The demo does not schedule posts.',
      },
      {
        task: 'Approve a post',
        claim: {
          text: 'Approval choices vary by subscription.',
          source: PLANABLE, plan: 'Basic, Pro and Enterprise', market: 'US dollars', checked: CHECKED, state: 'supported',
          evidence: 'Basic: “None & Optional”. Pro: “None, Optional & Required”. Enterprise: “Multi-level approvals”.',
        },
        ours: 'Request a caption change, check the update and copy the accepted text.',
      },
    ],
    verdict: 'Choose Planable when planning, approvals and publishing need a shared calendar. Try ThreadBuz if your team already publishes elsewhere and needs a decision in the conversation.',
    next: { label: 'Use the approval checklist', to: 'approval_checklist' },
  },
};

export const RECHECK_DAYS = 90;
const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
/** Every statement is supported by its source and was compared with it within the last 90 days. */
export const isCurrent = (comparison: Comparison, today: string): boolean =>
  comparison.rows.every(({ claim }) => claim.state === 'supported' && days(claim.checked, today) >= 0 && days(claim.checked, today) <= RECHECK_DAYS);
/** The oldest check counts, because that is what a reader can rely on. */
export const checkedOn = (comparison: Comparison): string => comparison.rows.map(({ claim }) => claim.checked).sort()[0]!;
