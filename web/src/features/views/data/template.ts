export type PageParams = Readonly<Record<string, string>>;

const placeholder = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/**
 * Substitutes `{{name}}` with a page parameter. The result is only ever used as
 * a filter value, a trace id, or text, so no value can change what is queried.
 */
export function resolveTemplate(value: string, params: PageParams): string {
  return value.replace(placeholder, (_, name: string) => params[name] ?? "");
}

function templateNames(value: string): string[] {
  return [...value.matchAll(placeholder)].map((match) => match[1]!);
}

/** True when every placeholder in the value has a non-empty parameter. */
export function templateReady(value: string, params: PageParams): boolean {
  return templateNames(value).every((name) => Boolean(params[name]));
}
