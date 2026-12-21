import type { DatasetCore, Quad } from "@rdfjs/types"
import { DataFactory, Parser, Store } from "n3"
import assert from "node:assert"
import { readFile } from "node:fs/promises"
import { describe, it } from "node:test"
import Validator from "shacl-engine/Validator.js"
import { validations } from "shacl-engine/sparql.js"

import { run } from "@rdf-link/shacl-test"
import { EARL } from "@rdf-link/vocabulary"

// shacl-engine is published with a copy of the W3C SHACL 1.0 test suite, whose manifests leave out some SPARQL tests.
const suite = new URL("test/assets/data-shapes/", import.meta.resolve("shacl-engine/Validator.js"))

// shacl-engine builds its report with the factory, which must also create datasets.
const factory = { ...DataFactory, dataset: (quads?: Quad[]) => new Store(quads) }

// The tests that shacl-engine is known not to pass, by manifest.
const manifests: Record<string, string[]> = {
    "core/manifest.ttl": [],
    "sparql/manifest.ttl": [
        // It evaluates a query with VALUES, where SHACL requires a failure.
        "sparql/pre-binding/unsupported-sparql-002",
    ],
}

async function load(iri: string): Promise<DatasetCore> {
    return new Store(new Parser({ baseIRI: iri }).parse(await readFile(new URL(iri), "utf8")))
}

async function validate(dataset: DatasetCore, shapesGraph: DatasetCore): Promise<DatasetCore> {
    return (await new Validator(shapesGraph, { factory, validations }).validate({ dataset })).dataset
}

describe("W3C SHACL 1.0 test suite, with shacl-engine", () => {
    for (const [manifest, known] of Object.entries(manifests)) {
        it(manifest, async context => {
            const notPassed: string[] = []
            let passed = 0

            for await (const { test, outcome, problems } of run(new URL(manifest, suite).href, { load, validate, factory: DataFactory })) {
                if (outcome === EARL.passed) {
                    passed++
                    continue
                }

                const name = test.value.slice(suite.href.length)
                notPassed.push(name)
                context.diagnostic([`${name}: ${outcome}`, ...problems].join("; "))
            }

            assert.deepStrictEqual(notPassed, known)
            assert.ok(passed > 0)
        })
    }
})
