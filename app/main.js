// Create readline interface
const readline = require("readline");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn, spawnSync } = require("child_process");

// Builtin commands for completion
const builtins = ["echo", "exit", "type", "pwd", "cd", "complete", "jobs", "history", "declare"];

// State for tracking tab presses
let lastLine = "";
let tabPressCount = 0;
let lastCompletions = [];

// Registered completion specifications: command -> { flag, value }
const completionSpecs = {};

// Background job tracking
const jobs = {};

// Command history
const commandHistory = [];
let historyAppendedCount = 0;

// Shell variables
const shellVariables = {};

// Load history from HISTFILE on startup
if (process.env.HISTFILE) {
  try {
    fs.readFileSync(process.env.HISTFILE, "utf8")
      .split(/\r?\n/)
      .filter(line => line.length > 0)
      .forEach(line => commandHistory.push(line));
    historyAppendedCount = commandHistory.length;
  } catch (e) {}
}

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

// Get files matching a prefix, supporting nested paths (e.g. "path/to/f")
// Returns array of { name, isDir } where name includes the directory portion
function getFileCompletions(prefix) {
  // Split at the last '/' into directory path and filename prefix
  const lastSlashIndex = prefix.lastIndexOf("/");
  const dirPath = lastSlashIndex === -1 ? "." : prefix.slice(0, lastSlashIndex);
  const namePrefix = lastSlashIndex === -1 ? prefix : prefix.slice(lastSlashIndex + 1);
  const dirPrefix = lastSlashIndex === -1 ? "" : prefix.slice(0, lastSlashIndex + 1);
  const resolvedDir = path.resolve(process.cwd(), dirPath);

  try {
    return fs.readdirSync(resolvedDir)
      .filter(file => file.startsWith(namePrefix))
      .sort()
      .map(file => {
        let isDir = false;
        try {
          isDir = fs.statSync(path.join(resolvedDir, file)).isDirectory();
        } catch (e) {}
        return { name: dirPrefix + file, isDir };
      });
  } catch (e) {
    return [];
  }
}

// Expand $VAR references in argument lists using shellVariables
function expandVariables(args) {
  return args.map(arg =>
    arg.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, braced, plain) => {
      const name = braced !== undefined ? braced : plain;
      return shellVariables[name] !== undefined ? shellVariables[name] : "";
    })
  ).filter(arg => arg !== "");
}

