// The flags of `blossm <procedure> deploy`, and so of the `blossm deploy`
// and `blossm test` shortcuts, which read them before choosing a procedure.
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
  // The account every gcloud of the deployment is run as: as
  // `blossm project check --account`.
  { name: "account", short: "a", type: String },
];
