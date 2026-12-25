import ts from "typescript";
import { expect, it } from "vitest";

// Resolve names (including imported fragments) against just the API sources.
// A type such as `string`, or even a union of literals, says nothing about
// where a value came from. Follow the initializer instead (#809).
const options: ts.CompilerOptions = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noResolve: true,
  noLib: true,
  types: [],
};

function dynamicQueries(program: ts.Program): string[] {
  const checker = program.getTypeChecker();
  function constant(node: ts.Expression) {
    if (!ts.isIdentifier(node)) return;
    let symbol = checker.getSymbolAtLocation(node);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    const decl = symbol?.valueDeclaration;
    if (decl && ts.isVariableDeclaration(decl) && decl.parent.flags & ts.NodeFlags.Const) {
      return decl.initializer;
    }
  }

  // A request may choose between two fixed clauses. A fragment helper
  // (e.g. visible("r")) must itself be fixed given fixed arguments.
  function fixed(node: ts.Expression, params: readonly ts.ParameterDeclaration[] = []): boolean {
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return true;
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.every((span) => fixed(span.expression, params));
    }
    if (ts.isConditionalExpression(node)) {
      return fixed(node.whenTrue, params) && fixed(node.whenFalse, params);
    }
    if (ts.isCallExpression(node)) {
      const fn = constant(node.expression);
      return (
        !!fn &&
        ts.isArrowFunction(fn) &&
        !ts.isBlock(fn.body) &&
        fn.parameters.every((p) => !p.initializer && ts.isIdentifier(p.name)) &&
        node.arguments.every((arg) => fixed(arg, params)) &&
        fixed(fn.body, fn.parameters)
      );
    }
    if (params.some((p) => p === checker.getSymbolAtLocation(node)?.valueDeclaration)) return true;
    const init = constant(node);
    return !!init && fixed(init);
  }

  function isQuery(callee: ts.Expression) {
    if (ts.isPropertyAccessExpression(callee)) return callee.name.text === "query";
    if (ts.isElementAccessExpression(callee)) {
      return (
        ts.isStringLiteralLike(callee.argumentExpression) &&
        callee.argumentExpression.text === "query"
      );
    }
    return ts.isIdentifier(callee) && callee.text === "query";
  }

  const found: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && isQuery(node.expression)) {
      const text = node.arguments[0];
      if (!text || !fixed(text)) {
        const file = node.getSourceFile();
        const { line } = file.getLineAndCharacterOfPosition(node.getStart());
        found.push(`${file.fileName}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const file of program.getSourceFiles()) visit(file);
  return found;
}

it("the API binds values separately from the SQL text of every query", () => {
  const files = ts.sys.readDirectory(
    "src",
    [".ts", ".tsx"],
    ["test", "**/*.test.ts", "**/*.test.tsx"],
    ["**/*"],
  );
  expect(files).toContain("src/identity/repo.ts");
  expect(dynamicQueries(ts.createProgram(files, options))).toEqual([]);
});

it("finds values in the statement, including through a named fragment or its helper", () => {
  const host = ts.createCompilerHost(options);
  host.readFile = () =>
    `
    db.query("SELECT $1", [input.id])
    db.query<Row>(\`SELECT \${input.id}\`)
    db["query"]("SELECT " + input.id)
    const FRAGMENT = \`id = \${input.id}\`
    query(\`SELECT * FROM account WHERE \${FRAGMENT}\`)
    const column = (x: string) => \`a.\${x}\`
    db.query(\`SELECT \${column(input.key)} FROM account a\`)
    db.query(\`SELECT \${column("id")} FROM account a\`)
    db.query(\`SELECT 1 ORDER BY \${open ? "id" : input.key}\`)
  `.trim();
  expect(dynamicQueries(ts.createProgram(["fixture.ts"], options, host))).toEqual([
    "fixture.ts:2",
    "fixture.ts:3",
    "fixture.ts:5",
    "fixture.ts:7",
    "fixture.ts:9",
  ]);
});
