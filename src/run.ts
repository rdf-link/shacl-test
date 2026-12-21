import type { DataFactory, DatasetCore } from "@rdfjs/types"
import { Manifest, type ManifestEntry, ValidationReport } from "@rdf-link/object/manifest"
import { EARL, SH, SHT } from "@rdf-link/vocabulary"
import { compareReports } from "./compareReports.js"

/**
 * What the runner needs from its environment.
 */
export interface RunOptions {
    /**
     * Loads the triples of a manifest, data graph or shapes graph, in the default graph of a dataset.
     *
     * Called once for each IRI, so that a document used in several roles keeps the same blank nodes. Relative IRIs in the document must be resolved against its IRI.
     */
    readonly load: (iri: string) => DatasetCore | Promise<DatasetCore>

    /**
     * Validates a data graph against a shapes graph with the SHACL implementation to test.
     *
     * Returns a dataset that holds one validation report, or throws to report a failure.
     */
    readonly validate: (dataGraph: DatasetCore, shapesGraph: DatasetCore) => DatasetCore | Promise<DatasetCore>

    /**
     * The factory that creates the terms used to read the datasets.
     */
    readonly factory: DataFactory
}

/**
 * The outcome of a test:
 * - `earl:passed`: the implementation did what the test expects;
 * - `sht:partial`: only `sh:conforms` matches the expected report;
 * - `earl:failed`: it did something else;
 * - `earl:cantTell`: the test could not be run, for instance because a graph could not be loaded;
 * - `earl:untested`: the test is not a validation test, so it was not run.
 */
export type Outcome =
    | typeof EARL.passed
    | typeof SHT.partial
    | typeof EARL.failed
    | typeof EARL.cantTell
    | typeof EARL.untested

export interface TestRun {
    readonly test: ManifestEntry
    readonly outcome: Outcome

    /**
     * Why the test did not pass, as messages for people to read. Empty if it did.
     */
    readonly problems: string[]
}

/**
 * Runs the validation tests of a manifest, and of the manifests it includes, in order.
 *
 * A validation test is an `sht:Validate`, or a test with no type whose action has both a data graph and a shapes graph.
 *
 * @param manifestIri The IRI of the root manifest.
 * @throws If a manifest cannot be loaded.
 */
export async function* run(manifestIri: string, options: RunOptions): AsyncGenerator<TestRun, void, undefined> {
    const documents = new Map<string, Promise<DatasetCore>>()

    const load = (iri: string): Promise<DatasetCore> => {
        let document = documents.get(iri)

        if (document === undefined) {
            document = Promise.resolve(iri).then(options.load)
            documents.set(iri, document)
        }

        return document
    }

    for await (const test of tests(manifestIri, load, options.factory, new Set())) {
        yield { test, ...await runTest(test, load, options) }
    }
}

type Load = (iri: string) => Promise<DatasetCore>
type Verdict = Omit<TestRun, "test">

async function* tests(iri: string, load: Load, factory: DataFactory, seen: Set<string>): AsyncGenerator<ManifestEntry, void, undefined> {
    if (seen.has(iri)) {
        return
    }

    seen.add(iri)
    const manifest = new Manifest(iri, await load(iri), factory)

    yield* manifest.entries ?? []

    for (const included of manifest.includes) {
        yield* tests(included.value, load, factory, seen)
    }
}

async function runTest(test: ManifestEntry, load: Load, { validate, factory }: RunOptions): Promise<Verdict> {
    if (!isValidation(test)) {
        return { outcome: EARL.untested, problems: ["not a validation test"] }
    }

    let dataGraph: DatasetCore
    let shapesGraph: DatasetCore
    let expected: ValidationReport | undefined

    try {
        const { dataGraph: dataIri, shapesGraph: shapesIri } = test.action

        if (dataIri === undefined || shapesIri === undefined) {
            throw new Error("the action has no data graph or no shapes graph")
        }

        expected = test.report

        if (expected === undefined && !test.expectsFailure) {
            throw new Error("the result is neither a validation report nor sht:Failure")
        }

        dataGraph = await load(dataIri)
        shapesGraph = await load(shapesIri)
    } catch (error) {
        return { outcome: EARL.cantTell, problems: [`the test cannot be run: ${message(error)}`] }
    }

    let report: DatasetCore

    try {
        report = await validate(dataGraph, shapesGraph)
    } catch (error) {
        return expected === undefined
            ? { outcome: EARL.passed, problems: [] }
            : { outcome: EARL.failed, problems: [`validation failed: ${message(error)}`] }
    }

    if (expected === undefined) {
        return { outcome: EARL.failed, problems: ["expected a failure, got a validation report"] }
    }

    try {
        const [conforms] = report.match(null, factory.namedNode(SH.conforms))

        if (conforms === undefined) {
            throw new Error("there is no validation report")
        }

        const actual = new ValidationReport(conforms.subject, report, factory)
        const { sameConforms, sameResults, differences } = compareReports(expected, actual)

        return {
            outcome: !sameConforms ? EARL.failed : sameResults ? EARL.passed : SHT.partial,
            problems: differences,
        }
    } catch (error) {
        return { outcome: EARL.failed, problems: [`the reports cannot be compared: ${message(error)}`] }
    }
}

function isValidation(test: ManifestEntry): boolean {
    if (test.types.size > 0) {
        return test.isValidate
    }

    try {
        const { dataGraph, shapesGraph } = test.action

        return dataGraph !== undefined && shapesGraph !== undefined
    } catch {
        // The mapping throws when the test has no action.
        return false
    }
}

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
