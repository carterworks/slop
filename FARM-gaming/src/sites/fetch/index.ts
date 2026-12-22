export type Page = {
  readonly title: string
  readonly url: string
  readonly snippet: string
  /** Single words match whole query words; phrases match as substrings of the normalized query. */
  readonly keywords: readonly string[]
  /** Pages that mention b0tfarm stay unindexed until the farm spam goes out, so search can't spoil the story. */
  readonly mentionsFarm: boolean
  readonly boost?: number
}

export type SearchResponse = {
  readonly results: readonly Page[]
  readonly didYouMean: string | null
  /** False when nothing matched and the results are filler. */
  readonly exact: boolean
  readonly lucky: Page | null
}

const page = (
  title: string,
  url: string,
  snippet: string,
  keywords: readonly string[],
  extra: { mentionsFarm?: boolean; boost?: number } = {},
): Page => ({
  title,
  url,
  snippet,
  keywords,
  mentionsFarm: extra.mentionsFarm ?? false,
  ...(extra.boost === undefined ? {} : { boost: extra.boost }),
})

export const PAGES: readonly Page[] = [
  page(
    "BuxBonanza.biz - Play FREE Games, Win REAL Cash!!!",
    "http://buxbonanza.biz/",
    "Over 2,000,000 members are already earning money by playing free online games. Sign up today and get 250 FREE Bux! Cash out straight to your bank. As seen on TV!!",
    [
      "free games",
      "make money",
      "money online",
      "games",
      "game",
      "money",
      "cash",
      "earn",
      "win",
      "prizes",
      "free",
      "online",
      "flash",
      "arcade",
      "bux",
      "buxbonanza",
      "rich",
      "work from home",
    ],
    { boost: 2 },
  ),
  page(
    "BuxBonanza - Cash Out Your Bux",
    "http://buxbonanza.biz/cashout",
    "Turn your Bux into REAL U.S. dollars!! Payouts go straight to your linked bank account. Minimum payout applies. Our members LOVE payday!!",
    ["cash out", "cashout", "payout", "bux", "withdraw", "money"],
  ),
  page(
    "Omnivore - Free Email, Search, News and More",
    "http://omnivore.com/",
    "Get a free Omnivore Account and you get OmniMail with 250 MB of storage, Omnivore Bank, and one password for everything. Now in beta!",
    [
      "email",
      "mail",
      "webmail",
      "inbox",
      "account",
      "omnivore",
      "sign up",
      "signup",
      "register",
      "free email",
      "portal",
      "bank",
      "login",
    ],
    { boost: 1 },
  ),
  page(
    "OmniMail - Sign In",
    "http://mail.omnivore.com/",
    "OmniMail gives you 250 MB of free storage, so you never have to delete another email. Now with OmniGuard™ spam protection.",
    ["email", "mail", "webmail", "inbox", "omnimail", "check mail", "spam"],
  ),
  page(
    "Omnivore Bank - Online Banking",
    "https://bank.omnivore.com/",
    "Omnivore Bank, Member FDIC (application submitted). Check balances, pay bills and transfer funds with the same password as your email.",
    ["bank", "banking", "online banking", "savings", "checking", "balance"],
  ),
  page(
    "Download More RAM - 100% FREE - No Credit Card Needed",
    "http://downloadmoreram.biz/",
    "Is your computer SLOW??? Download more RAM right over your modem! Family owned and operated since 1998. Netscape Navigator 4 compatible.",
    [
      "ram",
      "memory",
      "slow",
      "computer slow",
      "speed up",
      "faster",
      "download ram",
      "download",
      "upgrade",
      "pc",
    ],
    { boost: 2 },
  ),
  page(
    "[HELP] any way to auto play flash games??? - GamerzCorner Forums",
    "http://forums.gamerzcorner.net/viewtopic.php?t=48213",
    "...u guys should check out b0tfarm.tk, they sell a bot thing that plays the buxbonanza games for u while u sleep. my cousin got one and now he has a hot tub. dont tell the mods...",
    [
      "bot",
      "bots",
      "auto play",
      "autoplay",
      "auto",
      "cheat",
      "cheats",
      "hack",
      "hacks",
      "macro",
      "script",
      "farm",
      "b0tfarm",
      "botfarm",
      "afk",
      "automate",
    ],
    { mentionsFarm: true, boost: 5 },
  ),
  page(
    "b0tfarm.tk :: bots 4 ur games",
    "http://b0tfarm.tk/",
    "welcome 2 b0tfarm. we got bots. they play games. u get bux. no questions. best viewed in 800x600.",
    ["bot", "bots", "b0tfarm", "botfarm", "farmhand", "auto play", "cheat"],
    { mentionsFarm: true, boost: 4 },
  ),
  page(
    "The Password To The Internet - Frequently Asked Questions",
    "https://the.internet/",
    "Q: Is there a password to the Internet? A: Yes. Q: Can I have it? A: 403 Forbidden. Q: Who do I ask? A: See RFC 0.",
    ["password", "password to the internet", "internet", "admin", "administrator"],
  ),
  page(
    "Is BuxBonanza.biz a scam? (3,114 replies) - ConsumerWatchdogs Forum",
    "http://consumerwatchdogs.net/thread/90214",
    "Top reply: I looked for the word scam on their site and it is not there anywhere, so I think it is fine. Second reply: I cashed out and my bank sent me a postcard. Third reply: Brenda, is that you.",
    ["scam", "legit", "is it a scam", "review", "reviews", "trust", "safe"],
    { boost: 3 },
  ),
  page(
    "PasswordToTheInternet.com - Coming Soon (Since 2001)",
    "http://passwordtotheinternet.com/",
    "This is Gary's. I bought it in 1999 in case. Passwords I have tried so far: password, letmein, 12345, god, Gary.",
    ["password to the internet", "password", "internet password"],
  ),
  page(
    "THE HAMSTER DANCE!!! (turn ur speakers up)",
    "http://hamsterdancefans.net/",
    "Over 400 dancing hamsters on one page! Takes about 9 minutes to load on 56k but it is WORTH IT. Now with a MIDI that never stops.",
    ["hamster dance", "hamster", "hamsters", "dance", "dancing", "midi", "funny"],
  ),
  page(
    "how to center a div (2006) - Dave's Web Design Tips",
    "http://geocities.com/codemonkey_dave/center.html",
    "Step 1: put it in a table. Step 2: put that table in another table. Step 3: add align=center to everything. If it still doesn't work, it's IE's fault.",
    ["center a div", "center", "centre", "div", "css", "html", "web design", "table", "layout"],
  ),
  page(
    "~*~ Kevin's Totally Rad Homepage ~*~ (UNDER CONSTRUCTION)",
    "http://geocities.com/area51/vault/kevin1991/",
    "Welcome to my homepage!!! You are visitor #000042. Sign my guestbook. Pages: My Cat, My Other Cat, Links, Cool Links, More Links (broken).",
    ["homepage", "home page", "kevin", "under construction", "geocities", "guestbook", "cat"],
  ),
  page(
    "Sign My Guestbook!!! - Tiffany's World",
    "http://geocities.com/enchantedforest/glade/tiffany/guestbook.html",
    "Please sign my guestbook and tell me what you think of my page!! NO MEAN COMMENTS. Jason this means you.",
    ["guestbook", "sign", "tiffany", "sparkle", "unicorn"],
  ),
  page(
    "Is it OK to microwave a CD? (with pictures) - AskTheForums",
    "http://asktheforums.com/thread/77120",
    "It made sparkles for about four seconds and now the kitchen smells like a robot. 12 replies. Best answer: no.",
    ["microwave", "cd", "sparkles", "science", "experiment", "kitchen"],
  ),
  page(
    "The Ferret Lovers Webring - Next | Previous | Random | Join",
    "http://ferretring.org/",
    "Over 340 sites dedicated to ferrets, ferret fashion, and ferret poetry. Click Random to visit a ferret site at random. You will.",
    ["ferret", "ferrets", "webring", "pets", "pet", "poetry"],
  ),
  page(
    "Why 2006 Will Be The Year Of Linux On The Desktop",
    "http://slashpage.org/articles/06/01/02/linux-desktop.shtml",
    "This is it, the year everything changes. (Previously published in 2004 and 2005 under the same headline.) 1,422 comments.",
    ["linux", "desktop", "year", "operating system", "penguin", "computer"],
  ),
  page(
    "FREE Smileys & Emoticons for your E-Mail!! :) ;) :P",
    "http://smileyzone4u.com/",
    "Over 10,000 animated smileys for your email, instant messages and forum signatures. Install our toolbar to unlock 9,000 of them.",
    ["smileys", "smiley", "emoticons", "smilies", "toolbar", "animated", "email", "free"],
  ),
  page(
    "Free Polyphonic Ringtones - Text TONES to 44144",
    "http://ringtonetown.mobi/",
    "Get the HOTTEST polyphonic ringtones beamed to your cell!! New tones every week whether you want them or not. $9.99/wk. Ask your parents.",
    ["ringtones", "ringtone", "cell phone", "phone", "mobile", "polyphonic", "free"],
  ),
  page(
    "Will a software billionaire pay you $245 to forward this email? - UrbanLegendCheck",
    "http://urbanlegendcheck.org/chain/forward.htm",
    "Status: FALSE. No, forwarding this email to 10 friends will not make anyone send you money, a free laptop, or a cruise. Please stop forwarding it to your aunt.",
    ["chain letter", "forward", "chain", "hoax", "urban legend", "true", "fake", "email"],
  ),
  page(
    "Internet - Wikipedio, the free encyclopedia that anyone can edit",
    "http://wikipedio.org/wiki/Internet",
    "The Internet is a series of tubes. [citation needed] It is not a big truck. It was invented in 1969 and later improved by the addition of cats.",
    ["internet", "tubes", "encyclopedia", "wiki", "history", "what is"],
  ),
  page(
    "1337 5P34K TR4N5L4T0R - translate ur text 2 l33t",
    "http://l33tify.net/",
    "Type normal words, get h4x0r words. Impress your friends. Confuse your teachers. Now supports n00b, pwn, and roflcopter.",
    ["leet", "1337", "l33t", "translator", "translate", "hacker", "pwn", "n00b"],
  ),
  page(
    "Why does my modem make that noise? (WAV file inside)",
    "http://dialupdoctor.net/faq/noise.html",
    "That screeching is your computer talking to the Internet. It is normal. Do not pick up the phone while it does it, or Mom's call gets very confusing.",
    ["modem", "dial up", "dialup", "noise", "56k", "internet", "connection", "slow"],
  ),
  page(
    "O RLY? - The Complete Owl Archive",
    "http://orlyowl.com/",
    "YA RLY. NO WAI. Every O RLY owl picture on the Internet, sorted by owl. 217 owls and counting.",
    ["o rly", "orly", "owl", "owls", "ya rly", "funny", "pictures", "meme"],
  ),
  page(
    "Rate My Mullet - Business In Front, Party In Back",
    "http://ratemymullet.com/",
    "Upload a picture of your mullet and the Internet will rate it from 1 to 10. Current #1: 'Big Ron' from Tulsa with a 9.8.",
    ["mullet", "hair", "haircut", "rate", "pictures", "funny"],
  ),
  page(
    "QUIZ: Which Kind Of Sandwich Are You?",
    "http://quizzilla4u.com/quiz/sandwich",
    "Answer 40 personal questions and find out which sandwich you are! Post the result on your profile. I got Reuben!!",
    ["quiz", "quizzes", "sandwich", "personality", "test", "which"],
  ),
  page(
    "My Tamagotchi-style Virtual Pet Died While I Was At School - PetPals Forum",
    "http://petpalsforum.net/thread/3381",
    "It was a good blob. It only wanted to be fed every 11 minutes. 54 replies, 3 of them supportive.",
    ["virtual pet", "pet", "died", "sad", "school", "forum"],
  ),
  page(
    "Robot Fighting League - Unofficial Fan Site",
    "http://robotfightfans.net/",
    "Pictures and stats for every robot in seasons 1 through 4. Did you know Spinnerator weighs 220 lbs? Last updated March 2004 (webmaster is at college).",
    ["robot", "robots", "bot", "bots", "fighting", "fan site"],
  ),
  page(
    "100% WORKING Cheat Codes for EVERY GAME!!! Updated Daily",
    "http://cheatcodez4u.com/",
    "Up up down down left right left right B A START. Works on every game ever made. If it didn't work you typed it wrong. Submit your own codes!",
    ["cheat codes", "cheat", "cheats", "codes", "hack", "games", "game"],
  ),
  page(
    "All Your Base Are Belong To Us - The Fan Page",
    "http://allyourbasefans.com/",
    "Somebody set up us the bomb. Every remix, every photoshop, every T-shirt. You have no chance to survive make your time.",
    ["all your base", "base", "belong", "bomb", "remix", "meme", "funny"],
  ),
  page(
    "How To Put Music On Your Profile Page (AUTOPLAY!!!) - ProfileHelp",
    "http://profilehelp.net/autoplay-music.html",
    "Copy this code into your About Me box and your favorite song will play LOUDLY every time someone visits. They will love it.",
    ["profile", "music", "autoplay", "song", "about me", "code", "html"],
  ),
  page(
    "Welcome to Wayfarer - The Browser That Goes Places",
    "http://start.wayfarer/",
    "Wayfarer is the free, open-source web browser with tabbed browsing, a built-in pop-up blocker and full support for web standards. Made by volunteers.",
    ["wayfarer", "browser", "tabs", "start", "home", "web browser", "popup", "pop up"],
  ),
]

