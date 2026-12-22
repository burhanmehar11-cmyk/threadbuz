import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

interface ToastOptions {
  tone?: 'info' | 'error';
  action?: { label: string; run: () => void };
}
type Show = (message: string, options?: ToastOptions) => void;
const ToastContext = createContext<Show>(() => undefined);
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<({ id: number; message: string } & ToastOptions)[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((list) => list.filter((item) => item.id !== id)), []);
  const show = useCallback<Show>(
    (message, options = {}) => {
      const id = next.current++;
      setItems((list) => [...list.slice(-2), { id, message, ...options }]);
      window.setTimeout(() => dismiss(id), options.action || options.tone === 'error' ? 8000 : 3600);
    },
    [dismiss],
  );
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast ${item.tone === 'error' ? 'error' : ''}`}>
            <span>{item.message}</span>
            {item.action ? (
              <button
                type="button"
                onClick={() => {
                  dismiss(item.id);
                  item.action?.run();
                }}
              >
                {item.action.label}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
