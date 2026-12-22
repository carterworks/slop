import { emptyUpgrades, type UpgradeId } from "../../farm/catalog.ts"
import { useSiteMutation, useSiteQuery } from "../kit.ts"

export const HOST = "b0tfarm.tk"

export const useOwned = () =>
  useSiteQuery(HOST, "owned", (w) => ({
    upgrades: w.profile?.farm?.upgrades ?? emptyUpgrades(),
    installed: w.profile?.farm?.installed ?? false,
    balance: w.profile?.bank.balance ?? null,
  }))

export const useBuy = () =>
  useSiteMutation(HOST, "checkout", (upgrade: UpgradeId) => ({ type: "buyUpgrade", upgrade }))
