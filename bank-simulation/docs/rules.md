# BANK rules

This is the rule set encoded by the `bank` crate. It follows the official BANK rules and the supplied rules screenshots. Where those sources are silent, the choice is listed under [Modelling decisions](#modelling-decisions).

## Setup

- 2 or more players. There is no upper limit.
- Two six-sided dice per roll.
- Choose 10, 15, or 20 rounds. The engine accepts any positive round count.
- Players roll in seating order.

## A round

Every round starts with a shared bank of 0. All players' rolls add to the same bank.

### First phase: the first three rolls of the round

- A roll adds its dice total to the bank.
- A 7 adds 70 instead.
- Doubles add only their face value.
- A 7 does **not** end the round.
- Players cannot bank yet.

### Second phase: every roll after the third

- A normal roll adds its dice total.
- Doubles double the shared bank. The dice total is not also added.
- A 7 sets the bank to 0 and ends the round immediately. Players who have not banked score nothing for the round.

### Banking

- During the second phase, any player may bank at any time, even if it is not their turn.
- Banking adds the current shared bank to that player's score.
- The shared bank is not reduced, so several players can bank the same total.
- Each player may bank once per round.
- A player who banks sits out the rest of the round and is skipped in turn order.
- If only one player remains, that player keeps rolling until they bank or roll a 7.

### Ending a round

A round ends when either:

- every player has banked, or
- a 7 is rolled in the second phase.

The next round starts with a fresh bank and every player eligible again. The player after the player who ended the round starts: the 7-roller, or the last player to bank. Round one starts with the first player.

### Ending the game

After the chosen number of rounds, the player with the highest banked score wins. Ties share the win.

## Simulation policies

The reference engine accepts any legal banking action. The batch simulator
applies one `BankingPolicy` so a run can finish without a human. Numeric policy
parameters are per-game `Param` values: fixed, or an inclusive range drawn once
per game, so one batch explores the whole range reproducibly.

Because any unbanked player may bank at any time in the second phase, the
simulator offers the bank to every unbanked player in a **decision window**:

- A window opens right after the third roll of a round, when banking becomes
  legal, and after every second-phase roll that does not bust.
- Seats are asked in seat order, starting with the seat that rolls next and
  wrapping around. Each unbanked seat answers once for the current table.
- A bank changes the table (the scores and who has banked), so every unbanked
  seat is asked again, including seats that declined earlier in the window.
- The window closes once every unbanked seat has declined the current table, or
  when everyone has banked. Then the next roll happens.

Policies decide per seat inside that window:

- **Shared threshold**: once the second-phase bank reaches the table-wide
  threshold drawn for the game, every remaining player banks that total and the
  round ends. Every player therefore finishes with the same score. This is the
  throughput baseline, not a strategy model.
- **Dynamic threshold**: each seat banks once the bank reaches the threshold
  computed from a read-only `TableView` of that seat and the per-game base
  value. The threshold can vary by seat, round, score, or bank total, which
  makes it the general strategy hook. A threshold that depends only on the
  round and the bank total banks the whole table together, exactly like the
  shared threshold.
- **Individual thresholds**: each player draws a threshold per game and banks
  once the bank reaches it, whoever is rolling. This produces varied scores and
  is the realistic simulation policy.
- **Random**: the bank chance is drawn per game, then each seat banks with that
  probability every time it is asked, re-asks included.
- **Rule**: a named table-relative rule is evaluated for each seat it asks.
  Rules that use randomness draw on every answer.

These policies are simulation choices, not official rules.

The `bank-simulation` CLI assigns one policy per seat instead of one per table.
Each seat decides for itself when to bank; table-wide policies are evaluated
from that seat's perspective. A batch therefore compares strategies against each
other in the same games, and missing seats are filled with a baseline policy.

## Modelling decisions

| Topic | Decision | Rationale |
| --- | --- | --- |
| Shared bank | One bank for the table | The rules say the bank is not reduced when a player banks, and multiple players can bank the same total. |
| Phase length | First three rolls of the round, not per player | The official rules refer to the first three rollers and one shared bank. |
| First-phase 7 | +70 and the round continues | FAQ: all first-phase 7s are worth 70 and do not end the round. |
| First-phase doubles | Face value only | Official rules. |
| Second-phase doubles | Bank × 2; the dice total is not added | The example turns a bank of 130 with double 4s into 260, not 276. |
| Second-phase 7 | Bank to 0, round ends, unbanked players score 0 | Official rules. |
| Banking window | Second phase only; any unbanked player, any time | Official rules: during the second phase, regardless of whose turn it is. |
| Bank frequency | Once per player per round | Official rules. |
| Turn after a bank | Skip banked players; if the active player banks, the next active player rolls | Banked players cannot roll again; the last player keeps rolling. |
| Starting player | Round one starts with the first player; each later round starts with the player after the previous round's ender | The ender is the 7-roller, or the last player to bank. |
| Round count | Any positive integer; standard choices are 10, 15, and 20 | Simulations may need other lengths; an app can restrict the choices. |
| Ties | Tied top scorers split one win evenly | The rules say ties share the win, so a win shared by `k` players credits each `1/k` and every game awards exactly one win. |
| Bank overflow | The bank and scores saturate at `u64::MAX` | About 58 consecutive doubles would overflow a 64-bit total; saturating keeps the result ordered instead of wrapping to 0. |

### Strategy interpretations

The rules leave strategy to the players. The simulator's built-in strategies
make these choices:

| Topic | Decision | Rationale |
| --- | --- | --- |
| Decision order | Seats are asked from the next roller in seat order; a bank re-asks everyone unbanked | Banking is open to everyone, so each seat must get to react to every table, including other seats' banks. |
| Random draws | Random policies and rules draw once per answer, in window order | Every path draws in the same order, so batches are reproducible and the paths match exactly. |
| Random chance | Compared exactly against a uniform draw | A chance such as 0.0004 must still bank sometimes. |
| "Me" | Rules and dynamic thresholds read the deciding seat (`TableView::seat`), not the roller (`active`) | Every seat decides for itself. |
| Leader | A seat leads only when it is strictly ahead of every other seat | A tie, including the all-zero first round, is not a lead. |
| Pressure | The next unbanked seat after the deciding seat is "the leader" when it holds the highest score and is strictly ahead of the deciding seat | Pressuring a seat you are tied with gains nothing. |
| Hazard and `turns_<n>` | Count the table's second-phase rolls this round | The bust risk comes from every roll since banking opened, not only the deciding seat's own. |
| Learning rules | Each seat keeps its own memory and learns from round-start scores | Every seat answers in each round's first window. Banks earlier in that window were all of the current total, so subtracting it recovers the round-start score. |
| Pavlov | Moves its threshold by at least 1 when the step is positive | A percentage of a small threshold truncates to 0 and would freeze it. |
| Bandit | Holds its threshold when nobody banked last round | With no winning total there is nothing to move toward. |
| Copy the winner | Copies last round's winning bank total, never below the base | The base is a floor; a round everyone busted keeps the previous threshold. |
| Round jitter | A fresh offset per seat per round, uniform in `-spread..=spread` from the game RNG, with the threshold floored at 1 | A hash of the round number alone would give every game the same jitter. |
| Herd | `herd_<k>` needs `1 <= k <= players - 1` | A larger count can never be met and would silently play as `never`. |
| Catch-up and solo | The cap and the target must be at least every base the game can draw | A cap or target below the base would be silently ignored. |
| Player scale | The base is the 3-player threshold | The threshold is `base * players / 3`. |

## Sources

- The four BANK rules screenshots supplied with this project.
- ThunderHive Games, the official BANK app and rules: <https://www.thunderhivegames.com/>
- Deal & Tally rules summary: <https://dealandtally.com/bank/>
- BoardGameGeek entry: <https://boardgamegeek.com/boardgame/412804/bank>
