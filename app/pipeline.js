const path = require("path");
const os = require("os");
const { spawn } = require("child_process");
const { BUILTINS } = require("./constants");
const { findExecutable, parseCommand } = require("./utils");
const { expandVariables } = require("./variables");
const { registerJob, trackJobExit } = require("./jobs");

// Produce output for a builtin command running inside a pipeline
function builtinPipelineOutput(cmd, args) {
  switch (cmd) {
    case "echo":
      return args.join(" ") + "\n";
    case "pwd":
      return process.cwd() + "\n";
    case "type": {
      const arg = args[0] || "";
      if (BUILTINS.includes(arg)) return `${arg} is a shell builtin\n`;
      const fullPath = findExecutable(arg);
      return fullPath ? `${arg} is ${fullPath}\n` : `${arg}: not found\n`;
    }
    case "cd": {
      let dir = args[0] || "";
      if (dir === "~" || dir.startsWith("~/")) dir = dir.replace("~", os.homedir());
      try { process.chdir(path.resolve(dir)); } catch (e) {}
      return "";
    }
    default:
      return "";
  }
}

// Run a pipeline: external commands joined by |, with builtin stages handled in-process
function runPipeline(command, isBackground, showPrompt) {
  const stages = command.split("|")
    .map(s => expandVariables(parseCommand(s.trim())))
    .filter(a => a.length > 0);

  const missingStage = stages.find(a => !BUILTINS.includes(a[0]) && !findExecutable(a[0]));
  if (stages.length === 0 || missingStage) {
    console.log(`${missingStage ? missingStage[0] : command}: command not found`);
    showPrompt();
    return;
  }

  // Execute each stage; builtins run in-process, externals are spawned
  const externalChildren = [];
  let prevStream = null;
  let pendingInput = null;

  stages.forEach((args, i) => {
    const isFirst = i === 0;
    const isLast = i === stages.length - 1;
    const cmd = args[0];
    const nextIsBuiltin = i + 1 < stages.length && BUILTINS.includes(stages[i + 1][0]);

    if (BUILTINS.includes(cmd)) {
      // Builtin stage: produce output synchronously
      const output = builtinPipelineOutput(cmd, args.slice(1));
      if (isLast) {
        process.stdout.write(output);
      } else {
        // Buffer output to feed into the next stage's stdin
        pendingInput = output;
      }
      return;
    }

    const child = spawn(cmd, args.slice(1), {
      stdio: [
        isFirst ? "inherit" : (pendingInput !== null ? "pipe" : prevStream),
        isLast ? "inherit" : (nextIsBuiltin ? "ignore" : "pipe"),
        "inherit"
      ]
    });
    if (pendingInput !== null) {
      child.stdin.write(pendingInput);
      child.stdin.end();
      pendingInput = null;
    }
    externalChildren.push(child);
    if (!isLast && !nextIsBuiltin) {
      prevStream = child.stdout;
    }
  });

  if (isBackground) {
    const jobChild = externalChildren[externalChildren.length - 1] || { exitCode: 0, signalCode: null };
    const jobId = registerJob({
      pid: externalChildren.length > 0 ? externalChildren[0].pid : process.pid,
      command: command,
      child: jobChild
    });
    if (jobChild.on) trackJobExit(jobId, jobChild);
    showPrompt();
  } else if (externalChildren.length === 0) {
    showPrompt();
  } else {
    // Wait for all external commands in the pipeline to finish
    // (use 'exit' since 'close' may not fire for piped stdout streams)
    let remaining = externalChildren.length;
    externalChildren.forEach(child => {
      child.on("exit", () => {
        remaining--;
        if (remaining === 0) showPrompt();
      });
    });
  }
}

module.exports = { runPipeline };
