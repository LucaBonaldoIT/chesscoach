# Assumptions and decisions

Written while building the app in one pass, without being able to ask
questions. Everything here is a decision that could reasonably have gone the
other way; the things that are simply facts are in the README.

## The brief, and how it was read

> one user, so it's login less and anyone who connects has shared data

Taken literally. There is one row in `profile` with `id = 1`, no session, no
cookie, no accounts table. Two people using it at once share one rating and
will fight over it. The only access control is reachability, which is why
`docker-compose.yml` restricts the app to private address ranges by default.

> first it takes an assessment to evaluate your ELO (some games, some puzzles)

Nine puzzles and two games, both configurable. The puzzles are adaptive: the
estimate starts at 1200 and each answer moves it by a step that shrinks as the
assessment proceeds, which is a cheap stand-in for a proper item-response
model. The games are twelve moves each rather than complete games, because
nobody will sit through four full games to use a trainer, and twelve moves is
enough to measure average centipawn loss.

> each puzzle should allow for one optimal answers

Enforced rather than hoped for. A generated position only becomes a puzzle when
the engine's best move beats its second best by at least
`PUZZLE_MIN_GAP_CP` (120 centipawns), or when it forces a mate the runner up
does not. This is also why there is no "try again": the position has one answer
and you either found it or you did not.

> instead of just saying wrong, it tells you how accurate was your move

Two different scales, deliberately:

- **Accuracy**, shown to the user, is Lichess' formula on the drop in winning
  chances. It is forgiving by design, because the honest answer to "how bad was
  that?" for a slightly inferior move is "barely".
- **Rating credit** is harsher: best move 1.0, then 0.9 / 0.7 / 0.4 / 0.15 / 0
  by how much was lost. A move that reads as 40% accurate scores 0.15 for
  rating, because the question there is "did you find it?".

Mixing the two would either inflate ratings or make the feedback feel mean.

> main ideas behind the ideal move and other moves you may have played

Explanations are detected on the board, not written by a language model. There
is no API key anywhere in this app and it works with no network access at all.
`src/lib/coach/motifs.ts` proves each idea from the position: a fork means the
moved piece really does attack two pieces of equal or greater value, a pin
means there really is a piece that cannot step aside. The cost of this choice
is that the app can only name ideas it can prove, so a deep strategic plan
comes out as "it makes no threat and no concession" plus the engine's
variation. That seemed better than fluent prose that might be wrong.

Why a move fails is told through the opponent's reply, taken from the engine's
own variation for that move and then described with the same motif engine from
the other side of the board.

> puzzles should be generated based on your current ELO and a type between
> opening, middlegame and endgame

No puzzle database is bundled and nothing is downloaded. Each phase has its own
source:

- **Opening**: a bundled line from one of 42 named openings, replayed to a
  random ply, then one move the generator invents. Well played openings have
  several equally good moves, which is the opposite of a puzzle; real opening
  puzzles come from the moment somebody leaves the book.
- **Middlegame**: the same lines continued by short engine self play, then the
  same kind of deviation. Engine self play builds a sensible structure but keeps
  the position balanced, so the deviation is what creates something to find.
- **Endgame**: a material template (rook endgame, queen versus rook, pawn
  endgame, …) with the pieces dropped on random legal squares. Illegal,
  finished and one-move positions are rejected and the dice are rolled again.

The deviation is half the time a uniformly random legal move and half the time
biased towards a move that leaves a piece undefended, which is what a real
beginner's mistake looks like and roughly doubles the hit rate.

## The Lichess import, and what it changed

The first version of this app generated every puzzle and estimated every
difficulty, because the brief asked for generated puzzles and because nothing
else was available offline. The weakness was always the difficulty number: it
had no ground truth behind it.

The Lichess open database is CC0, which is public domain rather than merely
open source, so bundling a slice of it carries no obligation and no conflict
with this project's GPL-3.0. What it brings is the thing the app could not
produce for itself: a difficulty rating measured by Glicko-2 against millions
of human attempts.

Decisions taken here:

- **One move asked for, from `oneMove` and `short` puzzles.** The obvious
  filter is Lichess's `oneMove` theme, and the first slice built that way came
  out **99% mate in one**: on Lichess a one-move puzzle is nearly always a
  mate, because winning material in one is usually classified as `short`. That
  would have made this a mate drill rather than a chess trainer. So `short`
  puzzles are included too and only their first move is asked for, which
  works because Lichess builds puzzles so that every player move is the only
  one that holds the win. Mate in one is additionally capped at a quarter of
  each cell. The slice went from 26,000 puzzles that were 99% mate to 33,700
  that are 13% mate, with forks, pins, deflections, sacrifices and endgame
  technique making up the rest, and full coverage from 500 to 2400 instead of
  petering out above 1700.
