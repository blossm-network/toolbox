// A flag a command does not have, named alone: what was typed after it can
// be an address. The words are arg's, which refuses one for every command
// read through normalize-cli, so a command with a parser of its own refuses
// one the same way.
export class UnknownFlag extends Error {
  constructor(flag) {
    super(`unknown or unexpected option: ${flag}`);
  }
}
