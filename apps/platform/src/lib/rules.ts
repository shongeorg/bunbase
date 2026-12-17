/**
 * BunBase Security Rules Engine.
 *
 * A small, self-contained expression grammar with its own lexer, recursive-descent
 * parser and safe AST evaluator. Rules are data; `eval` / `new Function` are never used.
 *
 * Supported syntax:
 *   literals:            null, true, false, numbers, 'strings' / "strings", [a, b]
 *   context paths:       auth, auth.uid, auth.email, document, document.ownerId,
 *                        request.method, request.path, request.data, request.collection, ...
 *   operators:           ||  &&  !  ==  !=  ===  !==  <  <=  >  >=  in  unary -
 *   parentheses:         ( ... )
 *
 * Rules document shape:
 * {
 *   "collections": {
 *     "posts": { "read": "auth != null", "create": "...", "update": "...", "delete": "..." }
 *   },
 *   "realtime": {
 *     "/rooms/**": { "read": "auth != null", "write": "auth != null" } // glob: * (one segment) and ** (descendants)
 *   }
 * }
 * Missing rules deny by default.
 */

export type RuleAction = "read" | "create" | "update" | "delete";
export type RealtimeAction = "read" | "write";

export interface RuleAuthContext {
  uid: string;
  email?: string;
  token?: Record<string, unknown>;
}

export interface RuleRequestContext {
  method: string;
  path: string;
  data?: unknown;
  collection?: string;
  docId?: string;
}

export interface RuleContext {
  auth: RuleAuthContext | null;
  document: unknown;
  request: RuleRequestContext;
}

export interface RuleResult {
  allowed: boolean;
  reason: string;
}

export class RulesError extends Error {
  constructor(
    message: string,
    public readonly position?: number,
  ) {
    super(message);
    this.name = "RulesError";
  }
}

export class RuleEvalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuleEvalError";
  }
}

// ---------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------

type TokenType =
  | "number"
  | "string"
  | "identifier"
  | "keyword"
  | "operator"
  | "lparen"
  | "rparen"
  | "lbracket"
  | "rbracket"
  | "comma"
  | "dot"
  | "eof";

interface Token {
  type: TokenType;
  value: string;
  position: number;
}

const KEYWORDS = new Set(["true", "false", "null", "in"]);
const TWO_CHAR_OPS = new Set(["==", "!=", "<=", ">=", "&&", "||"]);
const THREE_CHAR_OPS = new Set(["===", "!=="]);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i]!;
    const start = i;

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Comments are convenient when writing multi-line rules.
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      let value = "";
      let closed = false;
      while (i < source.length) {
        const c = source[i]!;
        if (c === "\\") {
          const next = source[i + 1];
          if (next === undefined) throw new RulesError("Unterminated escape sequence", i);
          const escapes: Record<string, string> = {
            n: "\n",
            t: "\t",
            r: "\r",
            "\\": "\\",
            "'": "'",
            '"': '"',
          };
          value += escapes[next] ?? next;
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i++;
          break;
        }
        value += c;
        i++;
      }
      if (!closed) throw new RulesError("Unterminated string literal", start);
      tokens.push({ type: "string", value, position: start });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      while (i < source.length && /[0-9]/.test(source[i]!)) i++;
      if (source[i] === "." && /[0-9]/.test(source[i + 1] ?? "")) {
        i++;
        while (i < source.length && /[0-9]/.test(source[i]!)) i++;
      }
      tokens.push({ type: "number", value: source.slice(start, i), position: start });
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      while (i < source.length && /[A-Za-z0-9_$]/.test(source[i]!)) i++;
      const value = source.slice(start, i);
      tokens.push({
        type: KEYWORDS.has(value) ? "keyword" : "identifier",
        value,
        position: start,
      });
      continue;
    }

    const three = source.slice(i, i + 3);
    if (THREE_CHAR_OPS.has(three)) {
      tokens.push({ type: "operator", value: three, position: start });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: "operator", value: two, position: start });
      i += 2;
      continue;
    }
    if (ch === "<" || ch === ">" || ch === "!" || ch === "-") {
      tokens.push({ type: "operator", value: ch, position: start });
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", value: ch, position: start });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", value: ch, position: start });
      i++;
      continue;
    }
    if (ch === "[") {
      tokens.push({ type: "lbracket", value: ch, position: start });
      i++;
      continue;
    }
    if (ch === "]") {
      tokens.push({ type: "rbracket", value: ch, position: start });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma", value: ch, position: start });
      i++;
      continue;
    }
    if (ch === ".") {
      tokens.push({ type: "dot", value: ch, position: start });
      i++;
      continue;
    }

    throw new RulesError(`Unexpected character '${ch}'`, start);
  }

  tokens.push({ type: "eof", value: "", position: source.length });
  return tokens;
}

