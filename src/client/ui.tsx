import { BookOpen, CircleAlert, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { useState } from 'react';

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><BookOpen size={26}/><strong>{title}</strong>{children && <span>{children}</span>}</div>;
}
export function ErrorMessage({ error }: { error: unknown }) {
  return error ? <p className="error" role="alert"><CircleAlert size={16}/>{error instanceof Error ? error.message : String(error)}</p> : null;
}
export function Loading() { return <div className="empty" role="status"><LoaderCircle className="spin" size={22}/>Loading</div>; }
export function PageTitle({ tag, title, description }: { tag?: string; title: string; description?: string }) {
  return <header className="page-title">{tag && <span className="eyebrow">{tag}</span>}<h1>{title}</h1>{description && <p>{description}</p>}</header>;
}
export function Action({ children, run, className = 'primary' }: { children: ReactNode; run: () => Promise<unknown>; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  return <div className="action"><button className={className} disabled={busy} onClick={async () => {
    setBusy(true); setError(undefined);
    try { await run(); } catch (failure) { setError(failure); } finally { setBusy(false); }
  }}>{busy ? 'Working…' : children}</button><ErrorMessage error={error}/></div>;
}
export function Form({ children, text, submit, reset = true }: { children: ReactNode; text: string; submit: (data: FormData) => Promise<unknown>; reset?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [done, setDone] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true); setError(undefined); setDone(false);
    try { await submit(new FormData(form)); if (reset) form.reset(); setDone(true); } catch (failure) { setError(failure); } finally { setBusy(false); }
  }
  return <form className="fields" onSubmit={onSubmit}>{children}<button className="primary" disabled={busy}>{busy ? 'Working…' : text}</button><ErrorMessage error={error}/>{done && <p className="success" role="status">Saved successfully.</p>}</form>;
}
export function Field({ name, title, type = 'text', defaultValue, min, required = true, placeholder }: { name: string; title: string; type?: string; defaultValue?: string | number; min?: number; required?: boolean; placeholder?: string }) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === 'password';
  return (
    <label>
      {title}
      {isPassword ? (
        <span className="password-field">
          <input
            required={required}
            name={name}
            type={showPassword ? 'text' : 'password'}
            defaultValue={defaultValue}
            min={min}
            placeholder={placeholder}
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={showPassword ? `Hide ${title}` : `Show ${title}`}
            title={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword(visible => !visible)}
          >
            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </span>
      ) : (
        <input required={required} name={name} type={type} defaultValue={defaultValue} min={min} placeholder={placeholder}/>
      )}
    </label>
  );
}
export function Area({ name, title, defaultValue }: { name: string; title: string; defaultValue?: string }) {
  return <label>{title}<textarea required name={name} defaultValue={defaultValue} rows={4}/></label>;
}
