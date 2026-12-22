import type { ComponentPropsWithRef, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Icon } from './Icon.tsx';

interface IconButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'children'> {
  icon: LucideIcon;
  /** Accessible name and tooltip. */
  label: string;
  size?: number;
  active?: boolean;
}

export function IconButton({ icon, label, size = 18, active, className = '', ...rest }: IconButtonProps) {
  return (
    <button type="button" title={label} aria-label={label} className={`icon-btn ${active ? 'active' : ''} ${className}`} {...rest}>
      <Icon as={icon} size={size} />
    </button>
  );
}

interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: 'default' | 'primary' | 'danger' | 'quiet';
  busy?: boolean;
  wide?: boolean;
  children: ReactNode;
}

export function Button({ variant = 'default', busy, wide, className = '', children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={`btn ${variant === 'default' ? '' : variant} ${wide ? 'wide' : ''} ${className}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