- **A `short` puzzle's rating is for the whole sequence.** Asking only its
  first move is therefore slightly easier than the rating implies. The first
  move is usually the hard part, so this is left uncorrected rather than
  adjusted by a number that would itself be invented.
- **A slice, not the database.** 6.2 million puzzles will not sit happily in
  SQLite on a Pi. The script keeps puzzles that have been played at least a
  hundred times with a rating deviation under 90, then takes an even spread
  across rating bands and phases: about 26,000 puzzles in a 1MB file, which is
  committed and baked into the image.
- **The slice is prepared offline.** A Lichess puzzle gives the position
  *before* the opponent's move, so somebody has to play that move. Doing it at
  import time took sixty seconds of chess.js on a laptop; doing it in the
  build script makes the import 400ms.
- **Imported puzzles still need analysing, and are held to the same standard.**
  The CSV has the position, the answer and the rating, but not an evaluation
  of every other legal move, and that is what lets the app say how accurate a
  move was. The background filler analyses them before they are served,
  preferring that over generating from scratch: one search instead of many,
  and a better puzzle at the end of it. That analysis is also the gate. If the
  engine here prefers a different move to the one Lichess recorded, the stored
  solution is corrected to match what the app will actually grade against; if
  the best move is not clearly ahead of the second best, the puzzle is dropped,
  because "one optimal answer" has to hold for imported puzzles too.
- **The generator stays.** It is what the brief asked for, it covers positions
  no database contains, and it keeps the app working with
  `LICHESS_IMPORT_ENABLED=false`.

### Calibration

The first calibration run told me something I would not have found otherwise.
Fitted against the original mate-in-one-dominated slice, the depth signal had
*zero* variance (every puzzle was best-move-at-depth-1) and the estimator
correlated **negatively** with the real ratings. The estimator was not merely
imprecise there, it was ranking puzzles backwards, and no amount of fitting
two parameters would have fixed that.

Against the diversified slice the same estimator correlates positively. The
lesson is about the test, not the estimator: a single-move mate is difficult
for reasons that have nothing to do with how deep an engine must search, so
the sample could not measure the thing being measured. The calibration
endpoint reports both correlations for exactly this reason, so a bad fit
announces itself rather than quietly moving the numbers.

With real ratings in the database the estimator can finally be checked. It is
a sum of terms:

    estimate = base + depthWeight * max(0, stableDepth - 4) + corrections

The corrections are fixed, so against an analysed imported puzzle the only
unknowns are `base` and `depthWeight`: two parameters of a straight line
through real data, which ordinary least squares solves exactly. The settings
page runs the fit, reports the change in average error and the correlation,
and applies it on request.

The sample is built by the background filler when it has nothing else to do,
up to `DIFFICULTY_CALIBRATION_SAMPLE` puzzles chosen at random across the whole
rating range. Random matters: a sample drawn from one band would fit a line
through one point. Those analyses are not wasted either, since each one is
also a ready puzzle with a real rating.

## Difficulty estimation

This is the weakest number in the app and the one most worth revisiting, and
the calibration above is the answer to it rather than a replacement for it.

With a single user there is no attempt history to fit a difficulty model to, so
difficulty is estimated from the search itself. The main signal is the
shallowest depth from which the engine's final choice stayed its choice: a move
that is best at depth 4 is one a club player sees, and a move that only takes
over at depth 18 is one almost nobody finds over the board. Corrections are
applied for how visible the move is (captures and checks announce themselves,
quiet moves do not), for how much it wins, for the number of legal moves, and
for the phase.

The weights started as judgement. They live in one function,
`src/lib/puzzles/difficulty.ts`, and the two biggest levers are configurable
so they can be retuned without a rebuild.

They have now been fitted against 161 Lichess puzzles with real ratings, and
the result is worth stating plainly, because it is not flattering:

- The **search depth signal is flat**: correlation 0.06. The idea that a move
  the engine takes longer to settle on is harder for a human does not survive
  contact with the data, at least on this sample. `depthWeight` is close to a
  dead knob.
- The **estimate as a whole correlates 0.39** with the real rating. Real, but
  moderate: the ordering is more right than wrong and that is all.
- Fitting moved the base from a guessed 1100 to 1420 and cut the average error
  from 396 to **322 Elo**, which is now the committed default.

So a generated puzzle's difficulty should be read as a band roughly 300 Elo
wide, not a number. This is the main reason the app prefers imported puzzles,
whose rating was measured rather than inferred, and serves generated ones only
when it has run out.

`acplToElo` in `src/lib/rating/elo.ts` is the same kind of approximation:
anchors interpolating between "a strong club player gives up around 40
centipawns a move" and "a beginner gives up several times that". Validated only
in the crude sense below.

## Validation that was actually done

Two bots were driven through the whole assessment through the HTTP API:

- one choosing moves semi-randomly, with a bias towards captures and checks,
  came out at **724** Elo;
- one playing Stockfish's choice at depth 14 every time came out at **2161**.

