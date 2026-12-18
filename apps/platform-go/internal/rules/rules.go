// Package rules implements the BunBase Security Rules Engine.
//
// A small, self-contained expression grammar with its own lexer, recursive-descent
// parser and safe AST evaluator. Rules are data; no eval/dynamic code execution.
// The grammar and semantics intentionally mirror apps/platform/src/lib/rules.ts.
package rules

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
)

type RuleAction string
type RealtimeAction string

const (
	ActionRead   RuleAction = "read"
	ActionCreate RuleAction = "create"
	ActionUpdate RuleAction = "update"
	ActionDelete RuleAction = "delete"

	RealtimeRead  RealtimeAction = "read"
	RealtimeWrite RealtimeAction = "write"
)

type RuleContext struct {
	Auth     any
	Document any
	Request  map[string]any
}

type RuleResult struct {
	Allowed bool   `json:"allowed"`
	Reason  string `json:"reason"`
}

// RulesError reports a structural or syntax error in a rules document.
type RulesError struct {
	Message  string
	Position *int
}

func (e *RulesError) Error() string { return e.Message }

func rulesErr(msg string, pos int) *RulesError {
	p := pos
	return &RulesError{Message: msg, Position: &p}
}

// ---------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------

type tokenType string

const (
	tokNumber     tokenType = "number"
	tokString     tokenType = "string"
	tokIdentifier tokenType = "identifier"
	tokKeyword    tokenType = "keyword"
	tokOperator   tokenType = "operator"
	tokLParen     tokenType = "lparen"
	tokRParen     tokenType = "rparen"
	tokLBracket   tokenType = "lbracket"
	tokRBracket   tokenType = "rbracket"
	tokComma      tokenType = "comma"
	tokDot        tokenType = "dot"
	tokEOF        tokenType = "eof"
)

type token struct {
	typ tokenType
	val string
	pos int
}

var keywords = map[string]bool{"true": true, "false": true, "null": true, "in": true}
var threeCharOps = map[string]bool{"===": true, "!==": true}
var twoCharOps = map[string]bool{"==": true, "!=": true, "<=": true, ">=": true, "&&": true, "||": true}

func isDigit(b byte) bool { return b >= '0' && b <= '9' }
func isIdentStart(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || b == '_' || b == '$'
}
func isIdentPart(b byte) bool { return isIdentStart(b) || isDigit(b) }

func tokenize(src string) ([]token, error) {
	tokens := make([]token, 0, 16)
	i := 0
	for i < len(src) {
		ch := src[i]
		start := i
		if ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || unicode.IsSpace(rune(ch)) {
			i++
			continue
		}
		if ch == '/' && i+1 < len(src) && src[i+1] == '/' {
			for i < len(src) && src[i] != '\n' {
				i++
			}
			continue
		}
		if ch == '\'' || ch == '"' {
			quote := ch
			i++
			var b strings.Builder
			closed := false
			for i < len(src) {
				c := src[i]
				if c == '\\' {
					if i+1 >= len(src) {
						return nil, rulesErr("Unterminated escape sequence", i)
					}
					next := src[i+1]
					switch next {
					case 'n':
						b.WriteByte('\n')
					case 't':
						b.WriteByte('\t')
					case 'r':
						b.WriteByte('\r')
					case '\\', '\'', '"':
						b.WriteByte(next)
					default:
						b.WriteByte(next)
					}
					i += 2
					continue
				}
				if c == quote {
					closed = true
					i++
					break
				}
				b.WriteByte(c)
				i++
			}
			if !closed {
				return nil, rulesErr("Unterminated string literal", start)
			}
			tokens = append(tokens, token{tokString, b.String(), start})
			continue
		}
		if isDigit(ch) {
			for i < len(src) && isDigit(src[i]) {
				i++
			}
			if i+1 < len(src) && src[i] == '.' && isDigit(src[i+1]) {
				i++
				for i < len(src) && isDigit(src[i]) {
					i++
				}
			}
			tokens = append(tokens, token{tokNumber, src[start:i], start})
			continue
		}
		if isIdentStart(ch) {
			for i < len(src) && isIdentPart(src[i]) {
				i++
			}
			val := src[start:i]
			tt := tokIdentifier
			if keywords[val] {
				tt = tokKeyword
			}
			tokens = append(tokens, token{tt, val, start})
			continue
		}
		if i+3 <= len(src) {
			three := src[i : i+3]
			if threeCharOps[three] {
				tokens = append(tokens, token{tokOperator, three, start})
				i += 3
				continue
			}
		}
		if i+2 <= len(src) {
			two := src[i : i+2]
			if twoCharOps[two] {
				tokens = append(tokens, token{tokOperator, two, start})
				i += 2
				continue
			}
		}
		switch ch {
		case '<', '>', '!', '-':
			tokens = append(tokens, token{tokOperator, string(ch), start})
		case '(':
			tokens = append(tokens, token{tokLParen, "(", start})
		case ')':
			tokens = append(tokens, token{tokRParen, ")", start})
		case '[':
			tokens = append(tokens, token{tokLBracket, "[", start})
		case ']':
			tokens = append(tokens, token{tokRBracket, "]", start})
		case ',':
			tokens = append(tokens, token{tokComma, ",", start})
		case '.':
			tokens = append(tokens, token{tokDot, ".", start})
		default:
			return nil, rulesErr(fmt.Sprintf("Unexpected character '%c'", ch), start)
		}
		i++
	}
	tokens = append(tokens, token{tokEOF, "", len(src)})
	return tokens, nil
}

