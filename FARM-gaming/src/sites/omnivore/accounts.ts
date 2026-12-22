import { useApp, useWorld } from "../../app/context.tsx"

/** Every Omnivore Account on this computer, plus switching between their saves. */
export function useAccounts() {
  const app = useApp()
  // The list lives beside the world; any switch or sign-up also changes the world.
  useWorld((w) => w)
  return {
    accounts: app.store.accounts(),
    switchTo: (username: string) => app.store.switchAccount(username),
    startNew: () => app.store.newAccount(),
  }
}
