// Create readline interface
const readline = require("readline");
const path = require("path");
const fs = require("fs");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: "$ ",
});
rl.prompt();

// Handle each line of input
rl.on("line", (command) => {

  // Exit builtin
  if (command === "exit") {
    rl.close();
    return;
  }

  // Echo builtin
  else if (command.startsWith("echo ")) {
    console.log(command.slice(5));
  }

  // Type builtin
  else if (command.startsWith("type ")) {
    const arg = command.slice(5);

    // Check if builtin
    if (["echo", "exit", "type"].includes(arg)) {
      console.log(`${arg} is a shell builtin`);
    } else {
      // Search PATH for executable
      const pathDirs = process.env.PATH.split(path.delimiter);
      let found = false;

      for (const dir of pathDirs) {
        const fullPath = path.join(dir, arg);

        try {
          // Check if file exists and is executable
          fs.accessSync(fullPath, fs.constants.X_OK);
          console.log(`${arg} is ${fullPath}`);
          found = true;
          break;
        } catch (e) {
          // File doesn't exist or not executable, continue
        }
      }

      if (!found) {
        console.log(`${arg}: not found`);
      }
    }
  }

  // Unknown command
  else {
    console.log(`${command}: command not found`);
  }

  rl.prompt();
});