// ---------------------------------------------------------------------------
// Parser (AST)
// ---------------------------------------------------------------------------

type astNode interface{ isAst() }

type literalNode struct{ value any }
type arrayNode struct{ items []astNode }
type pathNode struct{ parts []string }
type unaryNode struct {
	op  string
	arg astNode
}
type binaryNode struct {
	op          string
	left, right astNode
}

func (literalNode) isAst() {}
func (arrayNode) isAst()   {}
func (pathNode) isAst()    {}
func (unaryNode) isAst()   {}
func (binaryNode) isAst()  {}

type parser struct {
	tokens []token
	index  int
}

func (p *parser) peek() token { return p.tokens[p.index] }
func (p *parser) next() token {
	t := p.tokens[p.index]
	if p.index < len(p.tokens)-1 {
		p.index++
	}
	return t
}
func (p *parser) match(tt tokenType, val ...string) (token, bool) {
	t := p.peek()
	if t.typ != tt {
		return token{}, false
	}
	if len(val) > 0 && !contains(val, t.val) {
		return token{}, false
	}
	p.next()
	return t, true
}
func (p *parser) expect(tt tokenType, val ...string) (token, error) {
	if t, ok := p.match(tt, val...); ok {
		return t, nil
	}
	found := p.peek()
	expected := string(tt)
	if len(val) > 0 {
		expected = val[0]
	}
	fv := found.val
	if fv == "" {
		fv = string(found.typ)
	}
	return token{}, rulesErr(fmt.Sprintf("Expected '%s' but found '%s'", expected, fv), found.pos)
}

func contains(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}

func (p *parser) parse() (astNode, error) {
	node, err := p.parseOr()
	if err != nil {
		return nil, err
	}
	rest := p.peek()
	if rest.typ != tokEOF {
		return nil, rulesErr(fmt.Sprintf("Unexpected token '%s'", rest.val), rest.pos)
	}
	return node, nil
}

func (p *parser) parseOr() (astNode, error) {
	left, err := p.parseAnd()
	if err != nil {
		return nil, err
	}
	for {
		if _, ok := p.match(tokOperator, "||"); !ok {
			return left, nil
		}
		right, err := p.parseAnd()
		if err != nil {
			return nil, err
		}
		left = binaryNode{"||", left, right}
	}
}

func (p *parser) parseAnd() (astNode, error) {
	left, err := p.parseEquality()
	if err != nil {
		return nil, err
	}
	for {
		if _, ok := p.match(tokOperator, "&&"); !ok {
			return left, nil
		}
		right, err := p.parseEquality()
		if err != nil {
			return nil, err
		}
		left = binaryNode{"&&", left, right}
	}
}

func (p *parser) parseEquality() (astNode, error) {
	left, err := p.parseComparison()
	if err != nil {
		return nil, err
	}
	for {
		t := p.peek()
		if t.typ != tokOperator || !(t.val == "==" || t.val == "!=" || t.val == "===" || t.val == "!==") {
			return left, nil
		}
		p.next()
		right, err := p.parseComparison()
		if err != nil {
			return nil, err
		}
		left = binaryNode{t.val, left, right}
	}
}

func (p *parser) parseComparison() (astNode, error) {
	left, err := p.parseUnary()
	if err != nil {
		return nil, err
	}
	for {
		t := p.peek()
		isCmpOp := t.typ == tokOperator && (t.val == "<" || t.val == "<=" || t.val == ">" || t.val == ">=")
		isIn := t.typ == tokKeyword && t.val == "in"
		if !isCmpOp && !isIn {
			return left, nil
		}
		p.next()
		right, err := p.parseUnary()
		if err != nil {
			return nil, err
		}
		left = binaryNode{t.val, left, right}
	}
}

