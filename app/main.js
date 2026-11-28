// Create readline interface
const readline = require("readline");
const { completer, resetCompletionState, isCompleteCommand, completeCommand } = require("./completion");
const { parseCommand } = require("./utils");
const { declareCommand } = require("./variables");
const {
  initHistory,
  recordCommand,
  appendHistoryToFile,
  isHistoryCommand,
  historyCommand
} = require("./history");
const { reapCompletedJobs, listJobs } = require("./jobs");
const { echoCommand, typeCommand, pwdCommand, cdCommand } = require("./builtins");
const { runPipeline } = require("./pipeline");
const { runExternalCommand } = require("./external");

// Load history from HISTFILE on startup
initHistory();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: "$ ",
  completer: completer
});

// Show the prompt, reaping completed jobs first
function showPrompt() {
  if (rl.closed) return;
  reapCompletedJobs();
  rl.prompt();
}

showPrompt();

rl.on("close", () => {
  appendHistoryToFile();
});

// Handle each line of input
rl.on("line", (line) => {
  let command = line;

  // Reset tab completion state
  resetCompletionState();

  // Check for trailing & (background execution)
  let isBackground = false;
  if (/(^|\s)&\s*$/.test(command)) {
    isBackground = true;
    command = command.replace(/\s*&\s*$/, "").trim();
  }

  // Record command in history
  recordCommand(command);

  // Exit builtin
  if (command === "exit") {
    rl.close();
    return;
  }

  // Echo builtin
  else if (command.startsWith("echo ") && !command.includes("|")) {
    echoCommand(command);
    showPrompt();
  }

  // Type builtin
  else if (command.startsWith("type ") && !command.includes("|")) {
    typeCommand(command);
    showPrompt();
  }

  // Pwd builtin
  else if (command === "pwd") {
    pwdCommand();
    showPrompt();
  }

  // Cd builtin
  else if (command.startsWith("cd ") && !command.includes("|")) {
    cdCommand(command);
    showPrompt();
  }

  // Declare builtin - create/inspect shell variables
  else if (command === "declare" || command.startsWith("declare ")) {
    declareCommand(parseCommand(command.slice(8).trim()));
    showPrompt();
  }

  // History builtin - list previously executed commands
  else if (isHistoryCommand(command)) {
    historyCommand(command);
    showPrompt();
  }

  // Jobs builtin - list jobs, reaping completed ones
  else if (command === "jobs") {
    listJobs();
    showPrompt();
  }

  // Complete builtin
  else if (isCompleteCommand(command)) {
    completeCommand(parseCommand(command.slice(8).trim()));
    showPrompt();
  }

  // Pipeline (external commands joined by |)
  else if (command.includes("|")) {
    runPipeline(command, isBackground, showPrompt);
  }

  // External command
  else {
    runExternalCommand(command, isBackground, showPrompt);
  }
});