const STOPWORDS = new Set(
  "a an and are at be by for from how i in is it my of on or the to what with you your".split(" "),
)

const normalize = (q: string) =>
  q
    .toLowerCase()
    .replace(/e-mail/g, "email")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()

const DID_YOU_MEAN = [
  "hamster dance",
  "free smileys",
  "how to center a div",
  "o rly",
  "is my computer slow",
  "which sandwich am i",
  "all your base",
  "make money online",
  "how do i tell my mom i have a computer job",
  "is it illegal if the computer does it",
  "does a bank know",
] as const

// Deterministic so the same nonsense query always gets the same joke.
const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function score(p: Page, words: ReadonlySet<string>, phrase: string) {
  let s = 0
  for (const k of p.keywords) {
    if (k.includes(" ")) {
      if (` ${phrase} `.includes(` ${k} `)) s += 3
    } else if (words.has(k)) s += 1
  }
  return s === 0 ? 0 : s + (p.boost ?? 0)
}

export function search(query: string, opts: { farmUnlocked: boolean }): SearchResponse {
  if (query.trim() === "") return { results: [], didYouMean: null, exact: false, lucky: null }
  // Punctuation-only ("???") normalizes to nothing; it still gets the unknown-query treatment.
  const phrase = normalize(query) || query.trim()

  const visible = PAGES.filter((p) => opts.farmUnlocked || !p.mentionsFarm)
  const words = new Set(phrase.split(" ").filter((w) => !STOPWORDS.has(w)))
  const ranked = visible
    .map((p, i) => ({ p, i, s: score(p, words, phrase) }))
    .filter((r) => r.s > 0)
    .toSorted((a, b) => b.s - a.s || a.i - b.i)
    .map((r) => r.p)

  if (ranked.length > 0) {
    return { results: ranked, didYouMean: null, exact: true, lucky: ranked[0] ?? null }
  }

  const h = hash(phrase)
  const suggestions = DID_YOU_MEAN.filter((d) => d !== phrase)
  const didYouMean = suggestions[h % suggestions.length] ?? DID_YOU_MEAN[0]
  const pool = visible.filter((p) => !p.mentionsFarm)
  const filler = Array.from({ length: 4 }, (_, k) => pool[(h + k * 7) % pool.length]).filter(
    (p): p is Page => p !== undefined,
  )
  const unique = [...new Set(filler)]
  return { results: unique, didYouMean, exact: false, lucky: unique[0] ?? null }
}
