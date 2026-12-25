/** In Acta's terminal: the names, apart from this one, that Acta set there for the network. */
export const ADDED_ENV = "ACTA_NETWORK_ENV";

/** Those names, and this one: what an Acta started from there must not take for the person's own. */
export const addedNames = (env: NodeJS.ProcessEnv): string[] =>
  env[ADDED_ENV] === undefined ? [] : [ADDED_ENV, ...env[ADDED_ENV].split(",")];
