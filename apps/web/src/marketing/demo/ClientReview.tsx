import type { ReactNode } from 'react';
import { CircleCheck } from 'lucide-react';
import { Icon } from '../../ui/Icon.tsx';
import { DECIDED_AT, REVIEWER, type ReviewItem } from './sample.ts';

/**
 * What a reviewer sees. Its only input is the selected title, artwork, caption and version, so a message written for the
 * team has no way into it. In the product the server draws the same line again.
 */
export function ClientReview({ item, state = 'Ready for review', children }: { item: ReviewItem; state?: string; children?: ReactNode }) {
  return (
    <div className="review">
      <div className="review-head">
        <p className="review-title">{item.title}</p>
        <p className="review-state">Version {item.version} · {state}</p>
      </div>
      <img className="art" src={item.art.src} width={item.art.width} height={item.art.height} alt={item.art.alt} loading="lazy" decoding="async" />
      <p className="caption">{item.caption}</p>
      {children}
    </div>
  );
}

/** An approved version. It can only show what was passed in, which is the copy made at the moment of approval. */
export function DecisionCard({ item, children }: { item: ReviewItem; children?: ReactNode }) {
  return (
    <div className="review decided">
      <p className="approved"><Icon as={CircleCheck} size={20} />Version {item.version} approved</p>
      <img className="art" src={item.art.src} width={item.art.width} height={item.art.height} alt={item.art.alt} loading="lazy" decoding="async" />
      <p className="caption">{item.caption}</p>
      <p className="signed">{REVIEWER}<br />{DECIDED_AT}</p>
      {children}
    </div>
  );
}
