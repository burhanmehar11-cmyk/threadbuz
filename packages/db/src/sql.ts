/**
 * Parameterised SQL. Values never become text: every interpolation is a bind parameter
 * unless it is itself a `sql` fragment, so untrusted input cannot change a statement.
 */
export class Sql {
  readonly strings: readonly string[];
  readonly values: readonly unknown[];

  constructor(strings: readonly string[], values: readonly unknown[]) {
    this.strings = strings;
    this.values = values;
  }

  toQuery(): { text: string; values: unknown[] } {
    let text = this.strings[0] ?? '';
    for (let i = 0; i < this.values.length; i++) text += `$${i + 1}${this.strings[i + 1] ?? ''}`;
    return { text, values: [...this.values] };
  }
}

export function sql(strings: TemplateStringsArray, ...values: unknown[]): Sql {
  const outStrings: string[] = [strings[0] ?? ''];
  const outValues: unknown[] = [];
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const tail = strings[i + 1] ?? '';
    if (value instanceof Sql) {
      outStrings[outStrings.length - 1] += value.strings[0] ?? '';
      for (let j = 0; j < value.values.length; j++) {
        outValues.push(value.values[j]);
        outStrings.push(value.strings[j + 1] ?? '');
      }
      outStrings[outStrings.length - 1] += tail;
    } else {
      outValues.push(value);
      outStrings.push(tail);
    }
  }
  return new Sql(outStrings, outValues);
}

/** An empty fragment, for optional clauses. */
export const none = new Sql([''], []);

export function join(parts: readonly Sql[], separator: ', ' | ' AND ' | ' OR ' | ' ' = ', '): Sql {
  const strings: string[] = [''];
  const values: unknown[] = [];
  parts.forEach((part, index) => {
    if (index > 0) strings[strings.length - 1] += separator;
    strings[strings.length - 1] += part.strings[0] ?? '';
    for (let j = 0; j < part.values.length; j++) {
      values.push(part.values[j]);
      strings.push(part.strings[j + 1] ?? '');
    }
  });
  return new Sql(strings, values);
}
