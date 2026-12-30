/** Loading the page again, in one place so that the tests can stand in for it (jsdom cannot do it). */
export const page = { reload: () => window.location.reload() }
