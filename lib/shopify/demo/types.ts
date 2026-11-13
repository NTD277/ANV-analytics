/** A demo handler returns the `data` object for one named GraphQL operation. */
export type DemoHandler = (variables: Record<string, unknown>, query: string) => unknown;
export type DemoHandlers = Record<string, DemoHandler>;