// ---------------------------------------------------------------------------
// Parser (AST)
// ---------------------------------------------------------------------------

type Ast =
  | { type: "literal"; value: unknown }
  | { type: "array"; items: Ast[] }
  | { type: "path"; parts: string[] }
  | { type: "unary"; op: "!" | "-"; argument: Ast }
  | { type: "binary"; op: string; left: Ast; right: Ast };

class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.index]!;
  }

  private next(): Token {
    return this.tokens[this.index++]!;
  }

  private match(type: TokenType, value?: string): Token | null {
    const token = this.peek();
    if (token.type !== type || (value !== undefined && token.value !== value)) return null;
    this.index++;
    return token;
  }

  private expect(type: TokenType, value?: string): Token {
    const token = this.match(type, value);
    if (!token) {
      const found = this.peek();
      const expected = value ?? type;
      throw new RulesError(
        `Expected '${expected}' but found '${found.value || found.type}'`,
        found.position,
      );
    }
    return token;
  }

  parse(): Ast {
    const ast = this.parseOr();
    const rest = this.peek();
    if (rest.type !== "eof") {
      throw new RulesError(`Unexpected token '${rest.value}'`, rest.position);
    }
    return ast;
  }

  private parseOr(): Ast {
    let left = this.parseAnd();
    while (this.match("operator", "||")) {
      left = { type: "binary", op: "||", left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): Ast {
    let left = this.parseEquality();
    while (this.match("operator", "&&")) {
      left = { type: "binary", op: "&&", left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): Ast {
    let left = this.parseComparison();
    while (true) {
      const token = this.peek();
      if (
        token.type === "operator" &&
        ["==", "!=", "===", "!=="].includes(token.value)
      ) {
        this.next();
        left = { type: "binary", op: token.value, left, right: this.parseComparison() };
        continue;
      }
      return left;
    }
  }

  private parseComparison(): Ast {
    let left = this.parseUnary();
    while (true) {
      const token = this.peek();
      if (
        (token.type === "operator" && ["<", "<=", ">", ">="].includes(token.value)) ||
        (token.type === "keyword" && token.value === "in")
      ) {
        this.next();
        left = { type: "binary", op: token.value, left, right: this.parseUnary() };
        continue;
      }
      return left;
    }
  }

  private parseUnary(): Ast {
    if (this.match("operator", "!")) {
      return { type: "unary", op: "!", argument: this.parseUnary() };
    }
    if (this.match("operator", "-")) {
      return { type: "unary", op: "-", argument: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Ast {
    const token = this.peek();

    if (token.type === "number") {
      this.next();
      return { type: "literal", value: Number(token.value) };
    }

    if (token.type === "string") {
      this.next();
      return { type: "literal", value: token.value };
    }

    if (token.type === "keyword") {
      if (token.value === "true") {
        this.next();
        return { type: "literal", value: true };
      }
      if (token.value === "false") {
        this.next();
        return { type: "literal", value: false };
      }
      if (token.value === "null") {
        this.next();
        return { type: "literal", value: null };
      }
      throw new RulesError(`Unexpected keyword '${token.value}'`, token.position);
    }

    if (token.type === "identifier") {
      this.next();
      const parts = [token.value];
      while (this.match("dot")) {
        const property = this.expect("identifier");
        parts.push(property.value);
      }
      return { type: "path", parts };
    }

    if (this.match("lparen")) {
      const expression = this.parseOr();
      this.expect("rparen");
      return expression;
    }

    if (this.match("lbracket")) {
      const items: Ast[] = [];
      if (!this.match("rbracket")) {
        while (true) {
          items.push(this.parseOr());
          if (this.match("comma")) {
            if (this.match("rbracket")) break;
            continue;
          }
          this.expect("rbracket");
          break;
        }
      }
      return { type: "array", items };
    }

    throw new RulesError(
      `Unexpected token '${token.value || token.type}'`,
      token.position,
    );
  }
}

export function parseRuleExpression(source: string): Ast {
  if (typeof source !== "string") throw new RulesError("Rule expression must be a string");
  return new Parser(tokenize(source)).parse();
}

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

function resolvePath(context: RuleContext, parts: string[]): unknown {
  let current: unknown = {
    auth: context.auth,
    document: context.document ?? null,
    request: context.request,
  };
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function isNullish(value: unknown): boolean {
  return value === null || value === undefined;
}

function looseEquals(left: unknown, right: unknown): boolean {
  if (isNullish(left) && isNullish(right)) return true;
  if (isNullish(left) || isNullish(right)) return false;
  return left === right;
}

function evaluateAst(node: Ast, context: RuleContext): unknown {
  switch (node.type) {
    case "literal":
      return node.value;
    case "array":
      return node.items.map((item) => evaluateAst(item, context));
    case "path":
      return resolvePath(context, node.parts);
    case "unary": {
      const value = evaluateAst(node.argument, context);
      if (node.op === "!") return !isTruthy(value);
      if (typeof value !== "number") {
        throw new RuleEvalError("Unary '-' expects a number");
      }
      return -value;
    }
    case "binary": {
      if (node.op === "&&") {
        return isTruthy(evaluateAst(node.left, context)) && isTruthy(evaluateAst(node.right, context));
      }
      if (node.op === "||") {
        return isTruthy(evaluateAst(node.left, context)) || isTruthy(evaluateAst(node.right, context));
      }

      const left = evaluateAst(node.left, context);
      const right = evaluateAst(node.right, context);

      switch (node.op) {
        case "==":
          return looseEquals(left, right);
        case "!=":
          return !looseEquals(left, right);
        case "===":
          return left === right;
        case "!==":
          return left !== right;
        case "<":
        case "<=":
        case ">":
        case ">=": {
          if (
            (typeof left !== "number" && typeof left !== "string") ||
            (typeof right !== "number" && typeof right !== "string") ||
            typeof left !== typeof right
          ) {
            return false;
          }
          if (node.op === "<") return left < right;
          if (node.op === "<=") return left <= right;
          if (node.op === ">") return left > right;
          return left >= right;
        }
        case "in": {
          if (!Array.isArray(right)) {
            throw new RuleEvalError("Right operand of 'in' must be an array");
          }
          return right.some((item) => looseEquals(left, item));
        }
        default:
          throw new RuleEvalError(`Unsupported operator '${node.op}'`);
      }
    }
  }
}

function isTruthy(value: unknown): boolean {
  if (isNullish(value) || value === false || value === 0 || value === "") return false;
  return true;
}

// ---------------------------------------------------------------------------
// Compiled rules
// ---------------------------------------------------------------------------

const COLLECTION_ACTIONS: readonly RuleAction[] = ["read", "create", "update", "delete"];
const REALTIME_ACTIONS: readonly RealtimeAction[] = ["read", "write"];

interface CompiledExpression {
  source: string;
  ast: Ast;
}

interface CompiledRealtimeRule {
  pattern: string;
  regex: RegExp;
  specificity: number;
  expressions: Partial<Record<RealtimeAction, CompiledExpression>>;
}

export interface CompiledRules {
  collections: Map<string, Partial<Record<RuleAction, CompiledExpression>>>;
  realtime: CompiledRealtimeRule[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compilePathPattern(pattern: string): { regex: RegExp; specificity: number } {
  if (typeof pattern !== "string" || pattern.length === 0 || !pattern.startsWith("/")) {
    throw new RulesError(`Realtime path pattern must start with '/' (got '${String(pattern)}')`);
  }

  let body = pattern;

  // "/rooms/**" matches "/rooms" and any descendant path.
  const descendantSuffix = body.endsWith("/**");
  if (descendantSuffix) body = body.slice(0, -3);

  let source = "^";
  let literalChars = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === "*") {
      if (body[i + 1] === "*") {
        source += ".*";
        i++;
      } else {
        source += "[^/]+";
      }
      continue;
    }
    if ("\\^$.|?+()[]{}".includes(ch)) source += `\\${ch}`;
    else source += ch;
    literalChars++;
  }

  source += descendantSuffix ? "(/.*)?$" : "$";
  const specificity = literalChars - (pattern.includes("*") ? 1 : 0);
  return { regex: new RegExp(source), specificity };
}

/**
 * Parses and validates a rules document. Throws RulesError on any structural or
 * syntax error, so saving invalid rules fails at write time rather than request time.
 */
export function compileRules(input: unknown): CompiledRules {
  if (input === null || input === undefined) input = {};
  if (!isPlainObject(input)) throw new RulesError("Rules must be a JSON object");

  const compiled: CompiledRules = { collections: new Map(), realtime: [] };

  for (const key of Object.keys(input)) {
    if (key !== "collections" && key !== "realtime") {
      throw new RulesError(`Unknown top-level rules key '${key}'`);
    }
  }

  if (input.collections !== undefined) {
    if (!isPlainObject(input.collections)) {
      throw new RulesError("'collections' must be an object");
    }
    for (const [collection, value] of Object.entries(input.collections)) {
      if (!collection) throw new RulesError("Collection name cannot be empty");
      if (!isPlainObject(value)) {
        throw new RulesError(`Rules for collection '${collection}' must be an object`);
      }
      const actions: Partial<Record<RuleAction, CompiledExpression>> = {};
      for (const actionKey of Object.keys(value)) {
        if (!(COLLECTION_ACTIONS as readonly string[]).includes(actionKey)) {
          throw new RulesError(
            `Unknown action '${actionKey}' for collection '${collection}' (allowed: read, create, update, delete)`,
          );
        }
        const source = value[actionKey];
        if (typeof source !== "string") {
          throw new RulesError(`Rule '${collection}.${actionKey}' must be a string expression`);
        }
        try {
          actions[actionKey as RuleAction] = { source, ast: parseRuleExpression(source) };
        } catch (error) {
          if (error instanceof RulesError) {
            throw new RulesError(
              `Invalid rule '${collection}.${actionKey}': ${error.message}`,
              error.position,
            );
          }
          throw error;
        }
      }
      compiled.collections.set(collection, actions);
    }
  }

  if (input.realtime !== undefined) {
    if (!isPlainObject(input.realtime)) {
      throw new RulesError("'realtime' must be an object");
    }
    for (const [pattern, value] of Object.entries(input.realtime)) {
      if (!isPlainObject(value)) {
        throw new RulesError(`Rules for realtime pattern '${pattern}' must be an object`);
      }
      const expressions: Partial<Record<RealtimeAction, CompiledExpression>> = {};
      for (const actionKey of Object.keys(value)) {
        if (!(REALTIME_ACTIONS as readonly string[]).includes(actionKey)) {
          throw new RulesError(
            `Unknown action '${actionKey}' for realtime pattern '${pattern}' (allowed: read, write)`,
          );
        }
        const source = value[actionKey];
        if (typeof source !== "string") {
          throw new RulesError(`Rule '${pattern}.${actionKey}' must be a string expression`);
        }
        try {
          expressions[actionKey as RealtimeAction] = {
            source,
            ast: parseRuleExpression(source),
          };
        } catch (error) {
          if (error instanceof RulesError) {
            throw new RulesError(
              `Invalid rule '${pattern}.${actionKey}': ${error.message}`,
              error.position,
            );
          }
          throw error;
        }
      }
      const { regex, specificity } = compilePathPattern(pattern);
      compiled.realtime.push({ pattern, regex, specificity, expressions });
    }
  }

  return compiled;
}

function runExpression(expression: CompiledExpression, context: RuleContext): RuleResult {
  try {
    const value = evaluateAst(expression.ast, context);
    if (typeof value !== "boolean") {
      return {
        allowed: false,
        reason: `Rule did not evaluate to a boolean (got ${value === null ? "null" : typeof value})`,
      };
    }
    return {
      allowed: value,
      reason: value ? "Allowed by rule" : "Denied by rule",
    };
  } catch (error) {
    return {
      allowed: false,
      reason: error instanceof Error ? error.message : "Rule evaluation failed",
    };
  }
}

export function evaluateCollectionRule(
  rules: CompiledRules,
  collection: string,
  action: RuleAction,
  context: RuleContext,
): RuleResult {
  const entry = rules.collections.get(collection) ?? rules.collections.get("*");
  if (!entry) {
    return { allowed: false, reason: `No rules defined for collection '${collection}'` };
  }
  if (action !== "read" && action !== "create" && action !== "update" && action !== "delete") {
    return { allowed: false, reason: `Unsupported action '${String(action)}'` };
  }
  const expression = entry[action];
  if (!expression) {
    return {
      allowed: false,
      reason: `No '${action}' rule for collection '${collection}'`,
    };
  }
  return runExpression(expression, context);
}

export function evaluateRealtimeRule(
  rules: CompiledRules,
  path: string,
  action: RealtimeAction,
  context: RuleContext,
): RuleResult {
  const matching = rules.realtime
    .filter((rule) => rule.regex.test(path))
    .sort((a, b) => b.specificity - a.specificity);

  if (matching.length === 0) {
    return { allowed: false, reason: `No rules defined for realtime path '${path}'` };
  }

  const best = matching[0]!;
  const expression = best.expressions[action];
  if (!expression) {
    return {
      allowed: false,
      reason: `No '${action}' rule for realtime path '${path}'`,
    };
  }
  return runExpression(expression, context);
}

/** Validates rules and returns whether they compile cleanly. Used by the rules service. */
export function validateRules(input: unknown): void {
  compileRules(input);
}
