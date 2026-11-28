// Background job tracking
const jobs = {};

// Recycle job numbers: 1 if table is empty, else highest id + 1
function allocateJobId() {
  const existingIds = Object.keys(jobs).map(Number);
  return existingIds.length === 0 ? 1 : Math.max(...existingIds) + 1;
}

// Register a background job and print its launch info
function registerJob({ pid, command, child }) {
  const jobId = allocateJobId();
  jobs[jobId] = { id: jobId, pid, command, status: "Running", child, exitCode: null };
  console.log(`[${jobId}] ${pid}`);
  return jobId;
}

// Mark a job Done when its child exits
function trackJobExit(jobId, child, onDone) {
  child.on("exit", (code) => {
    if (jobs[jobId]) {
      jobs[jobId].status = "Done";
      jobs[jobId].exitCode = code;
    }
    if (onDone) onDone(code);
  });
  child.on("error", () => {
    if (jobs[jobId]) jobs[jobId].status = "Done";
  });
}

// Refresh statuses from child process state
function refreshJobStatuses(allJobs) {
  for (const job of allJobs) {
    if (job.status === "Running" && job.child &&
        (job.child.exitCode !== null || job.child.signalCode !== null)) {
      job.status = "Done";
    }
  }
}

// Reap completed background jobs: display Done entries once, then remove them
function reapCompletedJobs() {
  const allJobs = Object.values(jobs).sort((a, b) => a.id - b.id);
  refreshJobStatuses(allJobs);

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

// Jobs builtin - list jobs, reaping completed ones
function listJobs() {
  const allJobs = Object.values(jobs).sort((a, b) => a.id - b.id);
  refreshJobStatuses(allJobs);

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
}

module.exports = { jobs, allocateJobId, registerJob, trackJobExit, reapCompletedJobs, listJobs };
