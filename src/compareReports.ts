import type { Term } from "@rdfjs/types"
import type { ValidationReport, ValidationResult } from "@rdf-link/object/manifest"

/**
 * How an actual validation report compares with the expected one.
 */
export interface Comparison {
    /**
     * Whether both reports have the same `sh:conforms`.
     */
    readonly sameConforms: boolean

    /**
     * Whether both reports have the same number of results, and each expected result matches a different actual one.
     */
    readonly sameResults: boolean

    /**
     * What differs, as messages for people to read. Empty if nothing does.
     */
    readonly differences: string[]
}

const properties = [
    "focusNode",
    "resultPath",
    "resultValue",
    "resultSeverity",
    "sourceConstraintComponent",
    "sourceShape",
] as const

type Property = typeof properties[number]
type Result = Map<Property, Term | string>

/**
 * Compares an actual validation report with the expected one.
 *
 * Results are compared on the properties that the expected result states, among `sh:focusNode`, `sh:resultPath`, `sh:value`, `sh:resultSeverity`, `sh:sourceConstraintComponent` and `sh:sourceShape`.
 *
 * @remarks
 * A blank node in an expected result matches any blank node. In particular, complex paths are not compared with each other.
 */
export function compareReports(expected: ValidationReport, actual: ValidationReport): Comparison {
    const expectedResults = [...expected.results].map(read)
    const actualResults = [...actual.results].map(read)

    const sameConforms = expected.conforms === actual.conforms
    const sameResults = expectedResults.length === actualResults.length && pair(expectedResults, actualResults)
    const differences: string[] = []

    if (!sameConforms) {
        differences.push(`expected sh:conforms ${expected.conforms}, got ${actual.conforms}`)
    }

    if (!sameResults) {
        differences.push(
            `results differ: expected ${expectedResults.length}, got ${actualResults.length}`,
            ...expectedResults.map(result => `expected: ${describe(result)}`),
            ...actualResults.map(result => `got: ${describe(result)}`),
        )
    }

    return { sameConforms, sameResults, differences }
}

/**
 * The compared properties that a result has.
 */
function read(result: ValidationResult): Result {
    const values: Result = new Map()

    for (const property of properties) {
        let value: Term | string | undefined

        try {
            value = result[property]
        } catch {
            // The mapping throws when a property that SHACL requires is missing, but a test may leave it out.
            continue
        }

        if (value !== undefined) {
            values.set(property, value)
        }
    }

    return values
}

/**
 * Whether each expected result can be paired with a different actual one.
 *
 * An expected result that states few properties can match several actual ones, so a pairing is revised when a later result needs its match (augmenting paths).
 */
function pair(expected: Result[], actual: Result[]): boolean {
    const pairedWith = new Map<number, number>()

    const assign = (index: number, tried: Set<number>): boolean => actual.some((candidate, candidateIndex) => {
        if (tried.has(candidateIndex) || !matches(expected[index]!, candidate)) {
            return false
        }

        tried.add(candidateIndex)
        const current = pairedWith.get(candidateIndex)

        if (current !== undefined && !assign(current, tried)) {
            return false
        }

        pairedWith.set(candidateIndex, index)
        return true
    })

    return expected.every((_, index) => assign(index, new Set()))
}

function matches(expected: Result, actual: Result): boolean {
    return [...expected].every(([property, value]) => same(value, actual.get(property)))
}

function same(expected: Term | string, actual: Term | string | undefined): boolean {
    if (typeof expected === "string" || typeof actual === "string" || actual === undefined) {
        return expected === actual
    }

    if (expected.termType === "BlankNode") {
        return actual.termType === "BlankNode"
    }

    return expected.equals(actual)
}

function describe(result: Result): string {
    return [...result].map(([property, value]) => `${property} ${show(value)}`).join(", ")
}

function show(value: Term | string): string {
    if (typeof value === "string") {
        return `<${value}>`
    }

    switch (value.termType) {
        case "BlankNode":
            return "a blank node"
        case "Literal":
            return `${JSON.stringify(value.value)}${value.language ? `@${value.language}` : `^^<${value.datatype.value}>`}`
        default:
            return `<${value.value}>`
    }
}
