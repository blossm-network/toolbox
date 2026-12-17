export default (line) => `🌸${line ? ` ${line}` : ""}`;

// How the CLI names one of its own commands in what it prints or writes:
// the project's own CLI, as the README types it.
export const runner = '"$(yarn --silent bin blossm)"';
