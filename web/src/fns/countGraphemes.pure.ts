import { splitGraphemes } from "./splitGraphemes.pure";

export function countGraphemes(str: string): number {
  return splitGraphemes(str).length;
}
