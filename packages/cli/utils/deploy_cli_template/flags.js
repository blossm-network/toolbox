// The flags of `blossm <procedure> deploy`, and so of the `blossm deploy`,
// `blossm test` and `blossm lock` shortcuts, which read them before choosing a procedure.
export default (blossmConfig) => [
  {
    name: "unit-test",
    short: "t",
    type: Boolean,
    default: false,
  },
  {
    name: "env",
    type: String,
    short: "e",
    choices: ["production", "sandbox", "staging", "development", "all"],
    default: blossmConfig?.defaultEnv || "development",
  },
  {
    name: "dry-run",
    type: Boolean,
    short: "d",
    default: false,
  },
  // `blossm lock`: resolves the procedure's package-lock.json instead of deploying,
  // and with `--check` only says whether it is current.
  { name: "lock", type: Boolean, default: false },
  { name: "check", type: Boolean, default: false },
  // The account every gcloud of the deployment is run as: as
  // `blossm project check --account`.
  { name: "account", short: "a", type: String },
];
