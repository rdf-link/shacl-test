import type { DatasetCore } from "@rdfjs/types"
import { DataFactory, Parser, Store } from "n3"
import assert from "node:assert"
import { describe, it } from "node:test"

import { run, type RunOptions, type TestRun } from "@rdf-link/shacl-test"
import { EARL, SHT } from "@rdf-link/vocabulary"

const base = "https://example.org/tests/"
const prefixes = `
@prefix ex: <https://example.org/> .
@prefix mf: <http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix sht: <http://www.w3.org/ns/shacl-test#> .
`

const parse = (rdf: string, iri = base): DatasetCore => new Store(new Parser({ baseIRI: iri }).parse(prefixes + rdf))

const violation = (focusNode: string, more = "") => `[
    a sh:ValidationResult ;
    sh:focusNode ${focusNode} ;
    sh:resultSeverity sh:Violation ;
    sh:sourceConstraintComponent sh:ClassConstraintComponent ;
    ${more}
]`

const report = (...results: string[]) => `[
    a sh:ValidationReport ;
    sh:conforms ${results.length === 0} ;
    ${results.map(result => `sh:result ${result} ;`).join("\n")}
]`

const manifest = (result: string, type = "sht:Validate", action = "[ sht:dataGraph <data> ; sht:shapesGraph <shapes> ]") => `
<manifest> a mf:Manifest ; mf:entries ( <test> ) .
<test> a ${type} ; mf:action ${action} ; mf:result ${result} .
`

const loader = (documents: Record<string, string>): RunOptions["load"] => iri => {
    const rdf = documents[iri.slice(base.length)]

    if (rdf === undefined) {
        throw new Error(`not found: ${iri}`)
    }

    return parse(rdf, iri)
}

async function collect(documents: Record<string, string>, validate: RunOptions["validate"]): Promise<TestRun[]> {
    return Array.fromAsync(run(`${base}manifest`, { load: loader(documents), validate, factory: DataFactory }))
}

async function runOne(result: string, actual: string | Error): Promise<TestRun> {
    const [only, ...others] = await collect({ manifest: manifest(result), data: "", shapes: "" }, () => {
        if (actual instanceof Error) {
            throw actual
        }

        return parse(`${actual} ex:is ex:report .`)
    })

    assert.ok(only)
    assert.strictEqual(others.length, 0)
    return only
}

