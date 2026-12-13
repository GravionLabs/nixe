// An oxlint JS plugin (#1389): the class naming of ADR 0012 that @angular-eslint has no rule for.
const ANGULAR_DECORATORS = new Set(["Component", "Directive", "Injectable", "NgModule", "Pipe"]);

const decoratorNames = (node) =>
  (node.decorators ?? []).map(({ expression }) => expression.callee?.name ?? expression.name);

const serviceClassSuffix = {
  meta: {
    type: "problem",
    docs: { description: "An @Injectable class in *.service.ts ends in Service (ADR 0012)" },
  },
  create(context) {
    if (!context.filename.endsWith(".service.ts")) return {};
    return {
      ClassDeclaration(node) {
        // `…Registry` and `…Backend` are the exceptions of ADR 0012; a new one is added there first.
        const name = node.id?.name ?? "";
        if (
          decoratorNames(node).includes("Injectable") &&
          !/(Service|Registry|Backend)$/.test(name)
        ) {
          context.report({
            node: node.id ?? node,
            message: `The service class ${name} must end in Service (ADR 0012).`,
          });
        }
      },
    };
  },
};

const oneAngularClassPerFile = {
  meta: { type: "problem", docs: { description: "One Angular class per file (ADR 0012)" } },
  create(context) {
    let classes = 0;
    return {
      ClassDeclaration(node) {
        if (!decoratorNames(node).some((name) => ANGULAR_DECORATORS.has(name))) return;
        classes += 1;
        if (classes > 1) {
          context.report({
            node: node.id ?? node,
            message: "Move this class into its own file: one Angular class per file (ADR 0012).",
          });
        }
      },
    };
  },
};

export default {
  meta: { name: "nixe" },
  rules: {
    "service-class-suffix": serviceClassSuffix,
    "one-angular-class-per-file": oneAngularClassPerFile,
  },
};
