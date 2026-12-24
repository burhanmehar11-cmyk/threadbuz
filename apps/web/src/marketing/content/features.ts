import type { LucideIcon } from 'lucide-react';
import {
  AlarmClock, AtSign, Bell, BellOff, Bookmark, Building2, CircleCheck, Download, FileImage, FileText, Folder, Hash, Images, KeyRound, Laptop, LogOut, MailOpen, MessageSquareText, MessagesSquare, Mic, Moon, PenLine, Phone, Search,
  Settings2, Shield, Smartphone, Smile, Type, UserPlus, UserRound, Users, WifiOff, Zap,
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
const marks = (test: string) => ({ file: 'tests/e2e/app/marks.spec.ts', test });
const profile = (test: string) => ({ file: 'tests/e2e/app/profile.spec.ts', test });
const data = (test: string) => ({ file: 'tests/e2e/app/data.spec.ts', test });
const moving = (test: string) => ({ file: 'tests/e2e/app/moving.spec.ts', test });
const planning = (test: string) => ({ file: 'tests/e2e/app/planning.spec.ts', test });
const content = (test: string) => ({ file: 'tests/e2e/app/content.spec.ts', test });
const calls = (test: string) => ({ file: 'tests/e2e/app/calls.spec.ts', test });
const server = (file: 'access' | 'accounts' | 'activity' | 'apps' | 'calls' | 'content' | 'guests' | 'hosted' | 'imports' | 'messages' | 'migrations' | 'pilot' | 'planning' | 'push' | 'realtime' | 'search' | 'workspaces', test: string) => ({ file: `tests/integration/${file}.test.ts`, test });

export const TODAY: readonly FeatureGroup[] = [
  {
    id: 'talk',
    title: 'Talk',
    items: [
      { icon: Hash, title: 'Public and private channels', text: 'Open to the whole team, or only to the people you add.', proof: [server('messages', 'shows public channels to the team and private ones only to the people in them')] },
      { icon: MessagesSquare, title: 'Direct messages', text: 'One conversation with each colleague, or with a small group, always in the same place.', proof: [planning('three people talk in a group, plan a message and share one'), server('messages', 'opens one direct conversation per pair, however many tabs ask at once')] },
      { icon: Phone, title: 'Calls', text: 'Up to four people talk from the browser, show their camera and share a screen. Nothing is recorded, and each workspace decides whether to turn it on.', proof: [calls('three people call each other, show a camera and a screen, and lose nobody'), server('calls', 'are off until the workspace turns them on, and end when it turns them off'), server('calls', 'hold a few people, count a vanished browser out, and move with somebody who joins again')] },
      { icon: Mic, title: 'Voice messages', text: 'Say it when typing takes too long. Up to five minutes, played right in the conversation.', proof: [calls('somebody without a microphone still takes part, and records a voice message where there is one'), server('calls', 'are kept like pictures, and only if they are sound')] },
      { icon: MessageSquareText, title: 'Threads', text: 'Answers stay under the message they belong to.', proof: [server('messages', 'threads replies one level deep, inside one room')] },
      { icon: FileImage, title: 'Pictures', text: 'Attach, drop or paste them. Where and how a photo was taken stays with you.', proof: [pictures('pictures arrive with their message, open in full and are found again'), pictures('pictures can be dropped on a conversation, pasted, and sent in a thread without a word'), { file: 'apps/server/test/pictures.test.ts', test: 'keeps the pixels and drops everything else' }] },
      { icon: AtSign, title: 'Mentions and emoji', text: 'Type @ to reach a colleague, or everyone in the channel.', proof: [ui('completes a mention with the keyboard'), { file: 'apps/web/test/richtext.test.ts', test: 'highlights only people the server says were mentioned, longest name first' }] },
      { icon: Smile, title: 'Reactions', text: 'A thumbs-up says enough, and saves everyone a message.', proof: [marks('a reaction reaches everyone once, however often two browsers send it')] },
      { icon: PenLine, title: 'Edit and delete', text: 'Correct your message later. Deleted words disappear for everyone.', proof: [server('messages', 'lets only the author change a message, and notices an older draft'), server('messages', 'removes deleted words everywhere, including from the log and earlier versions')] },
    ],
  },
  {
    id: 'overview',
    title: 'Keep the overview',
    items: [
      { icon: Search, title: 'Search that respects privacy', text: 'Find messages by their words, narrowed by channel, person or date. Only what you may read turns up.', proof: [{ file: 'tests/e2e/app/search.spec.ts', test: 'finds a message by its words, narrows the search and jumps to it' }] },
      { icon: AtSign, title: 'What concerns you', text: 'Mentions, replies and reactions wait in one list until you have seen them.', proof: [marks('tells people what concerns them, and nothing twice')] },
      { icon: Bookmark, title: 'Pinned and saved', text: 'Pin what everyone needs. Save what you want to come back to.', proof: [marks('keeps pins for everyone and saved messages for one person')] },
      { icon: Bell, title: 'Notifications', text: 'Hear about direct messages and mentions in another window, or while ThreadBuz is closed. What was written never appears on a lock screen. Your quiet hours count everywhere.', proof: [server('push', 'says that there is something new, and who only where that is wanted, but never what'), server('push', 'stays away in quiet hours, from muted conversations, and when it was read or taken back'), profile('notifies somebody who looks elsewhere, once, and stays silent about muted conversations'), { file: 'apps/web/test/alerts.test.ts', test: 'knows quiet hours, also past midnight' }] },
      { icon: MailOpen, title: 'Unread on every device', text: 'What you read on your phone counts as read on your computer.', proof: [talk('reading on one device counts on the other')] },
      { icon: BellOff, title: 'Quiet where you want it', text: 'Choose per channel: every message, only mentions, or nothing.', proof: [server('messages', 'keep each person’s star, mute and notification choice to themselves')] },
      { icon: Zap, title: 'Quick switcher', text: 'Press Ctrl K or ⌘ K and jump to a channel or person.', proof: [everyday('jumps to a channel or a person from the keyboard')] },
      { icon: UserRound, title: 'Who is here, who is typing', text: 'See who is around before you ask, with their status and local time.', proof: [profile('shows a status, a time zone and a picture to colleagues'), server('realtime', 'shows typing only to people looking at a room they may read'), server('realtime', 'follows the most active tab, and survives a page reload')] },
      { icon: AlarmClock, title: 'Send later, remind me', text: 'Write now and let it arrive tomorrow at nine. Or ask to be reminded of a message.', proof: [server('planning', 'go out once, as their author, whatever happens to the workers'), server('planning', 'remind the person who asked, and nobody who has left')] },
      { icon: Folder, title: 'Folders', text: 'Sort channels and conversations into folders of your own.', proof: [planning('folders, kept searches and drafts follow a person to another device')] },
      { icon: FileText, title: 'Shared notes', text: 'Write one page together. If two people change it at once, both changes are kept. If it is the same line, you choose.', proof: [content('two people write one note, and nothing gets lost'), server('content', 'refuse a change made on an old version, and keep what was before')] },
      { icon: CircleCheck, title: 'Tasks', text: 'Turn a message into a task with a person and a day. Yours gather in one list.', proof: [content('a message becomes a task that somebody finishes'), server('content', 'come from a message, and outlive it without its words')] },
      { icon: Images, title: 'Every picture in one place', text: 'Browse what was shared with you, by channel or all at once.', proof: [pictures('pictures arrive with their message, open in full and are found again')] },
      { icon: Type, title: 'Drafts that wait', text: 'An unfinished message is still there when you come back, also on your other devices.', proof: [planning('folders, kept searches and drafts follow a person to another device'), everyday('keeps an unfinished message in its own conversation')] },
    ],
  },
  {
    id: 'anywhere',
    title: 'Work from anywhere',
    items: [
      { icon: Laptop, title: 'Nothing to install', text: 'It opens in the browser on a computer, tablet or phone.', proof: [ui('shows one pane at a time on a phone')] },
      { icon: WifiOff, title: 'Made for bad connections', text: 'Write while you’re offline. The message is sent once, as soon as you’re back.', proof: [talk('two people talk, one loses the network, and nobody loses a message'), talk('a message whose confirmation got lost is not sent twice')] },
      { icon: Moon, title: 'Light, dark and compact', text: 'Choose a look, or let it follow your system.', proof: [ui('remembers the theme across a reload'), everyday('follows the look of the device, and packs messages closer when asked')] },
      { icon: Settings2, title: 'Works without a mouse', text: 'Write, format, send and move around from the keyboard.', proof: [ui('writes, formats and sends without a pointer'), ui('opens message actions from the keyboard and moves through them'), profile('every command for a message works without a pointer')] },
      { icon: Building2, title: 'Several workspaces', text: 'Move between teams without signing out.', proof: [{ file: 'tests/e2e/app/visitors.spec.ts', test: 'somebody with several workspaces chooses, and then returns to that one' }] },
    ],
  },
  {
    id: 'control',
    title: 'Stay in control',
    items: [
      { icon: UserPlus, title: 'Invitations for one person', text: 'Each link works once, for the address it was made for.', proof: [server('workspaces', 'lets exactly the invited person in, once')] },
      { icon: Building2, title: 'Guests from other companies', text: 'Invite a partner to the channels you choose. End one person’s access, or a whole company’s, with one click.', proof: [server('guests', 'know the chosen conversations and the people in them, and nothing else'), server('guests', 'lose everything the moment their company is disconnected, and the other company loses nothing')] },
      { icon: Zap, title: 'Connect your own programs', text: 'Let a program write to the channels you choose, or answer when somebody types its command. Small workflows welcome new people and make tasks.', proof: [server('apps', 'writes under its own name, once for each key, and only where it was let in'), server('apps', 'answers a command in the channel where it was asked'), server('apps', 'welcomes somebody who joins, once')] },
      { icon: Shield, title: 'Clear roles', text: 'Owners and admins look after people and settings.', proof: [server('workspaces', 'follows the permission table')] },
      { icon: KeyRound, title: 'Sign in with Google', text: 'No extra password to remember.', proof: [accounts('somebody new gets an account without a password')] },
      { icon: Users, title: 'Your devices at a glance', text: 'See where you are signed in and end any session.', proof: [accounts('people see where they are signed in, and end it from anywhere')] },
      { icon: Smartphone, title: 'Two-step sign-in', text: 'Protect your account with a code from an app on your phone.', proof: [data('asks for a code from the phone after the password, and lets a recovery code replace it once'), server('pilot', 'asks for a code after the password, once per code, and lets nobody in with the password alone')] },
      { icon: KeyRound, title: 'Your company’s own sign-in', text: 'Ask members to come in through a sign-in service of your company that speaks OpenID Connect. Who leaves there gets in here no longer.', proof: [server('access', 'closes the workspace until somebody came through it, and only for that session'), server('access', 'refuses a wrong signature, audience, issuer or nonce, an old answer and a used one')] },
      { icon: Download, title: 'Take your data with you', text: 'Download the conversations you can read, with their pictures, whenever you like. Or delete the whole workspace.', proof: [data('shows what is used, hands the data over, and closes the workspace for everybody'), server('pilot', 'hands over what this person can read, and nothing else'), server('pilot', 'closes a workspace at once, forgets it after a week, and leaves the others alone')] },
      { icon: Hash, title: 'Bring your Slack channels', text: 'Look into a Slack export first, choose the public channels you want, and take the import back if you change your mind.', proof: [moving('an owner looks into a Slack export, brings one channel, and takes it back'), server('imports', 'arrive with their names, times and threads, once, and notify nobody')] },
      { icon: LogOut, title: 'Access ends at once', text: 'Remove somebody and their open windows lose the conversation.', proof: [server('workspaces', 'cuts a removed member off at once, from every address they knew'), talk('a removed member and a stranger get nothing')] },
    ],
  },
];

/** Work that is planned and not finished. Shown as such, without a date. */
export const NEXT = [
  { title: 'Reviews with real clients', demo: true },
  { title: 'A page for each client in your colours: next steps, documents, pictures and questions in one place' },
  { title: 'Phone apps from the app stores' },
] as const;

/** What a team can rely on when its work is confidential. The same rule: no statement without its test. */
export const PRIVACY: readonly Feature[] = [
  { icon: Hash, title: 'Private channels stay invisible', text: 'Colleagues outside a private channel see neither its name nor a single message. That includes the owner of the workspace.', proof: [server('messages', 'shows public channels to the team and private ones only to the people in them'), server('messages', 'refuses a public name twice, but never reveals that a private channel has it')] },
  { icon: Shield, title: 'Every request is checked twice', text: 'The server decides who may read a channel. The database checks again before it hands out a single row.', proof: [server('migrations', 'protects every tenant table with row security'), server('workspaces', 'never lets one see, name or change anything of the other')] },
  { icon: LogOut, title: 'Leaving means leaving', text: 'Suspend or remove somebody and their access ends in every open window, without waiting for a new page.', proof: [talk('a suspended member is locked out at once, and back in without reloading'), server('realtime', 'stop at the moment someone is taken out of a room or the workspace')] },
  { icon: KeyRound, title: 'No trackers on this website', text: 'No marketing cookies, no ad pixels, and nothing loaded from other companies.', proof: [{ file: 'tests/e2e/marketing/counting.spec.ts', test: 'off, which is the default, means no request, no channel and no trace' }] },
];
