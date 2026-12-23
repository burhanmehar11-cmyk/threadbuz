import { useState, type DragEvent, type ReactNode } from 'react';
import { FileImage, Icon } from '../ui/Icon.tsx';

const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/** Lets pictures be dropped anywhere on a conversation, not only on the box to write in. */
export function DropArea({ label, disabled, onFiles, children }: { label: string; disabled: boolean; onFiles: (files: File[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const end = () => setOver(false);
  return (
    <div
      className="drop-area"
      onDragOver={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
        if (!disabled) setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) end();
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        end();
        if (!disabled) onFiles([...event.dataTransfer.files]);
      }}
    >
      {children}
      {over && !disabled ? (
        <div className="drop-hint" aria-hidden="true">
          <Icon as={FileImage} size={30} />
          Drop pictures to add them to {label}
        </div>
      ) : null}
    </div>
  );
}
