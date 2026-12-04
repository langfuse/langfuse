import { PATCH_LIMITS } from "./limits";

type Scope = Readonly<Record<string, number | null>>;
type Expr = (scope: Scope) => number | null;

const token = /\s+|(?:\d+(?:\.\d*)?|\.\d+)|[A-Za-z_][A-Za-z0-9_]*|[()+*/,.-]/gy;

const precedence = new Map([
  ["+", 1],
  ["-", 1],
  ["*", 2],
  ["/", 2],
]);

const functions = new Set(["abs", "min", "max", "round"]);

/** Compile a formula. Names resolve to inlet values; there is no eval. */
export function compileFormula(expression: string): {
  evaluate: Expr;
  names: string[];
} {
  if (expression.length > PATCH_LIMITS.maxFormulaLength) {
    throw new Error("Formula is too long");
  }
  const tokens: string[] = [];
  const scanner = new RegExp(token);
  while (scanner.lastIndex < expression.length) {
    const match = scanner.exec(expression);
    if (!match) throw new Error("Invalid formula");
    if (match[0].trim()) tokens.push(match[0]);
    if (tokens.length > 128) throw new Error("Formula is too long");
  }
  if (tokens.length === 0) throw new Error("Formula is empty");

  let position = 0;
  const names = new Set<string>();

  const parse = (minimum: number, depth: number): Expr => {
    if (depth > 32) throw new Error("Formula is nested too deeply");
    const next = tokens[position++];
    let left: Expr;
    if (next === "(") {
      left = parse(0, depth + 1);
      if (tokens[position++] !== ")")
        throw new Error("Missing closing parenthesis");
    } else if (next === "-" || next === "+") {
      const child = parse(3, depth + 1);
      left = (scope) => {
        const value = child(scope);
        if (value === null) return null;
        return next === "-" ? -value : value;
      };
    } else if (next && /^[.\d]/.test(next)) {
      const value = Number(next);
      if (!Number.isFinite(value)) throw new Error("Invalid number");
      left = () => value;
    } else if (next && functions.has(next) && tokens[position] === "(") {
      position++;
      const args: Expr[] = [parse(0, depth + 1)];
      while (tokens[position] === ",") {
        position++;
        args.push(parse(0, depth + 1));
      }
      if (tokens[position++] !== ")")
        throw new Error("Missing closing parenthesis");
      const fn = next;
      left = (scope) => {
        const values = args.map((arg) => arg(scope));
        if (values.some((value) => value === null)) return null;
        const nums = values as number[];
        if (fn === "abs") return nums.length === 1 ? Math.abs(nums[0]) : null;
        if (fn === "round")
          return nums.length === 1 ? Math.round(nums[0]) : null;
        if (fn === "min") return nums.length >= 1 ? Math.min(...nums) : null;
        if (fn === "max") return nums.length >= 1 ? Math.max(...nums) : null;
        return null;
      };
    } else if (next && /^[A-Za-z_]/.test(next)) {
      names.add(next);
      left = (scope) => {
        if (!(next in scope)) throw new Error(`Unknown name: ${next}`);
        return scope[next] ?? null;
      };
    } else throw new Error("Expected a number or name");

    while (position < tokens.length) {
      const op = tokens[position];
      const priority = precedence.get(op ?? "") ?? -1;
      if (priority < minimum) break;
      position++;
      const first = left;
      const second = parse(priority + 1, depth + 1);
      left = (scope) => {
        const a = first(scope);
        const b = second(scope);
        if (a === null || b === null) return null;
        if (op === "+") return a + b;
        if (op === "-") return a - b;
        if (op === "*") return a * b;
        if (op === "/" && b === 0) return null;
        if (op === "/") return a / b;
        return null;
      };
    }
    return left;
  };

  const evaluate = parse(0, 0);
  if (position !== tokens.length) throw new Error("Unexpected formula token");
  return { evaluate, names: [...names] };
}

export function evaluateFormula(
  expression: string,
  scope: Scope,
): number | null {
  return compileFormula(expression).evaluate(scope);
}