func (p *parser) parseUnary() (astNode, error) {
	if _, ok := p.match(tokOperator, "!"); ok {
		arg, err := p.parseUnary()
		if err != nil {
			return nil, err
		}
		return unaryNode{"!", arg}, nil
	}
	if _, ok := p.match(tokOperator, "-"); ok {
		arg, err := p.parseUnary()
		if err != nil {
			return nil, err
		}
		return unaryNode{"-", arg}, nil
	}
	return p.parsePrimary()
}

func (p *parser) parsePrimary() (astNode, error) {
	t := p.peek()
	switch t.typ {
	case tokNumber:
		p.next()
		n, err := strconv.ParseFloat(t.val, 64)
		if err != nil {
			return nil, rulesErr(fmt.Sprintf("Invalid number '%s'", t.val), t.pos)
		}
		return literalNode{n}, nil
	case tokString:
		p.next()
		return literalNode{t.val}, nil
	case tokKeyword:
		switch t.val {
		case "true":
			p.next()
			return literalNode{true}, nil
		case "false":
			p.next()
			return literalNode{false}, nil
		case "null":
			p.next()
			return literalNode{nil}, nil
		default:
			return nil, rulesErr(fmt.Sprintf("Unexpected keyword '%s'", t.val), t.pos)
		}
	case tokIdentifier:
		p.next()
		parts := []string{t.val}
		for {
			if _, ok := p.match(tokDot); !ok {
				break
			}
			property, err := p.expect(tokIdentifier)
			if err != nil {
				return nil, err
			}
			parts = append(parts, property.val)
		}
		return pathNode{parts}, nil
	case tokLParen:
		p.next()
		expr, err := p.parseOr()
		if err != nil {
			return nil, err
		}
		if _, err := p.expect(tokRParen); err != nil {
			return nil, err
		}
		return expr, nil
	case tokLBracket:
		p.next()
		items := []astNode{}
		if _, ok := p.match(tokRBracket); ok {
			return arrayNode{items}, nil
		}
		for {
			item, err := p.parseOr()
			if err != nil {
				return nil, err
			}
			items = append(items, item)
			if _, ok := p.match(tokComma); ok {
				if _, ok := p.match(tokRBracket); ok {
					break
				}
				continue
			}
			if _, err := p.expect(tokRBracket); err != nil {
				return nil, err
			}
			break
		}
		return arrayNode{items}, nil
	}
	fv := t.val
	if fv == "" {
		fv = string(t.typ)
	}
	return nil, rulesErr(fmt.Sprintf("Unexpected token '%s'", fv), t.pos)
}

// ParseExpression parses a single rule expression into a safe AST.
func ParseExpression(src string) (astNode, error) {
	tokens, err := tokenize(src)
	if err != nil {
		return nil, err
	}
	return (&parser{tokens: tokens}).parse()
}

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

// undefinedValue models JavaScript `undefined` for missing paths.
type undefinedType struct{}

var undefined = undefinedType{}

type evalError struct{ msg string }

func (e *evalError) Error() string { return e.msg }

func evalErr(format string, args ...any) error {
	return &evalError{msg: fmt.Sprintf(format, args...)}
}

func resolvePath(ctx RuleContext, parts []string) any {
	var current any = map[string]any{
		"auth":     ctx.Auth,
		"document": nullIfNil(ctx.Document),
		"request":  ctx.Request,
	}
	for _, part := range parts {
		if current == nil {
			return undefined
		}
		if _, isUndef := current.(undefinedType); isUndef {
			return undefined
		}
		m, ok := current.(map[string]any)
		if !ok {
			return undefined
		}
		value, exists := m[part]
		if !exists {
			return undefined
		}
		current = value
	}
	return current
}

func nullIfNil(v any) any {
	if v == nil {
		return nil
	}
	return v
}

func isNullish(v any) bool {
	if v == nil {
		return true
	}
	_, ok := v.(undefinedType)
	return ok
}

func looseEquals(left, right any) bool {
	if isNullish(left) && isNullish(right) {
		return true
	}
	if isNullish(left) || isNullish(right) {
		return false
	}
	return strictEquals(left, right)
}

