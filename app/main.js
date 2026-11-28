// Create readline interface
const readline = require("readline");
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
    if (["echo", "exit", "type"].includes(arg)) {
      console.log(`${arg} is a shell builtin`);
    } else {
      console.log(`${arg}: not found`);
    }
  }

  // Unknown command
  else {
    console.log(`${command}: command not found`);
  }

  rl.prompt();
});