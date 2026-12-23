import type { Receipt, ReviewVersion } from '@threadbuz/contracts';
import { useQuery } from '@tanstack/react-query';
import { messageOf } from '../../../data/api.ts';
import { receiptQuery, versionPicture } from '../../../data/reviews.ts';
import { Sheet } from '../../../review/Sheet.tsx';
import { stamp } from '../../../review/words.ts';
import { Button } from '../../../ui/Button.tsx';
import { Dialog } from '../../../ui/Dialog.tsx';
import { FormError } from '../../../ui/Field.tsx';
import { Download, Icon, Printer } from '../../../ui/Icon.tsx';
import { useShell } from '../context.ts';

/** The record of one decision, to keep outside of ThreadBuz as well. It holds nothing the client doesn’t know. */
export function ReceiptDialog({ version, onClose }: { version: ReviewVersion; onClose: () => void }) {
  const { store } = useShell();
  const query = useQuery(receiptQuery(store, version.id));
  const receipt = query.data;
  return (
    <Dialog title="Receipt" onClose={onClose} wide>
      {receipt ? (
        <>
          <article className="receipt">
            <header><p>{receipt.workspace}</p><h3 dir="auto">{receipt.title}</h3><p>Version {receipt.ordinal} · {receipt.outcome === 'approved' ? 'Approved' : 'Changes requested'}</p></header>
            <Sheet picture={receipt.image && { src: versionPicture(store, version), width: receipt.image.width, height: receipt.image.height, alt: `The picture of “${receipt.title}”` }} caption={receipt.caption} />
            <dl className="facts-list">
              {receipt.feedback ? <div className="whole"><dt>What the client wrote</dt><dd dir="auto" className="words">{receipt.feedback}</dd></div> : null}
              <div><dt>Decided by</dt><dd>{receipt.reviewer}</dd></div>
              <div><dt>Decided on</dt><dd>{stamp(receipt.decidedAt)}</dd></div>
              <div><dt>Sent on</dt><dd>{stamp(receipt.sentAt)}</dd></div>
              <div className="whole"><dt>Fingerprint of title, caption and picture (SHA-256)</dt><dd><code>{receipt.sha256}</code></dd></div>
            </dl>
            <p className="sub">Whoever decided had proved with a code that they can read this mailbox. This is a record, not an electronic signature.</p>
          </article>
          <div className="modal-actions stay">
            <Button onClick={() => save(receipt)}><Icon as={Download} size={16} />Save as a file</Button>
            <Button variant="primary" onClick={() => print()}><Icon as={Printer} size={16} />Print</Button>
          </div>
        </>
      ) : query.isError ? (
        <FormError>{messageOf(query.error)}</FormError>
      ) : (
        <div className="empty"><span className="spinner" role="status" aria-label="Loading the receipt" /></div>
      )}
    </Dialog>
  );
}

function save(receipt: Receipt): void {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(receipt, null, 2)}\n`], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `${receipt.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'review'}-v${receipt.ordinal}-receipt.json` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
