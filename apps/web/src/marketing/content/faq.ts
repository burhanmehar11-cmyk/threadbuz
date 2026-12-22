import type { SiteSettings } from '../settings.ts';

/** Questions people ask before they try it. The page shows them, and the data for search engines repeats them word for word. */
export const faq = ({ released, pricing, signin, signup }: SiteSettings): [question: string, answer: string][] => [
  ['Can I try ThreadBuz without an account?', 'Yes. The interactive example uses a fictional campaign. It sends no emails and resets when you start over.'],
  ['What is ThreadBuz?', 'ThreadBuz is team chat for agencies, studios and everyone who works for clients. It has channels, threads and direct messages, and it runs in the browser. Its aim is to keep a client’s decision next to the conversation that led to it.'],
  ['Can I use it just for team chat?', 'Yes. In the example, channels and threads work independently of the review. You decide which drafts need feedback.'],
  ['What works today, and what comes next?', `Channels, threads, direct messages, mentions, unread markers across devices, roles and invitations work today. ${released.reviews ? 'So do client reviews.' : 'Reviews with real clients, search and file uploads come next. You can already try reviews and search with sample data.'}`],
  ['What does the client see?', released.reviews
    ? 'After verifying their email, the reviewer sees the selected version and can approve it or request changes. They do not join your workspace.'
    : 'Switch to Client view to see the selected image and caption. Your team’s thread stays in Team view.'],
  ['What happens when someone requests a change?', 'The team prepares a new version. You can compare the earlier feedback with the revised caption before approving it.'],
  ['Can I invite a real client from this demo?', 'No. This walkthrough uses sample people and sample decisions.'],
  ['Is ThreadBuz an alternative to Slack or Pumble?', `For channels, threads and direct messages, yes. It has no ${released.search ? 'calls yet' : 'search, file uploads or calls yet'} and no app directory, so stay with your current tool if you depend on those. The comparison pages list the differences with their sources.`],
  ...(signin ? [['How do I get a workspace?', signup
    ? 'Choose “Start a workspace” and invite your team with a link.'
    : 'ThreadBuz is in a pilot. If a team has invited you, open the link in your invitation and sign in. New workspaces are not open to everyone yet, so the demo is the best place to start.'] satisfies [string, string]] : []),
  ['Who can read a private channel?', 'In your workspace, only the people in it. Not even the owner sees its name or its messages until somebody in the channel adds them.'],
  ['Do I have to install anything?', 'No. ThreadBuz opens in the browser on a computer, a tablet or a phone. Your unread messages are the same on each of them.'],
  // The pricing page has no sizes or limits to look up while they are held back.
  ['How much does it cost?', pricing === 'hidden' ? 'The demo is free. Prices for workspaces are still being tested.' : 'The demo is free. See the pricing page for workspace sizes, review limits and plan details.'],
];