So the pipeline discriminates, and the absolute numbers are plausible at both
ends. That is not calibration against human players, which nothing here can
provide.

## Engine

`stockfish` from npm is a WASM build. Required by the brief, and the right
choice anyway: no native compilation, works on arm64.

It is run as a **child process** speaking UCI over stdio, not `require()`d into
the server. The package can be loaded in process, but then its search runs on
the event loop and blocks every other request. A pool of two processes
(`ENGINE_POOL_SIZE`) with a queue in front caps how much of the Pi puzzle
generation may eat.

The `lite-single` build is the default: 1.8MB, needs no `SharedArrayBuffer`, and
far stronger than this app requires. The two full builds are 95MB of wasm each
and are excluded from the Docker image, so `STOCKFISH_FLAVOR=full` works from a
source checkout but not from the container.

Stockfish will not accept `UCI_Elo` below 1320, so weaker opponents are built
from `Skill Level` plus a node cap, on a hand-made ladder down to 400. Those
numbers produce an opponent that blunders roughly like a beginner; they are not
claimed to be accurate Elo.

## Performance choices

- Puzzle generation evaluates **every** legal move up to
  `ANALYSIS_MULTIPV_CAP` (24) and stores the whole analysis with the puzzle.
  Grading whatever the user plays is then a lookup rather than a search, which
  is why feedback is instant even though generation is not. A move outside the
  cap gets its own single-line search.
- Grading a move in an **assessment game** does not use MultiPV: it takes the
  best line and then the played move alone, two cheap searches instead of one
  wide one. This was the difference between a playable game and a slideshow.
- A background filler keeps a warm pool of puzzles in the rating bands the
  player is near, one per tick. Cold start is the only slow case: the first
  puzzle on a fresh install can take twenty seconds, bounded by
  `PUZZLE_GENERATION_BUDGET_MS`.
- Anything generated is banked even when it does not match the difficulty that
  was asked for. A search is far too expensive to throw away, and it will fit
  somebody's next request.

## Measured on the target machine

A Raspberry Pi 5 (four cores, 8GB) running the arm64 image, with the defaults
in `.env.example`:

| what | time |
| --- | --- |
| a puzzle from the warm pool | under a second |
| generating an opening or endgame puzzle | roughly 30-40 seconds |
| generating a middlegame puzzle | roughly 30-50 seconds |
| grading a move, feedback included | instant, it is a lookup |
| one move in an assessment game | well under a second |

The first numbers are why the background filler exists, why it runs on a short
interval, and why the first puzzle after a fresh install is the one slow
moment in the app. Search depth started at 16 with 24 candidate moves, which is
comfortable on a laptop and made a cold start take 65 seconds on the Pi; the
committed defaults are now 14 and 16, and the settings page can raise them
again on better hardware.

Two engine processes use about 200% of the four cores while generating, and the
container sits at roughly 280MB of memory.

## Framework specifics worth knowing

- Next.js 16 with Cache Components. Pages load their data in server components
  that call `connection()` first. Without it, synchronous SQLite reads run
  during the build and a snapshot of an empty database gets baked into the HTML.
  The same applies to GET route handlers, so `guard()` in `src/lib/api.ts`
  awaits `connection()` for every request.
- There is no `instrumentation.ts`. Next.js evaluates that file for the Edge
  runtime as well, which has no file system and no child processes, and the
  dynamic imports were still traced. The database and the background filler are
  started lazily on the first request instead, including from `/api/health`,
  which the container health check polls every thirty seconds: that is what
  warms a freshly deployed container before anybody visits it.
- `.env` is listed in `.dockerignore`. Next.js copies a `.env` from the project
  root into the standalone output, and anything in there would shadow what
  docker compose passes at runtime.
- The puzzle sent to the browser never contains the solution. See
  `publicPuzzle` in `src/lib/api.ts`; the answer only travels after a move has
  been submitted, or when the user asks to be shown.

## Things deliberately left out

- **No authentication.** Asked for, and the LAN restriction is the mitigation.
- **No workflows or CI.** Asked for. Deployment is `scripts/build.sh` then
  `scripts/deploy.sh`.
- **Multi-move puzzles.** Only the Lichess puzzles tagged `oneMove` are
  imported, which leaves the majority of the database on the table. Supporting
  the longer ones means the board replying and the user continuing, and a
  feedback model for a sequence rather than a move.
- **No opening repertoire training, no spaced repetition, no move-by-move
  games against the engine outside the assessment.** All reasonable next steps;
  none of them were asked for.
- **No tests beyond `scripts/check-seeds.mjs`** (which replays all 42 bundled
  opening lines and fails on an illegal move) and the two bot runs described
  above. A real test suite belongs here; in a one-pass build the engine-driven
  parts were verified by driving the HTTP API instead.

## Licence

Stockfish is GPL-3.0 and this app ships it, so the repository is GPL-3.0.
