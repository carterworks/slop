import type { GameId } from "../../api.ts"
import type { EmailDraft } from "./types.ts"

const paragraphs = (...lines: readonly string[]): string => lines.join("\n\n")
const money = (value: number): string => `$${value.toFixed(2)}`
const balance = (value: number): string => `$${value.toFixed(2)}`

const GAME_COPY: Readonly<
  Record<GameId, { readonly subject: string; readonly label: string; readonly pitch: string }>
> = {
  hop: {
    subject: "Hoppy Gap is waiting for you",
    label: "Play Hoppy Gap",
    pitch: "One button. One bird. One gap that is never where you left it.",
  },
  stack: {
    subject: "NEW GAME: Stackwise 🧱",
    label: "Play Stackwise",
    pitch: "Stack the blocks. Miss the block. Question the block. It's a tower game.",
  },
  lanes: {
    subject: "NEW GAME: Lane Panic — three lanes, zero mercy",
    label: "Play Lane Panic",
    pitch: "Swerve. Survive. Watch an ad. Swerve again. This is the whole game.",
  },
  catch: {
    subject: "NEW GAME: Coin Drizzle 💰",
    label: "Play Coin Drizzle",
    pitch: "Catch coins. Dodge bombs. The coins are worth points. The bombs are worth a new round.",
  },
}

export const zoomailWelcome = (address: string): EmailDraft => ({
  from: "ZooMail",
  fromAddress: "welcome@zoomail.net",
  subject: "Welcome to ZooMail",
  spam: false,
  links: [],
  body: paragraphs(
    `Hi ${address.split("@")[0] ?? "there"},`,
    "Your inbox is ready. It has unlimited storage, because storage is free and we are generous.",
    "To get you started, we have signed you up for a small number of newsletters. This is not something you agreed to.",
    "The ZooMail Team",
    'P.S. Your password is "password". Please do not change it. We will not.',
  ),
})

export const playcashSpam = (): EmailDraft => ({
  from: "PlayCash Rewards",
  fromAddress: "rewards@playcash.win",
  subject: "🎰 U have been SELECTED!!! Earn REAL MONEY playing games",
  spam: true,
  links: [{ label: "CLAIM MY $500 BONUS", target: "playcash" }],
  body: paragraphs(
    "CONGRATULATIONS!!! 🎉",
    "You have been hand-SELECTED (by a robot) to join PlayCash.win, the internet's #1 place to earn REAL CASH by playing FREE games.",
    "✅ $500 welcome bonus\n✅ NO credit card\n✅ Zero skills needed\n✅ Absolutely no consequences",
    "Hurry! This offer expires the moment you stop reading it.",
    "You are receiving this because you exist. Unsubscribe by replying STOP (it will not work).",
  ),
})

export const playcashWelcome = (address: string): EmailDraft => ({
  from: "PlayCash",
  fromAddress: "hello@playcash.win",
  subject: "Welcome to PlayCash! (You're basically rich already)",
  spam: false,
  links: [{ label: "Open the arcade", target: "playcash" }],
  body: paragraphs(
    `Hi ${address.split("@")[0] ?? "there"},`,
    "Your PlayCash account is live! You have already earned $0.00. Great things start small.",
    "Hoppy Gap is loaded and waiting. Tap. Die. Watch an ad. Repeat. The circle of life.",
    "Everything you earn lives in your PlayCash balance. To spend it in the real world you will need to cash out. That is a whole thing. We will email you.",
    "Play hard,\nThe PlayCash Team",
  ),
})

export const cashOutReady = (): EmailDraft => ({
  from: "PlayCash",
  fromAddress: "payments@playcash.win",
  subject: "💸 You can CASH OUT now",
  spam: false,
  links: [
    { label: "Cash out", target: "playcash", path: "/cashout" },
    { label: "Open Neighborly Bank", target: "bank" },
  ],
  body: paragraphs(
    "You have hit $2.00 in PlayCash. That is real money, in the sense that we say it is.",
    "Cash out any time. You will need a bank account, because we cannot exactly mail you a sack of coins.",
    "We recommend Neighborly Bank. They are old. They are insured. They are boring, and that is a compliment.",
  ),
})

