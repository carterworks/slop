import type { Post, Thread } from "./threads.ts"

type Member = { readonly rank: string; readonly sig?: string }

/** Ranks and sigs live on the member, like phpBB, so every post by someone shows the same sig. */
const MEMBERS = {
  n0b0dy: { rank: "admin" },
  z3r0c00l: { rank: "mod", sig: "mess with the best, die like the rest" },
  min_maxer: { rank: "elite", sig: "lvl 60 undead rogue | <Ascension> | 12,450 dkp" },
  lazy_larry: { rank: "member", sig: "sig goes here" },
  cl1ckm4st3r: { rank: "newbie", sig: "~*~ my top 8 is CLOSED dont ask ~*~" },
  DEATHM4TCH: { rank: "member", sig: "XBOX LIVE: DEATHM4TCH | HALO 2 LVL 50 | U GOT PWNED" },
  tux_rul3z: {
    rank: "member",
    sig: "registered linux user #412337 | ubuntu dapper | gentoo is for ricers",
  },
  sh4d0wn1nj4: { rank: "newbie", sig: "u cant see this sig. its a ninja" },
  fr33_n4n0_d34lz: { rank: "BANNED" },
} satisfies Record<string, Member>

const say = (author: keyof typeof MEMBERS, text: string): Post => ({
  author,
  ...MEMBERS[author],
  text,
})

