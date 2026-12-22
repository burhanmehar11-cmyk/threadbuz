import { useId, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { IconButton } from './Button.tsx';
import { Eye, EyeOff } from './Icon.tsx';

interface FieldProps extends ComponentPropsWithRef<'input'> {
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
  /** Sits next to the label, for example a link. */
  aside?: ReactNode;
  after?: ReactNode;
}

export function Field({ label, error, hint, aside, after, id, className = '', ...rest }: FieldProps) {
  const own = useId();
  const inputId = id ?? own;
  const note = `${inputId}-note`;
  return (
    <div className="field">
      <div className="field-top">
        <label htmlFor={inputId}>{label}</label>
        {aside}
      </div>
      <div className="field-box">
        <input id={inputId} className={`input ${className}`} aria-invalid={error ? true : undefined} aria-describedby={error || hint ? note : undefined} {...rest} />
        {after}
      </div>
      {error ? <p id={note} className="error">{error}</p> : hint ? <p id={note} className="hint">{hint}</p> : null}
    </div>
  );
}

export function PasswordField(props: Omit<FieldProps, 'type' | 'after'>) {
  const [shown, setShown] = useState(false);
  return (
    <Field
      {...props}
      type={shown ? 'text' : 'password'}
      className="with-button"
      autoCapitalize="none"
      spellCheck={false}
      after={<IconButton icon={shown ? EyeOff : Eye} label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={() => setShown(!shown)} />}
    />
  );
}

/** One message for the whole form. Announced when it appears. */
export const FormError = ({ children }: { children: ReactNode }) => (children ? <div className="notice error" role="alert">{children}</div> : null);
