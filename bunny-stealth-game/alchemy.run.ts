import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Stage from "alchemy/Stage";
import * as Effect from "effect/Effect";

export default Alchemy.Stack(
  "bunny-stealth-game",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const stage = yield* Stage.Stage;
    const worker = yield* Cloudflare.Worker("Worker", {
      name: stage === "prod" ? "bunny-stealth-game" : `bunny-stealth-game-${stage}`,
      assets: { directory: "./web" },
      compatibility: { date: "2026-12-01" },
      domain: stage === "prod" ? "bunny.carter.works" : undefined,
    });

    return { url: worker.url };
  }),
);