describe("Run", () => {
    it("passes a test whose report matches", async () => {
        const { test, outcome, problems } = await runOne(report(violation("ex:a"), violation("ex:b")), report(violation("ex:b"), violation("ex:a")))

        assert.strictEqual(test.value, `${base}test`)
        assert.strictEqual(outcome, EARL.passed)
        assert.deepStrictEqual(problems, [])
    })

    it("passes a test that conforms", async () => {
        assert.strictEqual((await runOne(report(), report())).outcome, EARL.passed)
    })

    it("ignores properties that the expected result does not state", async () => {
        const { outcome } = await runOne(report(violation("ex:a")), report(violation("ex:a", "sh:sourceShape ex:Shape ; sh:value 1")))

        assert.strictEqual(outcome, EARL.passed)
    })

    it("matches blank nodes with any blank node, but not with other nodes", async () => {
        assert.strictEqual((await runOne(report(violation("[]")), report(violation("[]")))).outcome, EARL.passed)
        assert.strictEqual((await runOne(report(violation("[]")), report(violation("ex:a")))).outcome, SHT.partial)
    })

    it("pairs each expected result with a different actual one, in any order", async () => {
        const loose = violation("ex:a")
        const strict = violation("ex:a", "sh:value 1")
        const other = violation("ex:a", "sh:value 2")

        assert.strictEqual((await runOne(report(loose, strict), report(strict, other))).outcome, EARL.passed)
        assert.strictEqual((await runOne(report(loose, strict), report(other, strict))).outcome, EARL.passed)
        assert.strictEqual((await runOne(report(strict, strict), report(strict, other))).outcome, SHT.partial)
    })

    it("reports partial compliance when only sh:conforms matches", async () => {
        const { outcome, problems } = await runOne(report(violation("ex:a")), report(violation("ex:b")))

        assert.strictEqual(outcome, SHT.partial)
        assert.strictEqual(problems[0], "results differ: expected 1, got 1")
    })

    it("fails a test when sh:conforms differs", async () => {
        const { outcome, problems } = await runOne(report(violation("ex:a")), report())

        assert.strictEqual(outcome, EARL.failed)
        assert.strictEqual(problems[0], "expected sh:conforms false, got true")
    })

    it("fails a test when there is no report", async () => {
        assert.strictEqual((await runOne(report(), "ex:nothing")).outcome, EARL.failed)
    })

    it("passes an expected failure only when validation throws", async () => {
        assert.strictEqual((await runOne("sht:Failure", new Error("ill-formed"))).outcome, EARL.passed)
        assert.strictEqual((await runOne("sht:Failure", report())).outcome, EARL.failed)
    })

    it("fails a test when validation throws unexpectedly", async () => {
        const { outcome, problems } = await runOne(report(), new Error("broken"))

        assert.strictEqual(outcome, EARL.failed)
        assert.deepStrictEqual(problems, ["validation failed: broken"])
    })

    it("cannot tell when a graph is missing, even if a failure is expected", async () => {
        const [missing] = await collect({ manifest: manifest("sht:Failure"), data: "" }, () => assert.fail())
        const [unstated] = await collect({ manifest: manifest("sht:Failure", "sht:Validate", "[ sht:dataGraph <data> ]"), data: "" }, () => assert.fail())

        assert.strictEqual(missing?.outcome, EARL.cantTell)
        assert.strictEqual(unstated?.outcome, EARL.cantTell)
    })

    it("does not run other types of tests", async () => {
        const [only] = await collect({ manifest: manifest("()", "sht:Infer") }, () => assert.fail())

        assert.strictEqual(only?.outcome, EARL.untested)
    })

    it("runs a test with no type only if it has both graphs", async () => {
        const untyped = (action: string) => ({
            manifest: `<manifest> mf:entries ( [ ${action} mf:result ${report()} ] ) .`,
            data: "",
            shapes: "",
        })
        const outcome = async (action: string) =>
            (await collect(untyped(action), () => parse(`${report()} ex:is ex:report .`))).map(({ outcome }) => outcome)

        assert.deepStrictEqual(await outcome("mf:action [ sht:dataGraph <data> ; sht:shapesGraph <shapes> ] ;"), [EARL.passed])
        assert.deepStrictEqual(await outcome("mf:action [ sht:dataGraph <data> ] ;"), [EARL.untested])
        assert.deepStrictEqual(await outcome(""), [EARL.untested])
    })

    it("walks included manifests once each, and loads each document once", async () => {
        const loaded: string[] = []
        const load = loader({
            manifest: "<manifest> mf:include <a>, <b> .",
            a: `<a> mf:include <manifest> ; mf:entries ( <a1> <a2> ) .
                <a1> a sht:Validate ; mf:action [ sht:dataGraph <a> ; sht:shapesGraph <a> ] ; mf:result ${report()} .
                <a2> a sht:Validate ; mf:action [ sht:dataGraph <a> ; sht:shapesGraph <a> ] ; mf:result ${report()} .`,
            b: `<b> mf:include <a> ; mf:entries ( <b1> ) .
                <b1> a sht:Validate ; mf:action [ sht:dataGraph <a> ; sht:shapesGraph <b> ] ; mf:result ${report()} .`,
        })
        const runs = await Array.fromAsync(run(`${base}manifest`, {
            load: iri => {
                loaded.push(iri.slice(base.length))
                return load(iri)
            },
            validate: () => parse(`${report()} ex:is ex:report .`),
            factory: DataFactory,
        }))

        assert.deepStrictEqual(runs.map(({ test }) => test.value.slice(base.length)), ["a1", "a2", "b1"])
        assert.ok(runs.every(({ outcome }) => outcome === EARL.passed))
        assert.deepStrictEqual(loaded, ["manifest", "a", "b"])
    })

    it("throws when a manifest cannot be loaded", async () => {
        await assert.rejects(collect({}, () => assert.fail()), /not found/)
    })
})
