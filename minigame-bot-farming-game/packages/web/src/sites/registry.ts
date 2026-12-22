import type { SiteDef, SiteId } from "../shell/types.ts"
import { site as autotap } from "./autotap/index.tsx"
import { site as autotapShop } from "./autotap-shop/index.tsx"
import { site as bank } from "./bank/index.tsx"
import { site as newtab } from "./newtab/index.tsx"
import { site as playcash } from "./playcash/index.tsx"
import { site as zoomail } from "./zoomail/index.tsx"

export const sites: Readonly<Record<SiteId, SiteDef>> = {
  newtab,
  zoomail,
  playcash,
  bank,
  "autotap-shop": autotapShop,
  autotap,
}
