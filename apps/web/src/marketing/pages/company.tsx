import type { ReactNode } from 'react';
import { StatusCheck } from '../components/StatusCheck.tsx';
import { Island } from '../island.tsx';
import { Onward, PageHead, type Ctx } from '../page.tsx';

export function Contact({ ctx }: { ctx: Ctx }) {
  const { support } = ctx.settings;
  const mail = support && !support.startsWith('https:');
  return (
    <div className="wrap page">
      <PageHead ctx={ctx} title="Talk to the team." lead="For help with a project, describe the step that stopped working. Leave out client files and private messages." />
      {support ? <p><a className="btn primary" href={mail ? `mailto:${support}` : support}>{mail ? `Write to ${support}` : 'Open the support page'}</a></p> : <p className="notice">Support contact is not connected in this preview.</p>}
      <Onward to="resources" placement="feature">See the guides</Onward>
    </div>
  );
}

export const Status = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page">
    <PageHead ctx={ctx} title="Service status" lead="Whether ThreadBuz answers right now." />
    <Island name="StatusCheck" of={StatusCheck} props={{}} />
    <noscript><p>Live status is unavailable.</p></noscript>
    <h2 className="top-gap">Incidents</h2>
    <p className="quiet">No incident record is connected to this page yet, so it can’t tell you about past problems.</p>
  </div>
);

const Sections = ({ of }: { of: readonly (readonly [string, ReactNode])[] }) => <div className="prose">{of.map(([title, body]) => <section key={title}><h2>{title}</h2>{body}</section>)}</div>;

/** A template for review. The facts about data come from the code and its migrations. The rest is marked as missing. */
export const Privacy = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page">
    <PageHead ctx={ctx} title="Privacy notice" />
    <Sections
      of={[
        ['Who is responsible', <p key="p">[Legal name, address and contact of the operator. Data protection contact, if one is required.]</p>],
        ['What ThreadBuz stores', (
          <ul key="p">
            <li><b>Account:</b> name, email address, whether the address is confirmed, and a one-way hash of the password if there is one.</li>
            <li><b>Sign-in with Google:</b> the Google account number. No Google password, access token or picture is kept.</li>
            <li><b>Sessions:</b> IP address, browser description, and when a session was created and last used. A session ends after 30 days.</li>
            <li><b>Workspace:</b> its name, members and roles, invitations with the invited email address, channels, messages with their earlier versions, reactions, saved and pinned messages, and reading positions.</li>
            <li><b>Security record:</b> who changed members, roles, invitations and settings, and when.</li>
            <li><b>In the browser:</b> drafts, unsent messages, appearance choices and the last conversation. They are removed on signing out.</li>
          </ul>
        )],
        ['Why', <p key="p">To provide the workspace, to protect accounts and to answer support requests. [Legal basis for each purpose, where the law asks for one.]</p>],
        ['Who else is involved', <p key="p">[Hosting provider, database provider, file storage, email delivery and Google for sign-in, each with its location and agreement.] The website uses no advertising, no third-party scripts and no tracking cookies.</p>],
        ['How long', <p key="p">Deleting a message removes its text and earlier versions. Finished background jobs are kept for 7 days and failed ones for 30. [How long closed accounts, workspaces, security records and backups are kept.]</p>],
        ['Deletion and copies', <p key="p">[How to export, correct and delete data, and how quickly. These functions are built in M5.]</p>],
        ['Contact', <p key="p">[A verified address for privacy requests, and the supervisory authority where one applies.]</p>],
      ]}
    />
  </div>
);

export const Terms = ({ ctx }: { ctx: Ctx }) => (
  <div className="wrap page">
    <PageHead ctx={ctx} title="Terms of service" />
    <Sections
      of={([
        ['Operator', '[Legal name and address of the company or person providing ThreadBuz.]'],
        ['Service', 'Team chat with channels, direct messages and threads, and reviews that ask a client to decide on one version. [Availability, changes to the service and what is still being tested.]'],
        ['Access', '[Who may use ThreadBuz, how workspaces are opened and when access can be limited.]'],
        ['Accounts', '[Keeping sign-in details safe, one person per account, and the owner’s responsibility for members and reviewers.]'],
        ['Content', '[Who owns messages and files, what permission the operator needs to store and show them, and what must not be uploaded.]'],
        ['Billing', '[Plans, prices, taxes and invoices. Only after the plans are approved and billing works.]'],
        ['Cancellation', '[How to cancel, what happens to the data, and how long an export stays possible.]'],
        ['Support', '[How to reach support and what to expect.]'],
        ['Applicable terms', '[Governing law, disputes, liability and how changes are announced. To be written with legal advice.]'],
      ] as const).map(([title, text]) => [title, <p key="p">{text}</p>] as const)}
    />
  </div>
);

export const NotFound = () => (
  <div className="wrap page missing">
    <h1>We couldn’t find that page.</h1>
    <p className="lead">The link may have changed.</p>
    <div className="actions">
      <a className="btn primary" href="/">Go home</a>
      <a className="btn" href="/demo" data-cta="feature:demo">Try the demo</a>
    </div>
  </div>
);
