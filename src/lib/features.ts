import "server-only";

/**
 * Find Alternatives (spec 4.4) is taken out of the app for now (founder, 23 Dec 2026): he wants to bring it back
 * later as an update. Everything it needs is still here. While this is off, no screen offers it, its pages answer
 * "not found" and its actions do nothing. Products that were already accepted as alternatives stay what they are.
 * To bring it back, set the environment variable FIND_ALTERNATIVES to "on" (or make this `true`) and publish.
 */
export const FIND_ALTERNATIVES: boolean = process.env.FIND_ALTERNATIVES === "on";

/**
 * The later steps of a project (founder, 24 Dec 2026, "do it" to the simplification list): supplier quotes, order
 * tracking, documents and the inbox are built and stay in the code, but a studio's first weeks show only the board,
 * the client links and the list of agreed products. While this is off, the project's tabs and the left menu do not offer them;
 * their pages still open from links inside the app. To bring them back as an update, set LATER_STEPS to "on" and publish.
 */
export const LATER_STEPS: boolean = process.env.LATER_STEPS === "on";

/**
 * New studios (founder, 26 Dec 2026): "For the time being, do not let any company sign in apart from the ones already
 * signed in." While this is off, nobody can start a studio: the front door offers only signing in, /onboarding says so
 * and `createWorkspace` refuses. Studios that already exist sign in as always and can still add their own colleagues.
 * The one way in meanwhile is an invitation link the founder makes on his Platform page (src/lib/studio-invites.ts).
 * To open the door again, set the environment variable NEW_STUDIOS to "on" (or make this `true`) and publish.
 */
export const NEW_STUDIOS: boolean = process.env.NEW_STUDIOS === "on";

export const NEW_STUDIOS_CLOSED = "presents.design isn't taking new studios just now.";