export const bankWelcome = (accountNumber: string): EmailDraft => ({
  from: "Neighborly Bank",
  fromAddress: "no-reply@neighborly.bank",
  subject: "Your Neighborly Bank account is open",
  spam: false,
  links: [],
  body: paragraphs(
    "Dear Customer,",
    `Welcome to Neighborly Bank. Your new account number is ${accountNumber}.`,
    "Please keep this number private, except from anyone who asks for it, such as us, in emails, which are secure.",
    "Your account currently holds $0.00. This is normal and expected.",
    "For your security, please do not click links. Instead, click the links below.",
    "Sincerely,\nThe Neighborly Bank Security Team",
  ),
})

export const playcashReceipt = (requested: number, fee: number, net: number): EmailDraft => ({
  from: "PlayCash",
  fromAddress: "payments@playcash.win",
  subject: "💸 Cash out complete",
  spam: false,
  links: [{ label: "Check your balance", target: "playcash" }],
  body: paragraphs(
    `Your cash out of ${money(requested)} is complete.`,
    `We deducted a 5% processing fee (${money(fee)}). Processing fees pay for processing. Please do not ask what processing is.`,
    `${money(net)} is on its way to your bank. It should already be there, because time is fake here.`,
    "Thanks for playing,\nPlayCash",
  ),
})

export const bankDepositReceipt = (net: number, accountNumber: string): EmailDraft => ({
  from: "Neighborly Bank",
  fromAddress: "statements@neighborly.bank",
  subject: "Deposit posted to your account",
  spam: false,
  links: [{ label: "View account", target: "bank" }],
  body: paragraphs(
    "Dear Customer,",
    `A deposit of ${money(net)} has posted to account ${accountNumber.slice(-4).padStart(accountNumber.length, "•")}. The sender described this as "game winnings."`,
    "We have noted this. We note everything.",
    "Sincerely,\nNeighborly Bank",
  ),
})

export const growthhacks = (): EmailDraft => ({
  from: "braden",
  fromAddress: "growthhacks99@zoomail.net",
  subject: "tired of tapping? 😴 this extension changed my life",
  spam: false,
  links: [{ label: "autotap.onion", target: "autotap-shop" }],
  body: paragraphs(
    "hey.",
    "so i used to tap for a living. not a euphemism. actual tapping. playcash. hoppy gap. ads. the whole thing.",
    "then i found this extension. now my tabs work while i sleep. i have 4 tabs. one of them is a server now i think.",
    "it's free to try. weird site. weirder people. but it works.",
    "anyway. link below. tell them braden sent you (they won't care).",
    "braden\nsent from my phone",
  ),
})

export const autotapTips = (): EmailDraft => ({
  from: "AutoTap Vendor Support",
  fromAddress: "vendor@autotap.onion",
  subject: "Your instances are dumb. Fix that.",
  spam: false,
  links: [{ label: "Open the shop", target: "autotap-shop" }],
  body: paragraphs(
    "Welcome to AutoTap.",
    "Your instances can currently see nothing and do nothing. This is by design. We sell functions separately. It is called a business model.",
    "Start with Screen Peek. It gives every instance a blurry view of its game. Then Text Reader, so you can stop guessing. Motion Tracker and Human Mouse cost more and are worth it.",
    "Turbo Mode exists because heat is a social construct.",
    "— AutoTap Vendor Support (rating 3.8/5)",
  ),
})

export const gameLaunch = (game: GameId, siteBalance: number): EmailDraft => {
  const copy = GAME_COPY[game]
  const price = game === "stack" ? 25 : game === "lanes" ? 120 : 600
  return {
    from: "PlayCash",
    fromAddress: "games@playcash.win",
    subject: copy.subject,
    spam: false,
    links: [{ label: copy.label, target: "playcash", path: `/game/${game}` }],
    body: paragraphs(
      copy.pitch,
      `Available now for ${money(price)} of PlayCash. You currently have ${balance(siteBalance)}. That is not a coincidence.`,
      "New games pay more per ad. More ads is more money. We are all on the same journey here.",
    ),
  }
}

