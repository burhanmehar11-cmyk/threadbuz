import { CircleCheck, MessageSquareText } from 'lucide-react';
import { useState } from 'react';
import { CAPTIONS, DECIDED_AT, FEEDBACK, REVIEWER } from '../demo/sample.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Artwork, Avatar } from './frame.tsx';
import { useTabs } from './useTabs.ts';

const STATES = { 1: 'Changes requested', 2: 'Approved' } as const;
type Key = '1' | '2';

/** Two versions of one draft. Choosing one shows its wording. What was decided about it is history and stays as it is. */
export function Versions({ layout }: { layout: 'rows' | 'columns' }) {
  const keys: Key[] = layout === 'rows' ? ['2', '1'] : ['1', '2'];
  const [shown, setShown] = useState<Key>('2');
  const { tab, panel } = useTabs('versions', keys, shown, setShown);
  return (
    <div className={`versions ${layout}`}>
      <div className="version-list" role="tablist" aria-label="Versions" aria-orientation={layout === 'rows' ? 'vertical' : 'horizontal'}>
        {keys.map((key) => (
          <button key={key} {...tab(key)} className={key === '2' ? 'version good' : 'version'}>
            <Icon as={key === '2' ? CircleCheck : MessageSquareText} size={20} />
            <b>Version {key}</b>
            <span>{STATES[key]}</span>
          </button>
        ))}
      </div>
      <div className="version-body">
        <Artwork />
        <div className="stack fade">
          {keys.map((key) => (
            <div key={key} {...panel(key)}>
              <p className="caption">{CAPTIONS[key]}</p>
              <div className="signed"><Avatar who="alex" />{key === '2' ? <p>{REVIEWER}<br />{DECIDED_AT}</p> : <p>Feedback from the client: “{FEEDBACK}”</p>}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
