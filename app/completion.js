const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");
const { BUILTINS } = require("./constants");
const { longestCommonPrefix, getExecutablesFromPath } = require("./utils");

// Registered completion specifications: command -> { flag, value }
const completionSpecs = {};

// State for tracking tab presses
let lastLine = "";
let tabPressCount = 0;
let lastCompletions = [];

// Reset tab completion state (called on each new input line)
function resetCompletionState() {
  tabPressCount = 0;
  lastCompletions = [];
  lastLine = "";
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

// Handle multiple matches: bell on first press, list on subsequent presses
// candidates may be strings or { name, isDir } objects
function handleMultipleMatches(candidates, prefix, line) {
  const names = candidates.map(c => (typeof c === "string" ? c : c.name));
  const lcp = longestCommonPrefix(names);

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
    lastCompletions = candidates;
    lastLine = line;
    return [[], line];
  }

  // Show all matches, then re-display prompt with original line
  const displayStr = candidates
    .map(c => typeof c === "string" ? c : c.name + (c.isDir ? "/" : ""))
    .join("  ");
  process.stdout.write("\n" + displayStr + "\n$ " + line);
  lastCompletions = candidates;
  lastLine = line;
  return [[], line];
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
        return handleMultipleMatches(uniqueCandidates, prefix, line);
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
      return handleMultipleMatches(fileCompletions, prefix, line);
    }
  }

  // Get builtin completions
  const builtinCompletions = BUILTINS.filter(cmd => cmd.startsWith(line));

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

function isCompleteCommand(command) {
  return command === "complete" ||
    (command.startsWith("complete ") && !command.includes("|"));
}

// Handle the complete builtin
function completeCommand(args) {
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
}

module.exports = {
  completionSpecs,
  completer,
  resetCompletionState,
  isCompleteCommand,
  completeCommand
};