func strictEquals(left, right any) bool {
	_, lu := left.(undefinedType)
	_, ru := right.(undefinedType)
	if lu || ru {
		// undefined === undefined is true; undefined === null is false.
		return lu && ru
	}
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	switch l := left.(type) {
	case float64:
		r, ok := right.(float64)
		if !ok {
			return false
		}
		return l == r
	case string:
		r, ok := right.(string)
		return ok && l == r
	case bool:
		r, ok := right.(bool)
		return ok && l == r
	}
	return false
}

func isTruthy(v any) bool {
	if isNullish(v) || v == false {
		return false
	}
	switch n := v.(type) {
	case float64:
		return n != 0
	case int:
		return n != 0
	case int64:
		return n != 0
	case string:
		return n != ""
	}
	return true
}

func evaluateAST(node astNode, ctx RuleContext) (any, error) {
	switch n := node.(type) {
	case literalNode:
		return n.value, nil
	case arrayNode:
		out := make([]any, 0, len(n.items))
		for _, item := range n.items {
			v, err := evaluateAST(item, ctx)
			if err != nil {
				return nil, err
			}
			out = append(out, v)
		}
		return out, nil
	case pathNode:
		return resolvePath(ctx, n.parts), nil
	case unaryNode:
		val, err := evaluateAST(n.arg, ctx)
		if err != nil {
			return nil, err
		}
		if n.op == "!" {
			return !isTruthy(val), nil
		}
		num, ok := toNumber(val)
		if !ok {
			return nil, evalErr("Unary '-' expects a number")
		}
		return -num, nil
	case binaryNode:
		if n.op == "&&" {
			left, err := evaluateAST(n.left, ctx)
			if err != nil {
				return nil, err
			}
			if !isTruthy(left) {
				return false, nil
			}
			right, err := evaluateAST(n.right, ctx)
			if err != nil {
				return nil, err
			}
			return isTruthy(right), nil
		}
		if n.op == "||" {
			left, err := evaluateAST(n.left, ctx)
			if err != nil {
				return nil, err
			}
			if isTruthy(left) {
				return true, nil
			}
			right, err := evaluateAST(n.right, ctx)
			if err != nil {
				return nil, err
			}
			return isTruthy(right), nil
		}
		left, err := evaluateAST(n.left, ctx)
		if err != nil {
			return nil, err
		}
		right, err := evaluateAST(n.right, ctx)
		if err != nil {
			return nil, err
		}
		switch n.op {
		case "==":
			return looseEquals(left, right), nil
		case "!=":
			return !looseEquals(left, right), nil
		case "===":
			return strictEquals(left, right), nil
		case "!==":
			return !strictEquals(left, right), nil
		case "<", "<=", ">", ">=":
			return compareValues(n.op, left, right), nil
		case "in":
			arr, ok := right.([]any)
			if !ok {
				return nil, evalErr("Right operand of 'in' must be an array")
			}
			for _, item := range arr {
				if looseEquals(left, item) {
					return true, nil
				}
			}
			return false, nil
		default:
			return nil, evalErr("Unsupported operator '%s'", n.op)
		}
	}
	return nil, evalErr("Unsupported AST node")
}

func toNumber(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case string:
		f, err := strconv.ParseFloat(n, 64)
		if err != nil {
			return 0, false
		}
		return f, true
	}
	return 0, false
}

func compareValues(op string, left, right any) bool {
	// Numbers compare numerically.
	if l, ok := toNumberStrict(left); ok {
		if r, ok := toNumberStrict(right); ok {
			switch op {
			case "<":
				return l < r
			case "<=":
				return l <= r
			case ">":
				return l > r
			case ">=":
				return l >= r
			}
		}
		return false
	}
	ls, lok := left.(string)
	rs, rok := right.(string)
	if lok && rok {
		switch op {
		case "<":
			return ls < rs
		case "<=":
			return ls <= rs
		case ">":
			return ls > rs
		case ">=":
			return ls >= rs
		}
	}
	return false
}

func toNumberStrict(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	}
	return 0, false
}

// ---------------------------------------------------------------------------
// Compiled rules
// ---------------------------------------------------------------------------

type compiledExpression struct {
	source string
	ast    astNode
}

type compiledRealtimeRule struct {
	pattern      string
	regex        *regexp.Regexp
	specificity  int
	expressions  map[RealtimeAction]compiledExpression
}

type CompiledRules struct {
	Collections map[string]map[RuleAction]compiledExpression
	Realtime    []compiledRealtimeRule
}

func asPlainObject(v any) (map[string]any, bool) {
	m, ok := v.(map[string]any)
	if !ok {
		return nil, false
	}
	return m, true
}

