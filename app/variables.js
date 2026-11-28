// Shell variables
const shellVariables = {};

// Expand $VAR and ${VAR} references in argument lists using shellVariables.
// Arguments that expand entirely to an empty string are dropped.
function expandVariables(args) {
  return args.map(arg =>
    arg.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, braced, plain) => {
      const name = braced !== undefined ? braced : plain;
      return shellVariables[name] !== undefined ? shellVariables[name] : "";
    })
  ).filter(arg => arg !== "");
}

// Handle the declare builtin: create/inspect shell variables
function declareCommand(args) {
  if (args[0] === "-p") {
    for (const name of args.slice(1)) {
      if (shellVariables[name] !== undefined) {
        console.log(`declare -- ${name}="${shellVariables[name]}"`);
      } else {
        console.log(`declare: ${name}: not found`);
      }
    }
  } else {
    for (const arg of args) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        const name = arg.slice(0, eq);
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
          shellVariables[name] = arg.slice(eq + 1);
        } else {
          console.log(`declare: \`${arg}': not a valid identifier`);
        }
      }
    }
  }
}

module.exports = { shellVariables, expandVariables, declareCommand };
