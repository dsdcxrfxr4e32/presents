import "server-only";

/**
 * Find Alternatives (spec 4.4) is taken out of the app for now (founder, 23 Dec 2026): he wants to bring it back
 * later as an update. Everything it needs is still here. While this is off, no screen offers it, its pages answer
 * "not found" and its actions do nothing. Products that were already accepted as alternatives stay what they are.
 * To bring it back, set the environment variable FIND_ALTERNATIVES to "on" (or make this `true`) and publish.
 */
export const FIND_ALTERNATIVES: boolean = process.env.FIND_ALTERNATIVES === "on";
