/**
 * The platform's fetch, safe to keep on an object. Cloudflare Workers throws "Illegal invocation" when
 * the built-in is called as a method (this.fetchFn(...)), so adapters default to this wrapper instead.
 */
export const platformFetch = ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)) as typeof fetch;
