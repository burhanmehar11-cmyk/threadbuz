import type { LucideIcon } from 'lucide-react';
import {
  AtSign, BellOff, Building2, FileImage, Hash, Images, KeyRound, Laptop, LogOut, MailOpen, MessageSquareText, MessagesSquare, Moon, PenLine, Search,
  Settings2, Shield, Type, UserPlus, UserRound, Users, WifiOff,
} from '../../ui/Icon.tsx';

/**
 * Everything the public pages say that ThreadBuz can do today. Nothing gets on this list without a test that would fail if it
 * stopped being true: the file, and the name of the test in it. A unit test makes sure that each of them exists.
 */
export interface Feature {
  icon: LucideIcon;
  title: string;
  text: string;
  proof: readonly { file: string; test: string }[];
}
export interface FeatureGroup {
  id: 'talk' | 'overview' | 'anywhere' | 'control';
  title: string;
  items: readonly Feature[];
}
const ui = (test: string) => ({ file: 'tests/e2e/ui/shell.spec.ts', test });
const talk = (test: string) => ({ file: 'tests/e2e/app/talk.spec.ts', test });
const everyday = (test: string) => ({ file: 'tests/e2e/app/everyday.spec.ts', test });
const accounts = (test: string) => ({ file: 'tests/e2e/app/accounts.spec.ts', test });
const pictures = (test: string) => ({ file: 'tests/e2e/app/pictures.spec.ts', test });
const server = (file: 'accounts' | 'hosted' | 'messages' | 'migrations' | 'realtime' | 'workspaces', test: string) => ({ file: `tests/integration/${file}.test.ts`, test });

