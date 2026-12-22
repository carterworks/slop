import type { MailParams } from "../world/types.ts"

export type StoryFlag =
  | "signedUp"
  | "buxSpamSent"
  | "joinedBux"
  | "firstCashout"
  | "farmSpamSent"
  | "boughtFarm"
  | "installedFarm"
  | "firstBotGame"
  | "captchaWarned"
  | "fraudWarned"
  | "vipInvited"
  | "won"
  | "brendaSuspects"
  | "momJob"
  | "kevinEscalates"
  | "forumFame"

export type Sender = { readonly name: string; readonly address: string }

/**
 * Mail bodies use a tiny markup so templates stay plain strings:
 * blank lines split paragraphs, and [text](http://host/path) makes a link
 * that opens in the simulated browser.
 */
export type MailTemplate = {
  readonly from: Sender
  readonly subject: (p: MailParams) => string
  readonly body: (p: MailParams) => string
  readonly folder: "inbox" | "spam"
}

const omnivore: Sender = { name: "The Omnivore Team", address: "welcome@omnivore.com" }
const bank: Sender = { name: "Omnivore Bank", address: "alerts@bank.omnivore.com" }
const bux: Sender = { name: "BuxBonanza Rewards", address: "rewards@buxbonanza.biz" }
const farm: Sender = { name: "b0tfarm", address: "noreply@b0tfarm.tk" }

const p = (params: MailParams, key: string) => String(params[key] ?? "")

