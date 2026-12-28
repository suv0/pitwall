// The one list of Pitwall's lanes and switches. Server, page, demo and scripts read it here and never write their own.
export const LANES = [
  { key: "reviews", name: "Review", about: "Reviews everyone's code." },
  { key: "builder", name: "Builder", about: "Builds your issues." },
  { key: "prs", name: "My PRs", about: "Takes your open pull requests to the merge." },
];
export const SERVICES = [
  { key: "base", name: "Review base" },
  { key: "docker", name: "Docker" },
];
export const LANE_KEYS = LANES.map((l) => l.key);
export const SWITCHES = [...LANE_KEYS, ...SERVICES.map((s) => s.key)];
export const STOPPABLE = SWITCHES.filter((k) => k !== "docker");

const STATES = ["on", "paused", "stopped"];

// My PRs has its own switch. A control file from before the switch existed follows the builder, so an update
// never starts work on a computer where the builder was off. An unknown value counts as paused.
export function prsState(control) {
  if (!control || typeof control !== "object") return "paused";
  const part = control.prs ?? control.builder;
  if (!part) return "paused";
  return STATES.includes(part.state) ? part.state : "paused";
}
export const prsOn = (control) => prsState(control) === "on";

// What one pass of the builder's loop may do. PR work and new builds are decided apart from each other.
export function workAllowed(control, { builderMode = "off" } = {}) {
  const prs = prsOn(control), builds = builderMode !== "off" && control?.builder?.state !== "stopped";
  return { prs, builds, any: prs || builds };
}