export const TODAY: readonly FeatureGroup[] = [
  {
    id: 'talk',
    title: 'Talk',
    items: [
      { icon: Hash, title: 'Public and private channels', text: 'Open to the whole team, or only to the people you add.', proof: [server('messages', 'shows public channels to the team and private ones only to the people in them')] },
      { icon: MessagesSquare, title: 'Direct messages', text: 'One conversation with each colleague, always in the same place.', proof: [server('messages', 'opens one direct conversation per pair, however many tabs ask at once')] },
      { icon: MessageSquareText, title: 'Threads', text: 'Answers stay under the message they belong to.', proof: [server('messages', 'threads replies one level deep, inside one room')] },
      { icon: FileImage, title: 'Pictures', text: 'Attach, drop or paste them. Where and how a photo was taken stays with you.', proof: [pictures('pictures arrive with their message, open in full and are found again'), pictures('pictures can be dropped on a conversation, pasted, and sent in a thread without a word'), { file: 'apps/server/test/pictures.test.ts', test: 'keeps the pixels and drops everything else' }] },
      { icon: AtSign, title: 'Mentions and emoji', text: 'Type @ to reach a colleague, or everyone in the channel.', proof: [ui('completes a mention with the keyboard'), { file: 'apps/web/test/richtext.test.ts', test: 'highlights only people the server says were mentioned, longest name first' }] },
      { icon: PenLine, title: 'Edit and delete', text: 'Correct your message later. Deleted words disappear for everyone.', proof: [server('messages', 'lets only the author change a message, and notices an older draft'), server('messages', 'removes deleted words everywhere, including from the log and earlier versions')] },
    ],
  },
  {
    id: 'overview',
    title: 'Keep the overview',
    items: [
      { icon: MailOpen, title: 'Unread on every device', text: 'What you read on your phone counts as read on your computer.', proof: [talk('reading on one device counts on the other')] },
      { icon: BellOff, title: 'Quiet where you want it', text: 'Choose per channel: every message, only mentions, or nothing.', proof: [server('messages', 'keep each person’s star, mute and notification choice to themselves')] },
      { icon: Search, title: 'Quick switcher', text: 'Press Ctrl K or ⌘ K and jump to a channel or person.', proof: [everyday('jumps to a channel or a person from the keyboard')] },
      { icon: UserRound, title: 'Who is here, who is typing', text: 'See who is around before you ask.', proof: [server('realtime', 'shows typing only to people looking at a room they may read'), server('realtime', 'follows the most active tab, and survives a page reload')] },
      { icon: Images, title: 'Every picture in one place', text: 'Browse what was shared with you, by channel or all at once.', proof: [pictures('pictures arrive with their message, open in full and are found again')] },
      { icon: Type, title: 'Drafts that wait', text: 'An unfinished message is still there when you come back.', proof: [everyday('keeps an unfinished message in its own conversation')] },
    ],
  },
  {
    id: 'anywhere',
    title: 'Work from anywhere',
    items: [
      { icon: Laptop, title: 'Nothing to install', text: 'It opens in the browser on a computer, tablet or phone.', proof: [ui('shows one pane at a time on a phone')] },
      { icon: WifiOff, title: 'Made for bad connections', text: 'Write while you’re offline. The message is sent once, as soon as you’re back.', proof: [talk('two people talk, one loses the network, and nobody loses a message'), talk('a message whose confirmation got lost is not sent twice')] },
      { icon: Moon, title: 'Light, dark and compact', text: 'Choose a look, or let it follow your system.', proof: [ui('remembers the theme across a reload'), everyday('follows the look of the device, and packs messages closer when asked')] },
      { icon: Settings2, title: 'Works without a mouse', text: 'Write, format, send and move around from the keyboard.', proof: [ui('writes, formats and sends without a pointer'), ui('opens message actions from the keyboard and moves through them')] },
      { icon: Building2, title: 'Several workspaces', text: 'Move between teams without signing out.', proof: [{ file: 'tests/e2e/app/visitors.spec.ts', test: 'somebody with several workspaces chooses, and then returns to that one' }] },
    ],
  },
  {
    id: 'control',
    title: 'Stay in control',
    items: [
      { icon: UserPlus, title: 'Invitations for one person', text: 'Each link works once, for the address it was made for.', proof: [server('workspaces', 'lets exactly the invited person in, once')] },
      { icon: Shield, title: 'Clear roles', text: 'Owners and admins look after people and settings.', proof: [server('workspaces', 'follows the permission table')] },
      { icon: KeyRound, title: 'Sign in with Google', text: 'No extra password to remember.', proof: [accounts('somebody new gets an account without a password')] },
      { icon: Users, title: 'Your devices at a glance', text: 'See where you are signed in and end any session.', proof: [accounts('people see where they are signed in, and end it from anywhere')] },
      { icon: LogOut, title: 'Access ends at once', text: 'Remove somebody and their open windows lose the conversation.', proof: [server('workspaces', 'cuts a removed member off at once, from every address they knew'), talk('a removed member and a stranger get nothing')] },
    ],
  },
];

/** Work that is planned and not finished. Shown as such, without a date. */
export const NEXT = [
  { title: 'Reviews with real clients', demo: true },
  { title: 'Search across messages', demo: true },
  { title: 'Reactions and saved messages' },
  { title: 'Export of your workspace' },
  { title: 'Calls' },
] as const;

/** What a team can rely on when its work is confidential. The same rule: no statement without its test. */
export const PRIVACY: readonly Feature[] = [
  { icon: Hash, title: 'Private channels stay invisible', text: 'Colleagues outside a private channel see neither its name nor a single message. That includes the owner of the workspace.', proof: [server('messages', 'shows public channels to the team and private ones only to the people in them'), server('messages', 'refuses a public name twice, but never reveals that a private channel has it')] },
  { icon: Shield, title: 'Every request is checked twice', text: 'The server decides who may read a channel. The database checks again before it hands out a single row.', proof: [server('migrations', 'protects every tenant table with row security'), server('workspaces', 'never lets one see, name or change anything of the other')] },
  { icon: LogOut, title: 'Leaving means leaving', text: 'Suspend or remove somebody and their access ends in every open window, without waiting for a new page.', proof: [talk('a suspended member is locked out at once, and back in without reloading'), server('realtime', 'stop at the moment someone is taken out of a room or the workspace')] },
  { icon: KeyRound, title: 'No trackers on this website', text: 'No marketing cookies, no ad pixels, and nothing loaded from other companies.', proof: [{ file: 'tests/e2e/marketing/counting.spec.ts', test: 'off, which is the default, means no request, no channel and no trace' }] },
];