func compilePathPattern(pattern string) (*regexp.Regexp, int, error) {
	if len(pattern) == 0 || !strings.HasPrefix(pattern, "/") {
		return nil, 0, rulesErr(fmt.Sprintf("Realtime path pattern must start with '/' (got '%s')", pattern), 0)
	}
	body := pattern
	descendant := strings.HasSuffix(body, "/**")
	if descendant {
		body = body[:len(body)-3]
	}
	var source strings.Builder
	source.WriteString("^")
	literalChars := 0
	for i := 0; i < len(body); i++ {
		ch := body[i]
		if ch == '*' {
			if i+1 < len(body) && body[i+1] == '*' {
				source.WriteString(".*")
				i++
			} else {
				source.WriteString("[^/]+")
			}
			continue
		}
		if strings.ContainsRune("\\^$.|?+()[]{}", rune(ch)) {
			source.WriteByte('\\')
		}
		source.WriteByte(ch)
		literalChars++
	}
	if descendant {
		source.WriteString("(/.*)?$")
	} else {
		source.WriteString("$")
	}
	re, err := regexp.Compile(source.String())
	if err != nil {
		return nil, 0, rulesErr("Invalid realtime path pattern", 0)
	}
	specificity := literalChars
	if strings.Contains(pattern, "*") {
		specificity--
	}
	return re, specificity, nil
}

// CompileRules parses and validates a rules document (JSON-decoded any).
func CompileRules(input any) (*CompiledRules, error) {
	if input == nil {
		input = map[string]any{}
	}
	obj, ok := asPlainObject(input)
	if !ok {
		return nil, rulesErr("Rules must be a JSON object", 0)
	}
	compiled := &CompiledRules{
		Collections: map[string]map[RuleAction]compiledExpression{},
		Realtime:    []compiledRealtimeRule{},
	}
	for key := range obj {
		if key != "collections" && key != "realtime" {
			return nil, rulesErr(fmt.Sprintf("Unknown top-level rules key '%s'", key), 0)
		}
	}
	if rawCollections, exists := obj["collections"]; exists && rawCollections != nil {
		collections, ok := asPlainObject(rawCollections)
		if !ok {
			return nil, rulesErr("'collections' must be an object", 0)
		}
		for collection, rawValue := range collections {
			if collection == "" {
				return nil, rulesErr("Collection name cannot be empty", 0)
			}
			value, ok := asPlainObject(rawValue)
			if !ok {
				return nil, rulesErr(fmt.Sprintf("Rules for collection '%s' must be an object", collection), 0)
			}
			actions := map[RuleAction]compiledExpression{}
			for actionKey, rawExpr := range value {
				var action RuleAction
				switch actionKey {
				case "read":
					action = ActionRead
				case "create":
					action = ActionCreate
				case "update":
					action = ActionUpdate
				case "delete":
					action = ActionDelete
				default:
					return nil, rulesErr(fmt.Sprintf("Unknown action '%s' for collection '%s' (allowed: read, create, update, delete)", actionKey, collection), 0)
				}
				source, ok := rawExpr.(string)
				if !ok {
					return nil, rulesErr(fmt.Sprintf("Rule '%s.%s' must be a string expression", collection, actionKey), 0)
				}
				ast, err := ParseExpression(source)
				if err != nil {
					if re, ok := err.(*RulesError); ok {
						pos := 0
						if re.Position != nil {
							pos = *re.Position
						}
						return nil, rulesErr(fmt.Sprintf("Invalid rule '%s.%s': %s", collection, actionKey, re.Message), pos)
					}
					return nil, err
				}
				actions[action] = compiledExpression{source: source, ast: ast}
			}
			compiled.Collections[collection] = actions
		}
	}
	if rawRealtime, exists := obj["realtime"]; exists && rawRealtime != nil {
		realtimeMap, ok := asPlainObject(rawRealtime)
		if !ok {
			return nil, rulesErr("'realtime' must be an object", 0)
		}
		for pattern, rawValue := range realtimeMap {
			value, ok := asPlainObject(rawValue)
			if !ok {
				return nil, rulesErr(fmt.Sprintf("Rules for realtime pattern '%s' must be an object", pattern), 0)
			}
			expressions := map[RealtimeAction]compiledExpression{}
			for actionKey, rawExpr := range value {
				var action RealtimeAction
				switch actionKey {
				case "read":
					action = RealtimeRead
				case "write":
					action = RealtimeWrite
				default:
					return nil, rulesErr(fmt.Sprintf("Unknown action '%s' for realtime pattern '%s' (allowed: read, write)", actionKey, pattern), 0)
				}
				source, ok := rawExpr.(string)
				if !ok {
					return nil, rulesErr(fmt.Sprintf("Rule '%s.%s' must be a string expression", pattern, actionKey), 0)
				}
				ast, err := ParseExpression(source)
				if err != nil {
					if re, ok := err.(*RulesError); ok {
						pos := 0
						if re.Position != nil {
							pos = *re.Position
						}
						return nil, rulesErr(fmt.Sprintf("Invalid rule '%s.%s': %s", pattern, actionKey, re.Message), pos)
					}
					return nil, err
				}
				expressions[action] = compiledExpression{source: source, ast: ast}
			}
			re, specificity, err := compilePathPattern(pattern)
			if err != nil {
				return nil, err
			}
			compiled.Realtime = append(compiled.Realtime, compiledRealtimeRule{
				pattern:     pattern,
				regex:       re,
				specificity: specificity,
				expressions: expressions,
			})
		}
	}
	return compiled, nil
}

