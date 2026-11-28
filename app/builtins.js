const path = require("path");
const fs = require("fs");
const os = require("os");
const { BUILTINS } = require("./constants");
const { findExecutable, parseCommandWithRedirect } = require("./utils");
const { expandVariables } = require("./variables");

// Echo builtin
function echoCommand(command) {
  const { args, outputFile, errorFile, appendOutput, appendError } = parseCommandWithRedirect(command.slice(5));
  const output = expandVariables(args).join(" ");

  if (outputFile) {
    if (appendOutput) {
      fs.appendFileSync(outputFile, output + "\n");
    } else {
      fs.writeFileSync(outputFile, output + "\n");
    }
  } else {
    console.log(output);
  }

  // Echo doesn't produce stderr, but create the file if specified
  if (errorFile) {
    if (appendError) {
      fs.appendFileSync(errorFile, "");
    } else {
      fs.writeFileSync(errorFile, "");
    }
  }
}

// Type builtin
function typeCommand(command) {
  const arg = expandVariables([command.slice(5)])[0];

  // Check if builtin
  if (BUILTINS.includes(arg)) {
    console.log(`${arg} is a shell builtin`);
  } else {
    // Search PATH for executable
    const fullPath = findExecutable(arg);
    if (fullPath) {
      console.log(`${arg} is ${fullPath}`);
    } else {
      console.log(`${arg}: not found`);
    }
  }
}

// Pwd builtin
function pwdCommand() {
  console.log(process.cwd());
}

// Cd builtin
function cdCommand(command) {
  let dir = command.slice(3);

  try {
    // Expand ~ to home directory
    if (dir === "~" || dir.startsWith("~/")) {
      dir = dir.replace("~", os.homedir());
    }

    // Resolve relative paths and change directory
    const resolvedPath = path.resolve(dir);
    process.chdir(resolvedPath);
  } catch (e) {
    console.log(`cd: ${command.slice(3)}: No such file or directory`);
  }
}

module.exports = { echoCommand, typeCommand, pwdCommand, cdCommand };
