#!/usr/bin/env node
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { EARL } from "@rdf-link/vocabulary"
import { DataFactory } from "n3"
import { Documents } from "./Documents.js"
import { run, type RunOptions } from "./run.js"
import { shaclEngine } from "./shaclEngine.js"

const usage = `Usage: shacl-test <file or URL>... [options]

Runs the SHACL tests of the manifests in RDF documents (Turtle, TriG, N-Triples or N-Quads).

Options:
  --manifest <IRI or file>  Run only this manifest. Can be repeated.
                            By default, runs every manifest in the documents given.
  --engine <file>           Validate with the function that this module exports as "validate".
                            By default, validates with shacl-engine, which must be installed.
  --help                    Show this help.

Exits with 0 if all tests passed, 1 if any did not or none ran, 2 if the tests could not be run.`

const isUrl = (value: string): boolean => /^(https?|file):\/\//i.test(value)
const toIri = (value: string): string => isUrl(value) ? new URL(value).href : pathToFileURL(resolve(value)).href

async function engine(path: string | undefined): Promise<RunOptions["validate"]> {
    if (path !== undefined) {
        const { validate } = await import(pathToFileURL(resolve(path)).href)

        if (typeof validate !== "function") {
            throw new Error(`${path} does not export a function named "validate"`)
        }

        return validate
    }

    try {
        return await shaclEngine()
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND") {
            throw new Error("shacl-engine is not installed: install it with \"npm install --save-dev shacl-engine\", or give another engine with --engine", { cause: error })
        }

        throw error
    }
}

async function main(): Promise<number> {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            engine: { type: "string" },
            help: { type: "boolean" },
            manifest: { type: "string", multiple: true },
        },
    })

    if (values.help) {
        console.log(usage)
        return 0
    }

    if (positionals.length === 0) {
        throw new Error(`no document given\n\n${usage}`)
    }

    const validate = await engine(values.engine)
    const documents = new Documents()
    await documents.add(positionals.map(toIri))

    // An IRI is kept as given, as it may name a graph rather than a document.
    const manifests = values.manifest?.map(value => isUrl(value) ? value : toIri(value)) ?? documents.manifests

    if (manifests.length === 0) {
        throw new Error("no manifest found in the documents given")
    }

    for (const manifest of manifests) {
        documents.walk(manifest)
    }

    const counts = new Map<string, number>()
    const reported = new Set<string>()

    for (const manifest of manifests) {
        let titled = false

        for await (const { test, outcome, problems } of run(manifest, { load: iri => documents.load(iri), validate, factory: DataFactory })) {
            const key = `${test.termType} ${test.value}`

            // Another manifest that includes this one may have run the test already.
            if (reported.has(key)) {
                continue
            }

            reported.add(key)

            if (!titled) {
                console.log(manifest)
                titled = true
            }

            const name = outcome.slice(outcome.indexOf("#") + 1)
            const title = test.label ?? test.name ?? (test.termType === "BlankNode" ? "(unnamed test)" : test.value)

            counts.set(outcome, (counts.get(outcome) ?? 0) + 1)
            console.log(`  ${name.padEnd(8)}  ${title}`)

            for (const problem of problems) {
                console.log(`            ${problem}`)
            }
        }

        if (titled) {
            console.log()
        }
    }

    const passed = counts.get(EARL.passed) ?? 0
    const others = [...counts]
        .filter(([outcome]) => outcome !== EARL.passed)
        .map(([outcome, count]) => `, ${count} ${outcome.slice(outcome.indexOf("#") + 1)}`)

    console.log(`${passed} of ${reported.size} tests passed${others.join("")}`)

    return reported.size > 0 && passed === reported.size ? 0 : 1
}

try {
    process.exitCode = await main()
} catch (error) {
    console.error(`shacl-test: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 2
}
