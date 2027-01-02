// The hermetic network test leaves a .env beside this command that sets this.
// A run gives a process only what the run itself names, so it is never set.
if (process.env.BLOSSM_FIXTURE_LEAK)
  throw new Error("A .env file reached the run.");

export default async ({ payload }) => ({
  events: [{ action: "chirp", payload, correctNumber: 0 }],
});
