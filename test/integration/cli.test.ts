import assert from "node:assert"
import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, describe, it } from "node:test"
import { fileURLToPath } from "node:url"

const cli = fileURLToPath(new URL("cli.js", import.meta.resolve("@rdf-link/shacl-test")))
const prefixes = `
@prefix ex: <https://example.org/> .
@prefix mf: <http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix sht: <http://www.w3.org/ns/shacl-test#> .
`

const entry = (label: string, conforms: boolean, data = "<data.ttl>", shapes = "<shapes.ttl>") => `[
    a sht:Validate ;
    rdfs:label "${label}" ;
    mf:action [ sht:dataGraph ${data} ; sht:shapesGraph ${shapes} ] ;
    mf:result [ sh:conforms ${conforms} ]
]`

const files: Record<string, string> = {
    "data.ttl": `${prefixes} ex:a ex:name "A" .`,
    "shapes.ttl": `${prefixes} ex:Shape a sh:NodeShape ; sh:targetNode ex:a ; sh:property [ sh:path ex:name ; sh:minCount 1 ] .`,
    "passing.ttl": `${prefixes} <> mf:entries ( ${entry("Conforms", true)} ) .`,
    "failing.ttl": `${prefixes} <> mf:entries ( ${entry("Conforms", true)} ${entry("Does not", false)} ) .`,
    "root.ttl": `${prefixes} <> mf:include ( <passing.ttl> ) .`,
    "empty.ttl": `${prefixes} <> mf:entries () .`,
    "broken.ttl": "<> <",
    "missing.ttl": `${prefixes} <> mf:entries ( ${entry("Missing", true, "<https://example.org/not-given>")} ) .`,
    "graphs.trig": `${prefixes}
        ex:entries rdfs:subPropertyOf ex:list . ex:list rdfs:subPropertyOf mf:entries .
        ex:includes rdfs:subPropertyOf mf:include .
        ex:check rdfs:subPropertyOf mf:action .
        ex:expect rdfs:subPropertyOf mf:result .
        ex:data { ex:a ex:name "A" . }
        ex:shapes { ex:Shape a sh:NodeShape ; sh:targetNode ex:a ; sh:property [ sh:path ex:name ; sh:minCount 1 ] . }
        ex:one { ex:one ex:entries ( [ rdfs:label "One" ; ex:check [ sht:dataGraph ex:data ; sht:shapesGraph ex:shapes ] ; ex:expect [ sh:conforms true ] ] ) . }
        ex:all { ex:all ex:includes ( ex:one ) . }
        ex:two { ex:two ex:entries ( [ rdfs:label "Two" ; ex:check [ sht:dataGraph ex:data ; sht:shapesGraph ex:shapes ] ; ex:expect [ sh:conforms false ] ] ) . }
    `,
    "engine.mjs": `export const validate = () => { throw new Error("custom engine") }`,
    "not-engine.mjs": "export default 1",
}

let directory: string

before(async () => {
    directory = await mkdtemp(join(tmpdir(), "shacl-test-"))
    await Promise.all(Object.entries(files).map(([name, content]) => writeFile(join(directory, name), content)))
})

after(() => rm(directory, { recursive: true }))

function shaclTest(...args: string[]): Promise<{ code: unknown, stdout: string, stderr: string }> {
    return new Promise(done => {
        execFile(process.execPath, [cli, ...args], { cwd: directory }, (error, stdout, stderr) => {
            done({ code: error?.code ?? 0, stdout, stderr })
        })
    })
}

describe("Command line", { concurrency: 4 }, () => {
    it("exits with 0 when all tests pass", async () => {
        const { code, stdout } = await shaclTest("passing.ttl")

        assert.match(stdout, /^file:.*passing\.ttl\n  passed    Conforms\n\n1 of 1 tests passed\n$/)
        assert.strictEqual(code, 0)
    })

    it("exits with 1 when a test does not pass, and says why", async () => {
        const { code, stdout } = await shaclTest("failing.ttl")

        assert.match(stdout, /  failed    Does not\n            expected sh:conforms false, got true\n/)
        assert.match(stdout, /1 of 2 tests passed, 1 failed\n$/)
        assert.strictEqual(code, 1)
    })

    it("exits with 1 when there are no tests", async () => {
        assert.strictEqual((await shaclTest("empty.ttl")).code, 1)
    })

    it("reports a test once when several manifests include it", async () => {
        const { code, stdout } = await shaclTest("root.ttl", "passing.ttl")

        assert.match(stdout, /1 of 1 tests passed/)
        assert.strictEqual(code, 0)
    })

    it("runs the manifests of named graphs that use subproperties", async () => {
        const { code, stdout } = await shaclTest("graphs.trig")

        assert.match(stdout, /passed    One/)
        assert.match(stdout, /failed    Two/)
        assert.strictEqual(code, 1)
    })

    it("runs only the manifests asked for", async () => {
        const { code, stdout } = await shaclTest("graphs.trig", "--manifest", "https://example.org/one")

        assert.match(stdout, /1 of 1 tests passed/)
        assert.strictEqual(code, 0)
    })

    it("runs manifests included with a subproperty", async () => {
        const { code, stdout } = await shaclTest("graphs.trig", "--manifest", "https://example.org/all")

        assert.match(stdout, /passed    One\n\n1 of 1 tests passed/)
        assert.strictEqual(code, 0)
    })

    it("does not fetch a graph missing from local files", async () => {
        const { code, stdout } = await shaclTest("missing.ttl")

        assert.match(stdout, /cantTell  Missing\n.*no graph <https:\/\/example\.org\/not-given>/)
        assert.strictEqual(code, 1)
    })

    it("reads URLs, and documents of the same origin", async () => {
        const server = createServer((request, response) => {
            const content = files[request.url!.slice(1)]

            response.writeHead(content === undefined ? 404 : 200).end(content)
        })
        await new Promise<void>(listening => server.listen(0, "127.0.0.1", listening))

        try {
            const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
            const { code, stdout } = await shaclTest(`${url}root.ttl`)

            assert.match(stdout, /1 of 1 tests passed/)
            assert.strictEqual(code, 0)

            const absent = await shaclTest(`${url}absent.ttl`)

            assert.match(absent.stderr, /404/)
            assert.strictEqual(absent.code, 2)
        } finally {
            server.close()
        }
    })

    it("validates with another engine", async () => {
        const { code, stdout } = await shaclTest("passing.ttl", "--engine", "engine.mjs")

        assert.match(stdout, /validation failed: custom engine/)
        assert.strictEqual(code, 1)
    })

    it("exits with 2 when the tests cannot be run", async () => {
        const cases: [string[], RegExp][] = [
            [[], /no document given/],
            [["data.ttl"], /no manifest found/],
            [["absent.ttl"], /ENOENT/],
            [["broken.ttl"], /cannot parse <file:.*broken\.ttl>/],
            [["passing.ttl", "--unknown"], /--unknown/],
            [["passing.ttl", "--engine", "not-engine.mjs"], /does not export a function named "validate"/],
        ]

        for (const [args, message] of cases) {
            const { code, stderr } = await shaclTest(...args)

            assert.match(stderr, message)
            assert.strictEqual(code, 2)
        }
    })

    it("shows its usage", async () => {
        const { code, stdout } = await shaclTest("--help")

        assert.match(stdout, /^Usage: shacl-test/)
        assert.strictEqual(code, 0)
    })
})