export const OFF_TOPIC: readonly Thread[] = [
  {
    id: "pluto",
    title: "PLUTO GOT DEMOTED",
    posts: [
      say(
        "lazy_larry",
        "so pluto isnt a planet anymore. a bunch of astronomers had a vote in prague. i spent all of 3rd grade learning 9 planets for nothing",
      ),
      say("cl1ckm4st3r", "first!!!"),
      say(
        "z3r0c00l",
        "ur not first. ur second. u were second in the last 3 threads too. next person who posts first gets a 3 day ban",
      ),
      say(
        "min_maxer",
        "new rules for a planet: it goes around the sun, its round, and it cleared its neighborhood. pluto fails #3, its orbit is full of junk and it crosses neptunes. so now its a dwarf planet, same as ceres and xena\n\nthe first draft wouldve made it 12 planets, charon and ceres and xena too. ppl hated that even more so now we get 8",
      ),
      say("DEATHM4TCH", "PLUTO GOT NERFED. NO PATCH NOTES NO NOTHING"),
      say("DEATHM4TCH", "SRY DOUBLE POST MY CONNECTION LAGGED"),
      say(
        "tux_rul3z",
        "my very educated mother just served us nine... nothing. she served us nothing. the whole mnemonic is broken",
      ),
      say("n0b0dy", "pluto was around for 76 years and never got past newbie. happens"),
      say(
        "lazy_larry",
        "wikipedio had it changed like an hour after the vote. i didnt even get to finish my homework wrong",
      ),
      say(
        "min_maxer",
        "update: xena got its real name. eris, goddess of discord. they named it after what it did to this thread",
      ),
    ],
  },
  {
    id: "snakes-on-a-plane",
    title: "SNAKES ON A PLANE (official hype thread)",
    posts: [
      say(
        "DEATHM4TCH",
        "SNAKES. ON A PLANE. SAMUEL L JACKSON. THATS THE WHOLE MOVIE AND ITS PERFECT. AUGUST CANT COME FAST ENOUGH",
      ),
      say(
        "min_maxer",
        "the studio tried to rename it pacific air flight 121. sam jackson said no, hes only in it for the title. greatest thing hes ever done",
      ),
      say("cl1ckm4st3r", "wait is this a real movie or an internet joke"),
      say(
        "tux_rul3z",
        "both. the internet wanted it rated R so the studio went back and reshot scenes and now he says THE line. first movie ever made by a forum",
      ),
      say(
        "lazy_larry",
        "the website lets u make him call ur friends on the phone and yell at them about snakes. i sent one to my mom. she has questions",
      ),
      say("z3r0c00l", "u can post the line but censor it. this is a family warez site"),
      say(
        "DEATHM4TCH",
        "ENOUGH IS ENOUGH! I HAVE HAD IT WITH THESE MOTHER******* SNAKES ON THIS MOTHER******* PLANE!!!!!",
      ),
      say(
        "sh4d0wn1nj4",
        "bump. saw it. the whole internet hyped it for a year and then my theater had like 9 ppl in it",
      ),
      say(
        "min_maxer",
        "about 15 mil opening weekend. turns out making snake t-shirts in photoshop isnt the same as buying a ticket",
      ),
      say(
        "n0b0dy",
        "there were snakes. there was a plane. the title didnt lie to u. more than i can say for buxbonanza",
      ),
    ],
  },
  {
    id: "wii-or-ps3",
    title: "wii or ps3?? (spending my bux cashout)",
    posts: [
      say(
        "cl1ckm4st3r",
        "my bots made enough for a console. wii or ps3. go. dont say xbox my brother has one and he wont let me touch it",
      ),
      say("DEATHM4TCH", "FIVE HUNDRED AND NINETY NINE US DOLLARS"),
      say(
        "min_maxer",
        "ps3 is $499 for 20gb or $599 for 60gb. wii is $249 and wii sports comes in the box. a 360 core and a wii together still cost less than the big ps3",
      ),
      say(
        "tux_rul3z",
        "ps3 runs linux. it has an install other os option right in the menu. thats the only correct answer",
      ),
      say(
        "lazy_larry",
        "ppl camped outside the store for 3 days for a ps3 and then sold it on the auction site for 2 grand. thats the real game and its the only one u can win at launch",
      ),
      say("DEATHM4TCH", "GIANT ENEMY CRAB. ATTACK ITS WEAK POINT FOR MASSIVE DAMAGE"),
      say("z3r0c00l", "if this turns into a fanboy war its getting locked. keep it civil"),
      say("DEATHM4TCH", "RIIIIIIDGE RACER"),
      say(
        "sh4d0wn1nj4",
        "got a wii. my cousin bowled so hard the remote went thru our tv. wear the wrist strap. ours snapped too",
      ),
      say(
        "n0b0dy",
        "u cant find a ps3 anywhere anyway. buy the wii, put the rest into turbo, buy the ps3 next week w/ what ur bots make",
      ),
    ],
  },
  {
    id: "year-of-linux",
    title: "ubuntu 6.06 is out = windows is DEAD",
    posts: [
      say(
        "tux_rul3z",
        "dapper drake is out. free, installs from the live cd in 20 min, supported for years. vista got delayed AGAIN. its over for windows. switch now",
      ),
      say(
        "min_maxer",
        "slashpage has run 'this is the year of linux on the desktop' 3 years in a row. same headline. they just change the number",
      ),
      say("cl1ckm4st3r", "does farmhand work on linux"),
      say("n0b0dy", "if wayfarer runs, farmhand runs. next question"),
      say(
        "tux_rul3z",
        "my desktop is a 3d cube now and it spins. windows go wobbly like jello when u drag them. show me vista doing that",
      ),
      say("DEATHM4TCH", "CAN IT RUN COUNTER STRIKE"),
      say("tux_rul3z", "with wine. after u fix ur sound. and ur video driver. and ur sound again"),
      say(
        "lazy_larry",
        "i tried gentoo. its still compiling. ive been in this thread the whole time waiting",
      ),
      say(
        "sh4d0wn1nj4",
        "my dad got one of the new macs with the intel chip. it runs windows now with boot camp so u can be sad on nicer hardware",
      ),
      say(
        "min_maxer",
        "the 'im a mac, and im a pc' commercials have done more for macs than every linux thread ever posted",
      ),
      say(
        "tux_rul3z",
        "bump. edgy eft is out now. vista is STILL not in stores for normal ppl. told u",
      ),
      say(
        "z3r0c00l",
        "u bumped ur own thread from june to say told u. warning #1. also its still not the year of linux",
      ),
    ],
  },
  {
    id: "chuck-norris",
    title: "chuck norris facts (POST UR BEST, NO REPOSTS)",
    posts: [
      say("sh4d0wn1nj4", "chuck norris doesnt do push ups. he pushes the earth down"),
      say(
        "lazy_larry",
        "there is no theory of evolution. just a list of animals chuck norris allows to live",
      ),
      say("cl1ckm4st3r", "chuck norris counted to infinity. twice"),
      say(
        "min_maxer",
        "fun fact these started as vin diesel facts. then chuck norris took over. obviously",
      ),
      say("DEATHM4TCH", "CHUCK NORRIS DOESNT NEED A BOT. THE GAMES PLAY THEMSELVES OUT OF RESPECT"),
      say(
        "z3r0c00l",
        "this is the 4th chuck norris thread this week. merged them all in here. next one gets deleted and chuck norris is fine with that",
      ),
      say(
        "tux_rul3z",
        "chuck norris doesnt use linux or windows. the computer just does what he says",
      ),
      say("min_maxer", "half of barrens chat is just this thread on a loop"),
      say(
        "sh4d0wn1nj4",
        "a ninja could take chuck norris tho. ninjas flip out and kill ppl. its real ultimate power",
      ),
      say(
        "DEATHM4TCH",
        "PIRATES > NINJAS. PIRATES 2 HAD THE BIGGEST OPENING WEEKEND EVER. HOW MANY RECORDS DO NINJAS HAVE. ZERO",
      ),
      say("sh4d0wn1nj4", "thats what they want u to think"),
      say("n0b0dy", "chuck norris beats the pirate and the ninja at the same time. thread solved"),
      say("z3r0c00l", "locked."),
    ],
  },
  {
    id: "lost",
    title: "LOST: the hatch blew up what does it MEAN",
    posts: [
      say(
        "cl1ckm4st3r",
        "4 8 15 16 23 42. hurley won the lottery with them AND theyre on the hatch. its all connected",
      ),
      say(
        "min_maxer",
        "they add up to 108. same as the timer. someone had to type them in every 108 minutes or something bad happens. nobody knows what. thats the whole show",
      ),
      say(
        "sh4d0wn1nj4",
        "WHEN timer hits 0 DO type the numbers. one rule. desmond needed farmhand",
      ),
      say(
        "n0b0dy",
        "farmhand plays buxbonanza, not hatches. also he turned the key and the hatch blew up so that job is over",
      ),
      say("tux_rul3z", "theyre all dead and its purgatory. called it in season 1"),
      say("min_maxer", "the guys who make it have said its not purgatory like 5 times"),
      say(
        "lazy_larry",
        "the hanso foundation website said the numbers are an equation that predicts the end of the world. i stopped reading there. the end of the world is too much homework",
      ),
      say(
        "DEATHM4TCH",
        "6 EPISODES AND THEN A BREAK TILL FEBRUARY??? WHO DECIDED THIS. I WANT NAMES",
      ),
      say("cl1ckm4st3r", "how do i get block pack 2"),
      say(
        "z3r0c00l",
        "wrong forum. this is off topic. bot questions go in bot talk. also the shop has a button that says block pack 2 on it",
      ),
    ],
  },
  {
    id: "lan-party",
    title: "LAN @ my house sat (BRING UR OWN POWER STRIP)",
    posts: [
      say(
        "DEATHM4TCH",
        "LAN AT MY HOUSE SATURDAY. CS 1.6 AND HALO 2 SYSTEM LINK. BRING UR OWN POWER STRIP AND CAT5. MY MOM SAYS NOBODY IN THE KITCHEN",
      ),
      say("tux_rul3z", "1.6 or source"),
      say("DEATHM4TCH", "1.6. SOURCE IS FOR PPL WHO CARE ABOUT PHYSICS MORE THAN AIM"),
      say(
        "min_maxer",
        "the pros still play 1.6. source hitboxes are a crime. dust2 only, no awp spam, no ff off",
      ),
      say("lazy_larry", "i will bring the bawls and pizza if someone pays me back this time"),
      say(
        "sh4d0wn1nj4",
        "can we do the diet coke and mentos thing in ur driveway. the guys on the video site set up like 100 bottles and made it look like the fountains in vegas",
      ),
      say("cl1ckm4st3r", "can farmhand play guitar hero for me. i cant get past free bird on hard"),
      say("n0b0dy", "its a plastic guitar. use ur hands. tilt it for star power"),
      say(
        "DEATHM4TCH",
        "LAN UPDATE: 7 GUYS 1 BREAKER. TRIPPED IT 3 TIMES. LOST 2 HALO GAMES TO THE DARK. GREATEST NIGHT OF MY LIFE",
      ),
      say(
        "lazy_larry",
        "someone brought a brown zune and tried to beam everybody a song. it plays 3 times then deletes itself. like his invite to the next lan",
      ),
    ],
  },
  {
    id: "onyxia-wipes",
    title: "our guild wiped on onyxia 40 times (wow)",
    posts: [
      say(
        "min_maxer",
        "40 man onyxia. 40 wipes. same guy every time, standing in front of her face. we have logs. we have dkp. we have no patience",
      ),
      say("DEATHM4TCH", "MANY WHELPS! HANDLE IT!"),
      say("lazy_larry", "50 dkp minus"),
      say("cl1ckm4st3r", "LEEEEEROOOOY JENKINS"),
      say("sh4d0wn1nj4", "at least i have chicken"),
      say(
        "tux_rul3z",
        "the south park wow episode is the most accurate thing ever made about this game. how do u kill that which has no life",
      ),
      say(
        "min_maxer",
        "naxx came out in june and we cant even kill ony. and burning crusade got pushed to january so we get to do this 2 more months",
      ),
      say("cl1ckm4st3r", "can farmhand farm wow gold. i would pay"),
      say(
        "n0b0dy",
        "no. farmhand plays buxbonanza. blizzard bans gold farmers by the thousand. buxbonanza just makes u click gophers. pick ur enemies",
      ),
      say(
        "fr33_n4n0_d34lz",
        "CHEAP WOW GOLD!!! FAST DELIVERY 24/7 + FREE IPOD NANO W/ EVERY ORDER!!! msg me 4 prices",
      ),
      say("z3r0c00l", "banned. the only gold farm on this site is the bux farm"),
    ],
  },
]
