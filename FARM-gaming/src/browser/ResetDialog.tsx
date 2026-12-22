import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { useApp } from "../app/context.tsx"
import styles from "./Browser.module.css"

/** "Clear Private Data" wipes the save: the only way to start the game over. */
export function ResetDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const app = useApp()
  return (
    <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialogBackdrop className={styles.dialogBackdrop} />
      <AlertDialogContent className={styles.dialog}>
        <AlertDialogTitle className={styles.dialogTitle}>Clear Private Data</AlertDialogTitle>
        <AlertDialogDescription className={styles.dialogBody}>
          This erases everything: every Omnivore Account on this computer, every email, every bank
          balance, all your Bux, and FARMhand with all of its scripts. The Internet will forget you
          were ever here. This can't be undone.
        </AlertDialogDescription>
        <div className={styles.dialogActions}>
          <AlertDialogClose className={styles.dialogButton}>Cancel</AlertDialogClose>
          <AlertDialogClose
            className={styles.dialogButton}
            value="confirm"
            onClick={() => {
              app.store.reset()
              app.queryClient.clear()
            }}
          >
            Clear Now
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