export const vipInvite = (level: "silver" | "gold", siteBalance: number): EmailDraft => {
  const silver = level === "silver"
  return {
    from: "PlayCash VIP",
    fromAddress: "vip@playcash.win",
    subject: silver ? "You're invited to VIP Silver" : "VIP Gold: for players we have stopped trusting entirely",
    spam: false,
    links: [{ label: "See VIP plans", target: "playcash", path: "/vip" }],
    body: paragraphs(
      "You have earned enough PlayCash to be interesting to us.",
      silver
        ? "VIP Silver pays 1.6x per ad. Fraud checks get 1.3x stricter, because we like you enough to watch you closely."
        : "VIP Gold pays 3x per ad and checks 1.7x harder. At this level we have your name, your address, and a small folder.",
      `Costs ${money(silver ? 250 : 4000)}, paid from your PlayCash balance (${balance(siteBalance)}). Which is where the money already is. Convenient.`,
    ),
  }
}

export const suspicionWarning = (deviceName: string, deviceId: string, level: number, risk: number): EmailDraft => ({
  from: "PlayCash Trust & Safety",
  fromAddress: "trust@playcash.win",
  subject: level === 60 ? "An observation about your activity" : "A follow-up about your activity",
  spam: false,
  links: [],
  body: paragraphs(
    "Hello,",
    level === 60
      ? `We noticed some unusual activity on one of your instances ("${deviceName}" / ${deviceId}).`
      : `We are following up on our previous note, which we assume you read in the spirit intended. "${deviceName}" / ${deviceId} is now at ${Math.round(risk)}% risk.`,
    level === 60
      ? "We are not accusing you of anything. We are simply documenting this email so that, later, we can say we sent it."
      : "At 100% the account is suspended. We thought you should hear it from us, rather than from the error page.",
    "Please continue as you were. We will be watching. Politely.",
    "Trust & Safety\nPlayCash",
  ),
})

export const suspensionNotice = (deviceName: string, deviceId: string): EmailDraft => ({
  from: "PlayCash Trust & Safety",
  fromAddress: "trust@playcash.win",
  subject: "Your PlayCash account has been suspended (politely)",
  spam: false,
  links: [{ label: "Identity options", target: "autotap-shop" }],
  body: paragraphs(
    "Hello,",
    `The PlayCash account used by "${deviceName}" (${deviceId}) has been suspended for invalid activity.`,
    "You may restore it with a new identity from our partner marketplace. We are not supposed to recommend that. We are doing it anyway, because we care about your business and also because we get a small cut.",
    "Sincerely,\nTrust & Safety\nPlayCash",
  ),
})

export const freshfaceSpam = (): EmailDraft => ({
  from: "FreshFace IDs",
  fromAddress: "deals@freshface.ids",
  subject: "🔥 FRESHFACE IDs — NEW IDENTITY, WHO DIS? 70% OFF",
  spam: true,
  links: [{ label: "GET A NEW IDENTITY", target: "autotap-shop" }],
  body: paragraphs(
    "LOCKED OUT? FLAGGED? BANNED? 🚫",
    "Relax. Identity is a renewable resource.",
    "FRESHFACE IDs: brand-new human identities for your automated instances. Perfect for when the old human gets suspicious.",
    "70% OFF your first burner identity — because we know you are in a hurry and not thinking clearly.",
    "FreshFace: people are infrastructure.",
  ),
})

export const bankDepositWarning = (lifetime: number): EmailDraft => ({
  from: "Neighborly Bank",
  fromAddress: "compliance@neighborly.bank",
  subject: "Unusual deposit activity on your account",
  spam: false,
  links: [{ label: "Review your account", target: "bank" }],
  body: paragraphs(
    "Dear Customer,",
    `We have observed a high volume of small deposits described as "game winnings." Total deposits now exceed ${money(lifetime)}.`,
    "While we do not judge, we do report. A representative will review your account at their earliest convenience, which is a phrase banks use to mean eventually, and not in your favour.",
    "For your security, please continue not reading this email.",
    "Sincerely,\nNeighborly Bank",
  ),
})

export const acquisitionOffer = (): EmailDraft => ({
  from: "Meridian Growth Partners",
  fromAddress: "ma@meridiangrowth.example",
  subject: "Regarding your automated audience business",
  spam: false,
  links: [],
  body: paragraphs(
    "Dear Founder,",
    'We have been following your "audience engagement" operation with great interest. Our analysts describe it as "technically a business" and "surprisingly compliant with our diligence checklist."',
    "We would like to acquire it. Terms: undisclosed. Synergies: unspecified. Vision: yours, but bigger and worse.",
    "Reply to this email to begin a process that will take nine months and end in a smaller version of this email.",
    "Warmly,\nMeridian Growth Partners",
  ),
})
