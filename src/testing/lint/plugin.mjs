// An oxlint JS plugin: the class naming of ADR 0012 that @angular-eslint has no rule for (#1389), and
// `$localize` at module load (#1634).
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

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/** Whether `node` is evaluated while its module loads: no function between it and the module. */
function runsAtModuleLoad(node) {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    // An immediately invoked function runs where it stands.
    if (FUNCTIONS.has(parent.type) && parent.parent?.callee !== parent) return false;
    // An instance field is evaluated by the constructor; a static one with the class.
    if (parent.type === "PropertyDefinition" && !parent.static && parent.value === child) {
      return false;
    }
  }
  return true;
}

const noModuleLevelLocalize = {
  meta: {
    type: "problem",
    docs: { description: "No $localize at module load: the translation is not loaded yet (#1634)" },
  },
  create(context) {
    return {
      TaggedTemplateExpression(node) {
        if (node.tag.name === "$localize" && runsAtModuleLoad(node)) {
          context.report({
            node,
            message:
              "This $localize runs at module load, before main.ts loads the translation, and stays English. Build the text in a function or a class field (docs/frontend/i18n.md).",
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
    "no-module-level-localize": noModuleLevelLocalize,
  },
};
