import { expect, test } from "bun:test"
import { CaseList } from "../lib/case-list.js"
import { Causes } from "../lib/causes.js"

const caused = (each: CaseList.Case) =>
  each.machines === "process with its own hand" && Boolean(Causes.own[each.cause] ?? Causes.ofEgress[each.cause])

const possible = CaseList.singles.filter((each) => !each.impossible)

const gaps = possible.filter((each) => !caused(each))

const hasChain = (chain: (typeof CaseList.chains)[number]) => !Causes.chainGapOf(chain)

const possibleChains = CaseList.chains.filter((chain) => !chain.impossible)

const chainGaps = possibleChains.filter((chain) => !hasChain(chain))

const count = (label: string, cases: ReadonlyArray<unknown>) => `${cases.length} ${label}`

process.stderr.write(
  `chaos: single faults: ${[
    count("listed", CaseList.singles),
    count("possible", possible),
    count("with a cause", possible.filter(caused)),
    count("known bugs", Object.keys(Causes.bugs)),
    count("without a cause", gaps),
  ].join(", ")}\n`,
)

process.stderr.write(
  `chaos: chains: ${[
    count("listed", CaseList.chains),
    count("possible", possibleChains),
    count("with a cause", possibleChains.filter(hasChain)),
    count("without a cause", chainGaps),
  ].join(", ")}\n`,
)

test("the list has every combination one time, and each impossible one says why", () => {
  expect(new Set(CaseList.singles.map((each) => each.name)).size).toBe(CaseList.singles.length)
  expect(new Set(CaseList.chains.map((each) => each.name)).size).toBe(CaseList.chains.length)
  expect(CaseList.singles.filter((each) => each.impossible === "")).toEqual([])
})

test("each cause, each reason for a missing cause and each known bug belongs to a possible case", () => {
  const names = new Set(
    possible.filter((each) => each.machines === "process with its own hand").map((each): string => each.cause),
  )
  const used = [Causes.own, Causes.ofEgress, Causes.gaps].flatMap((each) => Object.keys(each))
  expect(used.filter((cause) => !names.has(cause))).toEqual([])
  expect(possible.filter((each) => !caused(each) && !Causes.gapOf(each))).toEqual([])
  const cases = new Set(possible.map((each) => `${each.cause}, ${each.moment}`))
  expect(Object.keys(Causes.bugs).filter((name) => !cases.has(name))).toEqual([])
})

for (const each of gaps) test.todo(`${each.name}: ${Causes.gapOf(each)}`, () => expect(caused(each)).toBe(true))
for (const chain of chainGaps)
  test.todo(`${chain.name}: ${Causes.chainGapOf(chain)}`, () => expect(hasChain(chain)).toBe(true))
