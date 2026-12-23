import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { ApiError, messageOf } from '../data/api.ts';

interface Schema<T> {
  safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } };
}

/** Takes people to the first field that needs another look, in the order in which they read. */
function goTo(fields: Record<string, string>, form: HTMLFormElement | undefined): void {
  const first = [...(form?.elements ?? [])].find((element) => (element.getAttribute('name') ?? '') in fields);
  if (first instanceof HTMLElement) first.focus();
}

/**
 * One form: checks what was typed against the same rules as the server, sends it once, and puts messages
 * next to the fields they belong to.
 */
export function useForm<T>(schema: Schema<T>, submit: (value: T) => Promise<unknown>) {
  const [local, setLocal] = useState<Record<string, string>>({});
  /** Changed since the last attempt. What was said about them is no longer true. */
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const mutation = useMutation({ mutationFn: submit });
  const failure = mutation.error;
  const found: Record<string, string> = Object.keys(local).length ? local : failure instanceof ApiError ? failure.fields : {};
  const fields = Object.fromEntries(Object.entries(found).filter(([name]) => !changed.has(name)));

  const run = (value: unknown, form?: HTMLFormElement) => {
    if (mutation.isPending) return;
    const result = schema.safeParse(value);
    setChanged(new Set());
    if (!result.success) {
      const wrong: Record<string, string> = {};
      // A field of a group is `group.field`. An entry of a list belongs to the list.
      for (const { path, message } of result.error.issues) wrong[path.filter((part) => typeof part === 'string').join('.') || 'form'] ??= message;
      mutation.reset();
      setLocal(wrong);
      goTo(wrong, form);
      return;
    }
    setLocal({});
    mutation.mutate(result.data, {
      onError: (error) => error instanceof ApiError && goTo(error.fields, form),
    });
  };
  return {
    fields,
    busy: mutation.isPending,
    done: mutation.isSuccess,
    failure,
    /** What went wrong with the form as a whole. Field messages are shown by their fields. */
    error: failure && !Object.keys(found).length ? messageOf(failure) : local.form,
    run,
    /** Takes back what was said about one field, because it is different now. */
    change: (name: string) => found[name] && !changed.has(name) && setChanged(new Set([...changed, name])),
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
