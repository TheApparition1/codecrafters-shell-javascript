const path = require("path");
const fs = require("fs");

// Longest common prefix of a list of strings
function longestCommonPrefix(strings) {
  if (strings.length === 0) return "";
  let prefix = strings[0];
  for (const s of strings) {
    while (!s.startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
    }
  }
  return prefix;
}

// Helper function to find executable in PATH
function findExecutable(command) {
  const pathDirs = process.env.PATH.split(path.delimiter);

  for (const dir of pathDirs) {
    const fullPath = path.join(dir, command);

    try {
      fs.accessSync(fullPath, fs.constants.X_OK);
      return fullPath;
    } catch (e) {
      // File doesn't exist or not executable, continue
    }
  }

  return null;
}

// Get all executables from PATH
function getExecutablesFromPath() {
  const executables = [];
  const pathDirs = process.env.PATH.split(path.delimiter);

  for (const dir of pathDirs) {
    try {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const fullPath = path.join(dir, file);
        try {
          fs.accessSync(fullPath, fs.constants.X_OK);
          executables.push(file);
        } catch (e) {
          // Not executable, skip
        }
      }
    } catch (e) {
      // Directory doesn't exist, skip
    }
  }

  return executables;
}

// Parse command line with single, double quote, and backslash support
function parseCommand(command) {
  const args = [];
  let currentArg = "";
  let inSingleQuotes = false;
  let inDoubleQuotes = false;

  for (let i = 0; i < command.length; i++) {
    const char = command[i];

    if (char === "'" && !inDoubleQuotes) {
      inSingleQuotes = !inSingleQuotes;
    } else if (char === '"' && !inSingleQuotes) {
      inDoubleQuotes = !inDoubleQuotes;
    } else if (char === "\\" && !inSingleQuotes && !inDoubleQuotes) {
      // Backslash escaping outside quotes - skip backslash, take next char literally
      if (i + 1 < command.length) {
        currentArg += command[i + 1];
        i++;
      }
    } else if (char === "\\" && inDoubleQuotes) {
      // Backslash inside double quotes - only escape ", \, $, `, newline
      if (i + 1 < command.length) {
        const nextChar = command[i + 1];
        if (nextChar === '"' || nextChar === "\\") {
          currentArg += nextChar;
          i++;
        } else {
          // For other characters, keep the backslash literal
          currentArg += char;
        }
      }
    } else if (char === " " && !inSingleQuotes && !inDoubleQuotes) {
      if (currentArg !== "") {
        args.push(currentArg);
        currentArg = "";
      }
    } else {
      currentArg += char;
    }
  }

  // Push the last argument
  if (currentArg !== "") {
    args.push(currentArg);
  }

  return args;
}

// Parse command line with output and error redirection support
function parseCommandWithRedirect(command) {
  let outputFile = null;
  let errorFile = null;
  let appendOutput = false;
  let appendError = false;
  let commandPart = command;
  let inSingleQuotes = false;
  let inDoubleQuotes = false;

  for (let i = 0; i < command.length; i++) {
    const char = command[i];

    if (char === "'" && !inDoubleQuotes) {
      inSingleQuotes = !inSingleQuotes;
    } else if (char === '"' && !inSingleQuotes) {
      inDoubleQuotes = !inDoubleQuotes;
    } else if (!inSingleQuotes && !inDoubleQuotes) {
      // Check for >, >>, 1>, 1>>, 2>, or 2>> outside quotes
      if (char === ">") {
        let startIndex = i;
        let redirectType = "stdout";
        let isAppend = false;

        // Check if it's 1> or 2>
        if (i > 0 && command[i - 1] === "1") {
          startIndex = i - 1;
          redirectType = "stdout";
        } else if (i > 0 && command[i - 1] === "2") {
          startIndex = i - 1;
          redirectType = "stderr";
        }

        // Check if it's >> (append)
        if (i + 1 < command.length && command[i + 1] === ">") {
          isAppend = true;
          i++; // Skip the second >
        }

        const afterRedirect = command.slice(i + 1).trim();
        const afterArgs = parseCommand(afterRedirect);
        const filePath = afterArgs[0] || null;

        if (redirectType === "stdout") {
          outputFile = filePath;
          appendOutput = isAppend;
        } else {
          errorFile = filePath;
          appendError = isAppend;
        }

        // Remove the redirect part from command
        commandPart = command.slice(0, startIndex).trim();
        break;
      }
    }
  }

  return {
    args: parseCommand(commandPart),
    outputFile: outputFile,
    errorFile: errorFile,
    appendOutput: appendOutput,
    appendError: appendError
  };
}

module.exports = {
  longestCommonPrefix,
  findExecutable,
  getExecutablesFromPath,
  parseCommand,
  parseCommandWithRedirect
};
