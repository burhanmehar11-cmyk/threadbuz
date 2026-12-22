import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { ApiError, messageOf } from '../data/api.ts';

interface Schema<T> {
  safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } };
}

/**
 * One form: checks what was typed against the same rules as the server, sends it once, and puts messages
 * next to the fields they belong to.
 */
export function useForm<T>(schema: Schema<T>, submit: (value: T) => Promise<unknown>) {
  const [local, setLocal] = useState<Record<string, string>>({});
  const mutation = useMutation({ mutationFn: submit });
  const failure = mutation.error;
  const fields = Object.keys(local).length ? local : failure instanceof ApiError ? failure.fields : {};

  const run = (value: unknown, form?: HTMLFormElement) => {
    if (mutation.isPending) return;
    const result = schema.safeParse(value);
    if (!result.success) {
      const found: Record<string, string> = {};
      for (const issue of result.error.issues) found[String(issue.path[0] ?? 'form')] ??= issue.message;
      mutation.reset();
      setLocal(found);
      form?.querySelector<HTMLElement>(`[name="${Object.keys(found)[0]}"]`)?.focus();
      return;
    }
    setLocal({});
    mutation.mutate(result.data, {
      onError: (error) => {
        const first = error instanceof ApiError ? Object.keys(error.fields)[0] : undefined;
        if (first) form?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      },
    });
  };
  return {
    fields,
    busy: mutation.isPending,
    done: mutation.isSuccess,
    failure,
    /** What went wrong with the form as a whole. Field messages are shown by their fields. */
    error: failure && !Object.keys(fields).length ? messageOf(failure) : local.form,
    run,
    reset: () => {
      setLocal({});
      mutation.reset();
    },
    onSubmit: (extra: Record<string, unknown> = {}) => (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      run({ ...Object.fromEntries(new FormData(form)), ...extra }, form);
    },
  };
}
