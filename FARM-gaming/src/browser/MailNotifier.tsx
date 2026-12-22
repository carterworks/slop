import {
  createToaster,
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast"
import { useEffect, useState } from "react"
import { useApp, useDispatch } from "../app/context.tsx"
import { renderMail } from "../story/mails.ts"
import styles from "./MailNotifier.module.css"

/**
 * The OmniMail notifier: a little "You've got mail" popup in the corner when
 * a message lands in the inbox, like the IM-style alerts of the era.
 */
export function MailNotifier(props: { panelOpen?: boolean }) {
  const app = useApp()
  const dispatch = useDispatch()
  const [toaster] = useState(() => createToaster())

  useEffect(() => {
    const unsubscribe = app.store.subscribe((_w, events) => {
      for (const e of events) {
        if (e.type !== "mailArrived" || e.mail.folder !== "inbox") continue
        // A toast over a running minigame costs the player points; the mail waits in the inbox.
        if (document.querySelector("[data-playing]")?.checkVisibility()) continue
        const m = renderMail(e.mail.template, e.mail.params)
        toaster(m.subject, {
          description: `From: ${m.from.name}`,
          duration: 5000,
          action: {
            label: "Read",
            onAction: () => {
              dispatch({
                type: "browser",
                command: { type: "openTab", url: `http://mail.omnivore.com/message/${e.mail.id}` },
              })
            },
          },
        })
      }
    })
    return () => {
      unsubscribe()
      toaster.dismiss()
    }
  }, [app, dispatch, toaster])

  return (
    <ToastRegion
      toaster={toaster}
      side="bottom"
      // FARMhand's panel lives on the right; a toast over it would cover its buttons.
      align={props.panelOpen ? "start" : "end"}
      maxVisible={1}
      className={styles.region}
    >
      {() => (
        <Toast className={styles.toast}>
          <div className={styles.head}>
            <span className={styles.envelope} aria-hidden />
            OmniMail Notifier
            <ToastClose className={styles.close} aria-label="Close notification">
              x
            </ToastClose>
          </div>
          <div className={styles.body}>
            <ToastTitle className={styles.title} />
            <ToastDescription className={styles.from} />
            <ToastAction className={styles.action} />
          </div>
        </Toast>
      )}
    </ToastRegion>
  )
}