// ValidateRules returns a *RulesError if the rules document is invalid.
func ValidateRules(input any) error {
	_, err := CompileRules(input)
	return err
}

func runExpression(expr compiledExpression, ctx RuleContext) RuleResult {
	value, err := evaluateAST(expr.ast, ctx)
	if err != nil {
		return RuleResult{Allowed: false, Reason: err.Error()}
	}
	allowed, ok := value.(bool)
	if !ok {
		kind := "null"
		if _, isUndef := value.(undefinedType); isUndef {
			kind = "undefined"
		} else if value != nil {
			kind = typeName(value)
		}
		return RuleResult{Allowed: false, Reason: fmt.Sprintf("Rule did not evaluate to a boolean (got %s)", kind)}
	}
	if allowed {
		return RuleResult{Allowed: true, Reason: "Allowed by rule"}
	}
	return RuleResult{Allowed: false, Reason: "Denied by rule"}
}

func typeName(v any) string {
	switch v.(type) {
	case string:
		return "string"
	case float64:
		return "number"
	case bool:
		return "boolean"
	case []any:
		return "object"
	case map[string]any:
		return "object"
	}
	return "object"
}

func EvaluateCollectionRule(compiled *CompiledRules, collection string, action RuleAction, ctx RuleContext) RuleResult {
	entry, ok := compiled.Collections[collection]
	if !ok {
		entry, ok = compiled.Collections["*"]
	}
	if !ok {
		return RuleResult{Allowed: false, Reason: fmt.Sprintf("No rules defined for collection '%s'", collection)}
	}
	if action != ActionRead && action != ActionCreate && action != ActionUpdate && action != ActionDelete {
		return RuleResult{Allowed: false, Reason: fmt.Sprintf("Unsupported action '%s'", action)}
	}
	expr, ok := entry[action]
	if !ok {
		return RuleResult{Allowed: false, Reason: fmt.Sprintf("No '%s' rule for collection '%s'", action, collection)}
	}
	return runExpression(expr, ctx)
}

func EvaluateRealtimeRule(compiled *CompiledRules, path string, action RealtimeAction, ctx RuleContext) RuleResult {
	matches := make([]compiledRealtimeRule, 0, len(compiled.Realtime))
	for _, rule := range compiled.Realtime {
		if rule.regex.MatchString(path) {
			matches = append(matches, rule)
		}
	}
	if len(matches) == 0 {
		return RuleResult{Allowed: false, Reason: fmt.Sprintf("No rules defined for realtime path '%s'", path)}
	}
	sort.SliceStable(matches, func(i, j int) bool {
		return matches[i].specificity > matches[j].specificity
	})
	best := matches[0]
	expr, ok := best.expressions[action]
	if !ok {
		return RuleResult{Allowed: false, Reason: fmt.Sprintf("No '%s' rule for realtime path '%s'", action, path)}
	}
	return runExpression(expr, ctx)
}

// AuthContextFromClaims builds the rules `auth` object from JWT claims.
func AuthContextFromClaims(claims map[string]any) map[string]any {
	if claims == nil {
		return nil
	}
	uid, _ := claims["sub"].(string)
	if uid == "" {
		uid, _ = claims["uid"].(string)
	}
	auth := map[string]any{
		"uid":   uid,
		"token": claims,
	}
	if email, ok := claims["email"].(string); ok && email != "" {
		auth["email"] = email
	}
	return auth
}
