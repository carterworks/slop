import { programText } from "../../games/blocks.ts"
import { GAME_IDS, gameById } from "../../games/registry.ts"
import { OFF_TOPIC } from "./offtopic.ts"

export type Post = {
  readonly author: string
  readonly rank: string
  readonly text: string
  readonly code?: string
  readonly sig?: string
}
export type Thread = {
  readonly id: string
  readonly title: string
  readonly posts: readonly Post[]
}

/**
 * The forum is the game's tutorial in disguise: each thread nudges the
 * player one step further in writing a better bot, without solving it for them.
 */
const GENERAL: readonly Thread[] = [
  {
    id: "start-here",
    title: "READ THIS FIRST: how bot rules work",
    posts: [
      {
        author: "n0b0dy",
        rank: "admin",
        text: "ur bot is a list of rules. every moment it checks them from the top and does the FIRST one that fits, then looks again. so the order matters more than anything. put the important stuff at the top.\n\nevery DO that touches the game costs time (thats ur lag, Reflex Overclock makes it shorter). a wait just lets time pass. a bot cant get stuck, worst case it does nothing.\n\nthis is the bonk starter. it bonks the cat. dont be like the starter",
        code: programText(gameById("bonk").bot.blocks, gameById("bonk").bot.starter),
      },
      {
        author: "cl1ckm4st3r",
        rank: "newbie",
        text: "why are half the options grayed out",
      },
      {
        author: "n0b0dy",
        rank: "admin",
        text: "those are in the Block Packs. b0tfarm.tk/shop. pack 1 is cheap and its where the good stuff starts. the BLOCKS tab in FARMhand lists every block for every game",
      },
    ],
  },
  {
    id: "captcha",
    title: "bots keep stopping for CAPTCHA???",
    posts: [
      {
        author: "lazy_larry",
        rank: "member",
        text: "every so often all my bots stop and buxbonanza wants me to click on gophers to prove im human. kind of defeats the purpose",
      },
      {
        author: "n0b0dy",
        rank: "admin",
        text: "solve it at buxbonanza.biz/verify and they start again. or buy CAPTCHA Crusher and never think about it again. Dmitri is very good at clicking gophers",
      },
    ],
  },
  {
    id: "scaling",
    title: "whats the best upgrade order",
    posts: [
      {
        author: "min_maxer",
        rank: "elite",
        text: "fix ur rules first, its free. then Block Pack 1 and a rule slot, then reflex and bot slots. turbo is expensive but its a straight multiplier on everything.\n\nautocash is nice once ur making a lot, so u dont have to keep cashing out by hand",
      },
      {
        author: "n0b0dy",
        rank: "admin",
        text: "and if u get rich enough, check ur email. i might have something for u",
      },
    ],
  },
]

/** One help thread per game, written from the tips in src/games/<id>/game.ts. */
const gameThread = (id: (typeof GAME_IDS)[number]): Thread => {
  const g = gameById(id)
  return {
    id,
    title: `${g.title.toLowerCase()} bot help (READ B4 POSTING)`,
    posts: [
      {
        author: "n0b0dy",
        rank: "admin",
        text: `everything u need 4 ${g.title}. here are the starter rules. every one of them can be better\n\n${g.bot.tips.join("\n\n")}`,
        code: programText(g.bot.blocks, g.bot.starter),
      },
      {
        author: "cl1ckm4st3r",
        rank: "newbie",
        text: "thx this helped. my bot went from 0 to like 300",
      },
    ],
  }
}

const BOT_TALK: readonly Thread[] = [
  GENERAL[0],
  ...GAME_IDS.map(gameThread),
  ...GENERAL.slice(1),
].filter((t): t is Thread => t !== undefined)

export type Section = {
  readonly id: "bots" | "offtopic"
  readonly title: string
  readonly blurb: string
  readonly threads: readonly Thread[]
}

export const SECTIONS: readonly Section[] = [
  {
    id: "bots",
    title: "bot talk",
    blurb: "rules, upgrades, help. read the sticky b4 u post",
    threads: BOT_TALK,
  },
  {
    id: "offtopic",
    title: "off topic",
    blurb: "anything thats not bots. no politics. no bot questions. flame wars get locked",
    threads: OFF_TOPIC,
  },
]

export const THREADS: readonly Thread[] = SECTIONS.flatMap((s) => s.threads)

export const findThread = (id: string): { section: Section; thread: Thread } | undefined => {
  for (const section of SECTIONS) {
    const thread = section.threads.find((t) => t.id === id)
    if (thread) return { section, thread }
  }
  return undefined
}