// Produce output for a builtin command running inside a pipeline
function builtinPipelineOutput(cmd, args) {
  switch (cmd) {
    case "echo":
      return args.join(" ") + "\n";
    case "pwd":
      return process.cwd() + "\n";
    case "type": {
      const arg = args[0] || "";
      if (builtins.includes(arg)) return `${arg} is a shell builtin\n`;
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

// Run a registered completer script and return its stdout lines
function runCompleterScript(scriptPath, args, line) {
  const env = {
    ...process.env,
    COMP_LINE: line,
    COMP_POINT: String(Buffer.byteLength(line, "utf8"))
  };
  let result = spawnSync(scriptPath, args, { encoding: "utf8", env });
  if (result.error) {
    // Fall back to running via sh if direct execution fails
    result = spawnSync("sh", [scriptPath, ...args], { encoding: "utf8", env });
  }
  if (result.error || result.status !== 0) return [];
  return result.stdout.split(/\r?\n/).filter(line => line.length > 0);
}

// Completer function for tab completion
function completer(line) {
  // Reset tab press count if line changed
  if (line !== lastLine) {
    tabPressCount = 0;
    lastCompletions = [];
  }

  // If the line contains a space, complete the last word
  const lastSpaceIndex = line.lastIndexOf(" ");
  if (lastSpaceIndex !== -1) {
    const prefix = line.slice(lastSpaceIndex + 1);

    // If a completer script is registered for the command, use its output
    const commandName = line.slice(0, lastSpaceIndex).trim().split(/\s+/)[0];
    const spec = completionSpecs[commandName];
    if (spec && spec.flag === "-C") {
      // argv[1]=command, argv[2]=word being completed, argv[3]=previous word
      const beforePrefix = line.slice(0, lastSpaceIndex).trim().split(/\s+/).filter(w => w.length > 0);
      const prevWord = beforePrefix.length > 0 ? beforePrefix[beforePrefix.length - 1] : "";
      const candidates = runCompleterScript(spec.value, [commandName, prefix, prevWord], line)
        .filter(candidate => candidate.startsWith(prefix));
      const uniqueCandidates = [...new Set(candidates)].sort();

      if (uniqueCandidates.length === 1) {
        tabPressCount = 0;
        lastCompletions = [];
        lastLine = line;
        return [[uniqueCandidates[0] + " "], prefix];
      } else if (uniqueCandidates.length > 1) {
        const lcp = longestCommonPrefix(uniqueCandidates);
        if (lcp.length > prefix.length) {
          tabPressCount = 0;
          lastCompletions = [];
          lastLine = line;
          return [[lcp], prefix];
        }
        tabPressCount++;
        if (tabPressCount === 1) {
          process.stdout.write("\x07");
          lastCompletions = uniqueCandidates;
          lastLine = line;
          return [[], line];
        } else {
          process.stdout.write("\n" + uniqueCandidates.join("  ") + "\n$ " + line);
          lastCompletions = uniqueCandidates;
          lastLine = line;
          return [[], line];
        }
      }

      process.stdout.write("\x07");
      tabPressCount = 0;
      lastCompletions = [];
      lastLine = line;
      return [[], line];
    }

    const fileCompletions = getFileCompletions(prefix);

    if (fileCompletions.length === 0) {
      process.stdout.write("\x07");
      tabPressCount = 0;
      lastCompletions = [];
      lastLine = line;
      return [[], line];
    } else if (fileCompletions.length === 1) {
      // Single match - directories get trailing '/', files get trailing space
      const match = fileCompletions[0];
      const suffix = match.isDir ? "/" : " ";
      tabPressCount = 0;
      lastCompletions = [];
      lastLine = line;
      return [[match.name + suffix], prefix];
    } else {
      // Multiple matches - first try to extend to the longest common prefix
      const lcp = longestCommonPrefix(fileCompletions.map(m => m.name));

      if (lcp.length > prefix.length) {
        // LCP extends the input - complete to it (no trailing space or slash)
        tabPressCount = 0;
        lastCompletions = [];
        lastLine = line;
        return [[lcp], prefix];
      }

      // LCP doesn't extend the input - bell on first press, list on subsequent
      tabPressCount++;

      if (tabPressCount === 1) {
        process.stdout.write("\x07");
        lastCompletions = fileCompletions;
        lastLine = line;
        return [[], line];
      } else {
        // Show all matches: directories with trailing /, separated by two spaces
        const displayNames = fileCompletions
          .map(m => m.name + (m.isDir ? "/" : ""))
          .join("  ");
        process.stdout.write("\n" + displayNames + "\n$ " + line);
        lastCompletions = fileCompletions;
        lastLine = line;
        return [[], line];
      }
    }
  }

  // Get builtin completions
  const builtinCompletions = builtins.filter(cmd => cmd.startsWith(line));

  // Get executable completions from PATH
  const executables = getExecutablesFromPath();
  const executableCompletions = executables.filter(cmd => cmd.startsWith(line));

  // Combine both lists, dedupe, and sort alphabetically
  const allCompletions = [...new Set([...builtinCompletions, ...executableCompletions])].sort();

  let result;

  if (allCompletions.length === 0) {
    // No matches - ring bell and leave input unchanged
    process.stdout.write("\x07");
    tabPressCount = 0;
    lastCompletions = [];
    result = [[], line];
  } else if (allCompletions.length === 1) {
    // Single completion - complete it with trailing space
    tabPressCount = 0;
    lastCompletions = [];
    result = [[allCompletions[0] + " "], line];
  } else {
    // Multiple completions - try to extend to the longest common prefix
    const lcp = longestCommonPrefix(allCompletions);

    if (lcp.length > line.length) {
      // LCP extends the line - complete to it (no trailing space yet)
      tabPressCount = 0;
      lastCompletions = [];
      result = [[lcp], line];
    } else {
      // LCP doesn't extend the line - bell on first press, list on second
      tabPressCount++;

      if (tabPressCount === 1) {
        // First tab press - ring bell
        process.stdout.write("\x07");
        lastCompletions = allCompletions;
        result = [[], line];
      } else {
        // Second or subsequent tab press - show all completions
        lastCompletions = allCompletions;
        const completionsStr = allCompletions.join("  ");
        // Print completions, then re-display prompt with original line
        process.stdout.write("\n" + completionsStr + "\n$ " + line);
        result = [[], line];
      }
    }
  }

  lastLine = line;
  return result;
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: "$ ",
  completer: completer
});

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

// Reap completed background jobs: display Done entries once, then remove them
function reapCompletedJobs() {
  const allJobs = Object.values(jobs).sort((a, b) => a.id - b.id);

  // Refresh statuses from child process state
  for (const job of allJobs) {
    if (job.status === "Running" && job.child &&
        (job.child.exitCode !== null || job.child.signalCode !== null)) {
      job.status = "Done";
    }
  }

  const doneJobs = allJobs.filter(job => job.status === "Done");
  if (doneJobs.length === 0) return;

  // Display Done entries with markers computed across all jobs
  allJobs.forEach((job, index) => {
    if (job.status !== "Done") return;
    let marker = " ";
    if (index === allJobs.length - 1) marker = "+";
    else if (index === allJobs.length - 2) marker = "-";
    console.log(`[${job.id}]${marker}  ${"Done".padEnd(24)}${job.command}`);
  });

  // Remove completed jobs from the table
  for (const job of doneJobs) {
    delete jobs[job.id];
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
  tabPressCount = 0;
  lastCompletions = [];
  lastLine = "";

  // Check for trailing & (background execution)
  let isBackground = false;
  if (/(^|\s)&\s*$/.test(command)) {
    isBackground = true;
    command = command.replace(/\s*&\s*$/, "").trim();
  }

  // Record command in history
  if (command.length > 0) {
    commandHistory.push(command);
  }

  // Exit builtin
  if (command === "exit") {
    rl.close();
    return;
  }

  // Echo builtin
  else if (command.startsWith("echo ") && !command.includes("|")) {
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
    showPrompt();
  }

  // Type builtin
  else if (command.startsWith("type ") && !command.includes("|")) {
    const arg = expandVariables([command.slice(5)])[0];

    // Check if builtin
    if (["echo", "exit", "type", "pwd", "cd", "complete", "jobs", "history", "declare"].includes(arg)) {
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
    showPrompt();
  }

  // Pwd builtin
  else if (command === "pwd") {
    console.log(process.cwd());
    showPrompt();
  }

  // Cd builtin
  else if (command.startsWith("cd ") && !command.includes("|")) {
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
    showPrompt();
  }

  // Declare builtin - create/inspect shell variables
  else if (command === "declare" || command.startsWith("declare ")) {
    const args = parseCommand(command.slice(8).trim());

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
    showPrompt();
  }

  // History builtin - list previously executed commands
  else if (command === "history" || /^history \d+$/.test(command) || command.startsWith("history -r ") || command.startsWith("history -w ") || command.startsWith("history -a ")) {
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
      showPrompt();
      return;
    }

    if (command.startsWith("history -w ")) {
      // Write all history entries to a file
      const filePath = command.slice(11).trim();
      try {
        fs.writeFileSync(filePath, commandHistory.join("\n") + "\n");
        historyAppendedCount = commandHistory.length;
      } catch (e) {}
      showPrompt();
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
      showPrompt();
      return;
    }

    const limit = command === "history" ? commandHistory.length : parseInt(command.split(" ")[1], 10);
    const start = Math.max(0, commandHistory.length - limit);
    commandHistory.slice(start).forEach((cmd, index) => {
      console.log(`${String(start + index + 1).padStart(5)}  ${cmd}`);
    });
    showPrompt();
  }

  // Jobs builtin - list jobs, reaping completed ones
  else if (command === "jobs") {
    const allJobs = Object.values(jobs).sort((a, b) => a.id - b.id);

    // Refresh statuses from child process state
    for (const job of allJobs) {
      if (job.status === "Running" && job.child &&
          (job.child.exitCode !== null || job.child.signalCode !== null)) {
        job.status = "Done";
      }
    }

    // Show running jobs and Done jobs not yet displayed, then remove Done jobs
    const jobsToShow = allJobs.filter(job => job.status === "Running" || job.status === "Done");

    jobsToShow.forEach((job, index) => {
      // Most recent job gets '+', second most recent gets '-', others get ' '
      let marker = " ";
      if (index === jobsToShow.length - 1) marker = "+";
      else if (index === jobsToShow.length - 2) marker = "-";
      const suffix = job.status === "Running" ? " &" : "";
      console.log(`[${job.id}]${marker}  ${job.status.padEnd(24)}${job.command}${suffix}`);
    });

    // Remove completed jobs from the table
    for (const job of allJobs) {
      if (job.status === "Done") delete jobs[job.id];
    }
    showPrompt();
  }

  // Complete builtin
  else if ((command === "complete" || command.startsWith("complete ")) && !command.includes("|")) {
    const args = parseCommand(command.slice(8).trim());

    if (args[0] === "-C" && args[1] && args[2]) {
      // Register a completer script for a command
      completionSpecs[args[2]] = { flag: "-C", value: args[1] };
    } else if (args[0] === "-r" && args[1]) {
      // Unregister any completion for a command
      delete completionSpecs[args[1]];
    } else if (args[0] === "-p" && args[1]) {
      const spec = completionSpecs[args[1]];
      if (spec) {
        console.log(`complete ${spec.flag} '${spec.value}' ${args[1]}`);
      } else {
        console.log(`complete: ${args[1]}: no completion specification`);
      }
    }
    showPrompt();
  }

  // Pipeline (external commands joined by |)
  else if (command.includes("|")) {
    const stages = command.split("|")
      .map(s => expandVariables(parseCommand(s.trim())))
      .filter(a => a.length > 0);

    const missingStage = stages.find(a => !builtins.includes(a[0]) && !findExecutable(a[0]));
    if (stages.length === 0 || missingStage) {
      console.log(`${missingStage ? missingStage[0] : command}: command not found`);
      showPrompt();
    } else {
      // Execute each stage; builtins run in-process, externals are spawned
      const externalChildren = [];
      let prevStream = null;
      let pendingInput = null;

      stages.forEach((args, i) => {
        const isFirst = i === 0;
        const isLast = i === stages.length - 1;
        const cmd = args[0];
        const nextIsBuiltin = i + 1 < stages.length && builtins.includes(stages[i + 1][0]);

        if (builtins.includes(cmd)) {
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
        // Recycle job numbers: 1 if table is empty, else highest id + 1
        const existingIds = Object.keys(jobs).map(Number);
        const jobId = existingIds.length === 0 ? 1 : Math.max(...existingIds) + 1;
        const jobChild = externalChildren[externalChildren.length - 1] || { exitCode: 0, signalCode: null };
        jobs[jobId] = { id: jobId, pid: externalChildren.length > 0 ? externalChildren[0].pid : process.pid, command: command, status: "Running", child: jobChild, exitCode: null };
        console.log(`[${jobId}] ${jobs[jobId].pid}`);
        jobChild.on("exit", (code) => {
          if (jobs[jobId]) {
            jobs[jobId].status = "Done";
            jobs[jobId].exitCode = code;
          }
        });
        jobChild.on("error", () => {
          if (jobs[jobId]) jobs[jobId].status = "Done";
        });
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
  }

  // External command
  else {
    const { args: rawArgs, outputFile, errorFile, appendOutput, appendError } = parseCommandWithRedirect(command);
    const args = expandVariables(rawArgs);
    const cmd = args[0];
    const cmdArgs = args.slice(1);

    const fullPath = findExecutable(cmd);
    if (fullPath) {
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
        // Recycle job numbers: 1 if table is empty, else highest id + 1
        const existingIds = Object.keys(jobs).map(Number);
        const jobId = existingIds.length === 0 ? 1 : Math.max(...existingIds) + 1;
        jobs[jobId] = { id: jobId, pid: child.pid, command: command, status: "Running", child: child, exitCode: null };
        console.log(`[${jobId}] ${child.pid}`);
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
    } else {
      console.log(`${command}: command not found`);
      showPrompt();
    }
  }
});