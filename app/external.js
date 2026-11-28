const fs = require("fs");
const { spawn } = require("child_process");
const { findExecutable, parseCommandWithRedirect } = require("./utils");
const { expandVariables } = require("./variables");
const { jobs, registerJob } = require("./jobs");

// Run a single external command (with optional redirection and background execution)
function runExternalCommand(command, isBackground, showPrompt) {
  const { args: rawArgs, outputFile, errorFile, appendOutput, appendError } = parseCommandWithRedirect(command);
  const args = expandVariables(rawArgs);
  const cmd = args[0];
  const cmdArgs = args.slice(1);

  const fullPath = findExecutable(cmd);
  if (!fullPath) {
    console.log(`${command}: command not found`);
    showPrompt();
    return;
  }

  // Spawn the process with the command name (not full path) and arguments
  let stdioConfig = ["inherit", "inherit", "inherit"];
  const fileStreams = [];

  if (outputFile) {
    // Redirect stdout to file (append or overwrite)
    const flags = appendOutput ? "a" : "w";
    const fileStream = fs.openSync(outputFile, flags);
    stdioConfig[1] = fileStream;
    fileStreams.push(fileStream);
  }

  if (errorFile) {
    // Redirect stderr to file (append or overwrite)
    const flags = appendError ? "a" : "w";
    const fileStream = fs.openSync(errorFile, flags);
    stdioConfig[2] = fileStream;
    fileStreams.push(fileStream);
  }

  const child = spawn(cmd, cmdArgs, { stdio: stdioConfig });

  if (isBackground) {
    // Run in background: print job info and return to prompt immediately
    const jobId = registerJob({ pid: child.pid, command: command, child: child });
    child.on("close", (code) => {
      if (jobs[jobId]) {
        jobs[jobId].status = "Done";
        jobs[jobId].exitCode = code;
      }
      fileStreams.forEach(stream => fs.closeSync(stream));
    });
    child.on("error", () => {
      if (jobs[jobId]) jobs[jobId].status = "Done";
    });
    showPrompt();
  } else {
    child.on("close", () => {
      // Close all file streams
      fileStreams.forEach(stream => fs.closeSync(stream));
      showPrompt();
    });
  }
}

module.exports = { runExternalCommand };
