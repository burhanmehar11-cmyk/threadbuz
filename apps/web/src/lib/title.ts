import { useEffect } from 'react';

export function useTitle(title: string | null): void {
  useEffect(() => {
    document.title = title ? `${title} · ThreadBuz` : 'ThreadBuz';
  }, [title]);
}