export const MAIL_TEMPLATES = {
  welcome_omnivore: {
    from: omnivore,
    folder: "inbox",
    subject: (x) => `Welcome to Omnivore, ${p(x, "name")}!`,
    body: (x) => `Hi ${p(x, "name")},

Thanks for joining Omnivore. Your one Omnivore Account now works across all of our services, and we've set you up with the basics:

OmniMail, with 2,048 megabytes of free storage. That's enough space that you'll never need to delete an email again. (Please don't test this.)

An Omnivore Bank checking account with a complimentary debit card. We even put a little something in there to get you started.

You can manage everything from your [Omnivore Account](http://omnivore.com/account) page.

Happy browsing,
The Omnivore Team

Omnivore: we're hungry for your data.`,
  },
  welcome_bank: {
    from: bank,
    folder: "inbox",
    subject: () => "Your Omnivore Bank checking account is open",
    body: (x) => `Dear Valued Customer,

Your new Omnivore Bank Everyday Checking account (ending in ${p(x, "last4")}) is now open. As a welcome gift, we have deposited $1.00 into your account. Please do not spend it all in one place.

Your debit card is available immediately. You can view your balance, transactions, and card details any time at [bank.omnivore.com](http://bank.omnivore.com/).

Omnivore Bank will never ask for your password by email. Anyone who does is a crook.

Sincerely,
Gordon P. Halvorsen
Vice President, Customer Delight
Omnivore Bank, Member FDIC (Fictional Deposit Insurance Corporation)`,
  },
  spam_bux: {
    from: { name: "Brenda @ BuxBonanza", address: "brenda.k@buxbonanza.biz" },
    folder: "inbox",
    subject: () => "RE: RE: ur payment is waiting!!! ($$$ inside)",
    body: () => `hi!!!!

my name is Brenda and last month i made $4,381.22 just from PLAYING GAMES on my computer. no joke. my husband didnt believe me until he saw the bank statement LOL

the site is called BuxBonanza. u play fun free games, u get points (they call them Bux) and u cash the Bux out for REAL MONEY into your bank account. it takes like 2 minutes to sign up and you can use your omnivore account so u dont even need a new password

>>> [CLICK HERE to claim your FREE signup bonus](http://buxbonanza.biz/?ref=brenda4381) <<<

this is NOT a scam!!! (scams dont say that they are not scams)

talk soon,
Brenda

---
You are receiving this message because you are a valued internet user. To unsubscribe, reply with the word UNSUBSCRIBE in a language we do not speak.`,
  },
  spam_ram: {
    from: { name: "PC Speed Experts", address: "support@pc-speed-xperts.info" },
    folder: "spam",
    subject: () => "WARNING: your computer is running 37% SLOWER than normal",
    body: () => `ATTENTION COMPUTER OWNER,

Our scanners have detected that your computer is running SLOWER THAN NORMAL. This is usually caused by not having enough RAM.

Good news: you can now DOWNLOAD more RAM directly from the internet, for FREE, in under 10 seconds.

[Download more RAM now](http://downloadmoreram.biz/)

Do not ignore this message. Your computer is counting on you.`,
  },
  spam_duke: {
    from: { name: "Duke Reginald of Upper Gravlax", address: "duke.reginald@royal-gravlax.gov.zz" },
    folder: "spam",
    subject: () => "URGENT AND CONFIDENTIAL BUSINESS PROPOSAL",
    body: () => `DEAREST FRIEND,

I AM DUKE REGINALD THE FOURTH OF UPPER GRAVLAX, A SMALL BUT DIGNIFIED DUCHY THAT YOU HAVE PROBABLY NOT HEARD OF. DUE TO A REGRETTABLE MISUNDERSTANDING INVOLVING A GOAT, MY FAMILY FORTUNE OF $14,500,000 (FOURTEEN MILLION FIVE HUNDRED THOUSAND DOLLARS) IS CURRENTLY STUCK IN A BANK ACCOUNT THAT I CANNOT ACCESS.

I HAVE CHOSEN YOU, AT RANDOM, BECAUSE YOU SEEM TRUSTWORTHY. IF YOU SEND ME YOUR BANK ACCOUNT NUMBER, YOUR PASSWORD, AND A SMALL PROCESSING FEE OF $350, I WILL TRANSFER 30% OF THE FORTUNE TO YOU.

PLEASE KEEP THIS MATTER STRICTLY CONFIDENTIAL. I HAVE ONLY SENT IT TO YOU AND 40,000,000 OTHER PEOPLE.

YOURS IN FRIENDSHIP AND HASTE,
DUKE REGINALD IV`,
  },
  spam_duke_2: {
    from: { name: "Duke Reginald of Upper Gravlax", address: "duke.reginald@royal-gravlax.gov.zz" },
    folder: "spam",
    subject: () =>
      "RE: URGENT AND CONFIDENTIAL BUSINESS PROPOSAL (REVISED IN LIGHT OF YOUR BALANCE)",
    body: (x) => `DEAREST FRIEND,

I HAVE LEARNED THAT YOU NOW HOLD ${p(x, "balance")} IN YOUR OMNIVORE BANK ACCOUNT. I DID NOT LOOK. IT WAS SHOWN TO ME BY AN ADVERTISEMENT.

THIS CHANGES MY PROPOSAL. I NO LONGER REQUIRE YOUR BANK ACCOUNT NUMBER, ONLY THE LAST FOUR DIGITS OF IT, WHICH ARE ${p(x, "last4")}. THANK YOU FOR YOUR COOPERATION.

THE GOAT HAS BEEN RELEASED WITHOUT CHARGE.

YOURS IN FRIENDSHIP AND HASTE,
DUKE REGINALD IV`,
  },
  mom_fwd: {
    from: { name: "Mom", address: "lindasue1957@omnivore.com" },
    folder: "inbox",
    subject: () => "FW: FW: FW: FW: this is SO TRUE!!!!",
    body: () => `honey i thought you would like this one. call me sometime. are you eating

-----Original Message-----
> > > > THINGS YOU LEARN WHEN YOU GET OLDER
> > > > 1. the remote is never where you left it
> > > > 2. if you forward this to 10 people in 10 minutes something nice will happen to you
> > > > 3. if you dont forward it, well, we'll see
> > > > 4. bill gates is giving away $1,000 to everyone who forwards this (my neighbor got hers)

love mom

ps how do i make the letters smaller`,
  },
  bux_welcome: {
    from: bux,
    folder: "inbox",
    subject: (x) => `Welcome to BuxBonanza, ${p(x, "name")}!!! Your 250 Bux bonus is HERE`,
    body: () => `CONGRATULATIONS!!!

You are now an Official BuxBonanza Member. We've added 250 FREE BUX to your account just for signing up.

HOW IT WORKS:
Play any game in the [Game Zone](http://buxbonanza.biz/games). The better you score, the more Bux you earn. When you have 500 Bux or more, visit [Cash Out](http://buxbonanza.biz/cashout) to turn them into REAL DOLLARS in your bank account.

That's it. That's the whole thing. It's really that simple.

See you in the Game Zone!!!
The BuxBonanza Team

BuxBonanza.biz is not affiliated with any bank, government, or reputable organization.`,
  },
  bux_cashout: {
    from: bux,
    folder: "inbox",
    subject: (x) => `Cashout #${p(x, "n")} processed: ${p(x, "amount")} is on its way!!!`,
    body: (x) => `Great news!

Your cashout of ${p(x, "bux")} Bux has been processed and ${p(x, "amount")} has been sent to your linked Omnivore Bank account. (That's after our tiny 10% processing fee, which helps keep BuxBonanza FREE for everyone!)

Keep playing to keep earning!
The BuxBonanza Team`,
  },
  bank_deposit: {
    from: bank,
    folder: "inbox",
    subject: (x) => `Deposit alert: ${p(x, "amount")} received`,
    body: (x) => `Dear Valued Customer,

A deposit of ${p(x, "amount")} from ${p(x, "source")} has been posted to your checking account. Your available balance is now ${p(x, "balance")}.

[View your account](http://bank.omnivore.com/)

Sincerely,
Omnivore Bank Account Services`,
  },
  bank_purchase: {
    from: bank,
    folder: "inbox",
    subject: (x) => `Purchase alert: ${p(x, "amount")} at ${p(x, "merchant")}`,
    body: (x) => `Dear Valued Customer,

Your debit card was used for a purchase of ${p(x, "amount")} at ${p(x, "merchant")}. Your available balance is now ${p(x, "balance")}.

If you don't recognize this purchase, please call us at 1-800-OMNIVOR. Our phone lines are staffed Tuesdays from 2:00 to 2:15 PM.

Sincerely,
Omnivore Bank Account Services`,
  },
  spam_farm: {
    from: { name: "xX_n0b0dy_Xx", address: "n0b0dy@b0tfarm.tk" },
    folder: "inbox",
    subject: () => "tired of clicking?",
    body: () => `saw ur name on the buxbonanza leaderboard. not bad. for a human.

u know a computer could play those games for u right. while u sleep. while u play OTHER games. while u play games on 4 computers at once (u only have 1 computer but bear with me)

we make a browser extension called FARMhand. u give it a few rules, it plays for u, u get the bux. buxbonanza hates it. thats how u know its good

[http://b0tfarm.tk/](http://b0tfarm.tk/)

dont tell brenda

- n0b0dy`,
  },
  farm_receipt: {
    from: farm,
    folder: "inbox",
    subject: (x) => `ORDER #${p(x, "order")} CONFIRMED - ${p(x, "item")}`,
    body: (x) => `thx 4 ur order!!

ITEM: ${p(x, "item")}
PRICE: ${p(x, "amount")}
REFUNDS: no

${p(x, "note")}

[back to b0tfarm](http://b0tfarm.tk/shop)`,
  },
  farm_quickstart: {
    from: farm,
    folder: "inbox",
    subject: () => "FARMhand quickstart (READ THIS)",
    body: () => `ok ur installed. heres how it works

1. click the little tractor button in ur browser toolbar to open FARMhand
2. each bot slot plays one game over and over. pick the game
3. every game has RULES. WHEN something happens DO something. ur bot checks them top to bottom and does the first one that fits
4. hit START. bux go up. thats the whole business model

ur starter rules are BAD on purpose. open them (edit rules), tap a block to change it, drag the handles to change the order. hit TEST RUN to see ur new score, then SAVE. the grayed out blocks are in the Block Packs

more mods at [b0tfarm.tk/shop](http://b0tfarm.tk/shop)

- n0b0dy`,
  },
  bux_captcha: {
    from: { name: "BuxBonanza Trust & Safety", address: "safety@buxbonanza.biz" },
    folder: "inbox",
    subject: () => "Unusual activity on your BuxBonanza account",
    body: () => `Hello,

Our systems have noticed that you have been playing games very quickly, very well, and in several places at once. This is very impressive and also very suspicious.

To keep BuxBonanza fair for everyone, we will now occasionally ask you to prove you are human. Until you pass the check, your games will not earn Bux.

[Verify that you are human](http://buxbonanza.biz/verify)

BuxBonanza Trust & Safety (Kevin)`,
  },
  bank_fraud: {
    from: { name: "Omnivore Bank Fraud Prevention", address: "fraud@bank.omnivore.com" },
    folder: "inbox",
    subject: () => "Are these transactions yours?",
    body: (x) => `Dear Valued Customer,

Our automated systems have flagged recent activity on your account: ${p(x, "count")} deposits from BUXBONANZA PAYOUTS LLC and several purchases from a merchant listed only as "B0TFARM DIGITAL GOODS (TOKELAU)".

After careful review, a member of our team has decided this is fine. He has been with Omnivore Bank since Tuesday.

No action is required. Please continue to enjoy Omnivore Bank.

Sincerely,
Omnivore Bank Fraud Prevention`,
  },
  farm_vip: {
    from: { name: "xX_n0b0dy_Xx", address: "n0b0dy@b0tfarm.tk" },
    folder: "inbox",
    subject: () => "u made the list",
    body: () => `ok ur making real money now. respect

theres a VIP section on b0tfarm u couldnt see before. theres something in there i only sell to people who can afford it. one copy. the real deal. the password to the whole internet

dont ask how i got it

[b0tfarm.tk/vip](http://b0tfarm.tk/vip)

- n0b0dy`,
  },
  brenda_suspects: {
    from: { name: "Brenda @ BuxBonanza", address: "brenda.k@buxbonanza.biz" },
    folder: "inbox",
    subject: () => "r u using a BOT???",
    body: () => `ok so kevin from trust & safety told me some accounts are playing games "inhumanly well" and i saw ur name on the list. ur name was ABOVE mine.

if ur using a bot u have to tell me which one. not because i would report u. because i want one

i have a lot of bills. my husband still doesnt believe me

brenda

ps this is not a scam`,
  },
  omnivore_friends: {
    from: omnivore,
    folder: "inbox",
    subject: () => "You and BuxBonanza.biz are now friends",
    body: (x) => `Hi ${p(x, "name")},

Because your Omnivore Account works everywhere, BuxBonanza.biz was able to learn your name, your birthday and the subject lines of your last forty messages without asking you to type any of it. We think this is what friendship on the web should feel like.

Your new friends at BuxBonanza have also been told how long you hesitated before clicking Join. They were very encouraged.

Sharing is the secret ingredient in every good meal.
The Omnivore Team`,
  },
  mom_won: {
    from: { name: "Mom", address: "lindasue1957@omnivore.com" },
    folder: "inbox",
    subject: () => "your cousin says you are on the internet",
    body: () => `honey your cousin Denise says you are the administrator of the whole internet. she saw it somewhere. is that a real job. is it the same one as the computer job

i told your aunt Carol it is a very big internet and someone has to do it

also the letters are smaller now. did you do that. i cant read them. please put them back

are you eating
love mom

ps the forwards still work`,
  },
  mom_job: {
    from: { name: "Mom", address: "lindasue1957@omnivore.com" },
    folder: "inbox",
    subject: () => "your computer job",
    body: () => `honey your aunt Carol says you have a "computer job" now where the computer does the job for you. is that a real job. do they have dental

i told her you work in the INTERNET INDUSTRY which i think is true

are you eating. call me

love mom

ps i still cant make the letters smaller`,
  },
  kevin_escalates: {
    from: { name: "BuxBonanza Trust & Safety", address: "safety@buxbonanza.biz" },
    folder: "inbox",
    subject: () => "Re: Unusual activity on your BuxBonanza account (2nd notice)",
    body: () => `Hello again,

This is Kevin from Trust & Safety. Our systems show your account has now played more games than our three most active members combined. One of those members is a cat.

I have escalated your account to my manager. My manager is also Kevin. We will be in touch.

In the meantime, please continue to prove you are human when asked. You've been very good at it, which is honestly the most suspicious part.

BuxBonanza Trust & Safety (Kevin)`,
  },
  forum_fame: {
    from: { name: "xX_n0b0dy_Xx", address: "n0b0dy@b0tfarm.tk" },
    folder: "inbox",
    subject: () => "ur famous on the forum",
    body: () => `someone posted ur bux/min numbers on the b0tfarm forum and now 40 people want ur rules. dont give them out. rules are like recipes. or passwords. or recipes for passwords

if u havent yet: TurboClock is the best money u will spend. bots dont get tired and neither do fast bots

[b0tfarm.tk/shop](http://b0tfarm.tk/shop)

- n0b0dy`,
  },
  won: {
    from: { name: "root", address: "root@the.internet" },
    folder: "inbox",
    subject: () => "Welcome, Administrator",
    body: (x) => `Administrator ${p(x, "name")},

Your credentials have been accepted. You are now the administrator of the Internet.

Please be gentle with it. It's older than it looks, and most of it is held together with tape and forwarded emails.

[Open the admin console](http://the.internet/)

- root`,
  },
} as const satisfies Record<string, MailTemplate>

export type MailTemplateId = keyof typeof MAIL_TEMPLATES

export function renderMail(id: MailTemplateId, params: MailParams) {
  const t: MailTemplate = MAIL_TEMPLATES[id]
  return { from: t.from, subject: t.subject(params), body: t.body(params) }
}
