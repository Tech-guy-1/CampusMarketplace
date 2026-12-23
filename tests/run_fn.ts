// TEST ONLY: start one Edge Function on the port named in PORT.
const port = Number(Deno.env.get("PORT"));
const real = Deno.serve;
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (handler: Deno.ServeHandler) => real({ port, onListen: () => console.log("ready") }, handler);
await import(Deno.args[0]);
