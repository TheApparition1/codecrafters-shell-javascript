const fs = require("fs");

// Command history
const commandHistory = [];
let historyAppendedCount = 0;

// Load history from HISTFILE on startup
function initHistory() {
  if (!process.env.HISTFILE) return;
  try {
    fs.readFileSync(process.env.HISTFILE, "utf8")
      .split(/\r?\n/)
      .filter(line => line.length > 0)
      .forEach(line => commandHistory.push(line));
    historyAppendedCount = commandHistory.length;
  } catch (e) {}
}

// Record an executed command
function recordCommand(command) {
  if (command.length > 0) {
    commandHistory.push(command);
  }
}

// Append newly executed commands to HISTFILE
function appendHistoryToFile() {
  if (!process.env.HISTFILE) return;
  const newEntries = commandHistory.slice(historyAppendedCount);
  if (newEntries.length === 0) return;
  try {
    let prefix = "";
    try {
      const existing = fs.readFileSync(process.env.HISTFILE, "utf8");
      if (existing.length > 0 && !existing.endsWith("\n")) prefix = "\n";
    } catch (e) {}
    fs.appendFileSync(process.env.HISTFILE, prefix + newEntries.join("\n") + "\n");
  } catch (e) {}
}

function isHistoryCommand(command) {
  return command === "history" ||
    /^history \d+$/.test(command) ||
    command.startsWith("history -r ") ||
    command.startsWith("history -w ") ||
    command.startsWith("history -a ");
}

// Handle the history builtin
function historyCommand(command) {
  if (command.startsWith("history -a ")) {
    // Append commands executed since the last append to the history file
    const filePath = command.slice(11).trim();
    try {
      const newEntries = commandHistory.slice(historyAppendedCount);
      let prefix = "";
      try {
        const existing = fs.readFileSync(filePath, "utf8");
        if (existing.length > 0 && !existing.endsWith("\n")) prefix = "\n";
      } catch (e) {}
      fs.appendFileSync(filePath, prefix + newEntries.join("\n") + (newEntries.length > 0 ? "\n" : ""));
    } catch (e) {}
    historyAppendedCount = commandHistory.length;
    return;
  }

  if (command.startsWith("history -w ")) {
    // Write all history entries to a file
    const filePath = command.slice(11).trim();
    try {
      fs.writeFileSync(filePath, commandHistory.join("\n") + "\n");
      historyAppendedCount = commandHistory.length;
    } catch (e) {}
    return;
  }

  if (command.startsWith("history -r ")) {
    // Read history entries from a file and append them
    const filePath = command.slice(11).trim();
    try {
      const contents = fs.readFileSync(filePath, "utf8");
      contents.split(/\r?\n/)
        .filter(line => line.length > 0)
        .forEach(line => commandHistory.push(line));
    } catch (e) {}
    return;
  }

  const limit = command === "history" ? commandHistory.length : parseInt(command.split(" ")[1], 10);
  const start = Math.max(0, commandHistory.length - limit);
  commandHistory.slice(start).forEach((cmd, index) => {
    console.log(`${String(start + index + 1).padStart(5)}  ${cmd}`);
  });
}

module.exports = {
  commandHistory,
  initHistory,
  recordCommand,
  appendHistoryToFile,
  isHistoryCommand,
  historyCommand
};
