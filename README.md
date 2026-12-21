# RDF Link SHACL test

[![npm version](https://img.shields.io/npm/v/@rdf-link/shacl-test)](https://www.npmjs.com/package/@rdf-link/shacl-test)
[![CI](https://github.com/rdf-link/shacl-test/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/rdf-link/shacl-test/actions/workflows/ci.yml?query=branch%3Amain)
[![MIT license](https://img.shields.io/npm/l/@rdf-link/shacl-test)](https://github.com/rdf-link/shacl-test/blob/main/LICENSE)

Runs SHACL tests described by [SHACL test suite manifests](https://w3c.github.io/data-shapes/data-shapes-test-suite/#test-cases-format-and-process), read with the manifest mapping of [`@rdf-link/object`](https://www.npmjs.com/package/@rdf-link/object).

It works from the command line, or as a library with any SHACL implementation and any RDF parser that use [RDF/JS](https://rdf.js.org/) datasets.


## Command line

Install it with [`shacl-engine`](https://www.npmjs.com/package/shacl-engine), the SHACL implementation it uses by default:

```sh
npm install --save-dev @rdf-link/shacl-test shacl-engine
npx shacl-test tests/manifest.ttl
```

```text
file:///home/me/project/tests/manifest.ttl
  passed    Test of sh:sparql at node shape 001
  failed    Test of unsupported VALUES
            expected a failure, got a validation report

1 of 2 tests passed, 1 failed
```

Give it any number of files or URLs, in Turtle, TriG, N-Triples or N-Quads.

| Option | Purpose |
| --- | --- |
| `--manifest <IRI or file>` | Runs only this manifest. Can be repeated. By default, every manifest in the documents given is run. |
| `--engine <file>` | Validates with the function that this module exports as `validate`, which works as the [`validate` option](#library) of the library. |
| `--help` | Shows the usage. |

It exits with 0 if all tests passed, 1 if any did not or none ran, and 2 if the tests could not be run.

### Finding graphs

The IRI of a manifest, data graph or shapes graph is looked up among the named graphs of the documents given. Triples outside a named graph are in the graph named by the IRI of their document.

If no document has the graph, its IRI is read as a document, but only if it is a file and you gave a file, or if it is a URL with the same origin as one you gave. A graph missing from your files is therefore never replaced by a published version.

For instance, to run one manifest of a repository where each graph is in a TriG file:

```sh
npx shacl-test $(git ls-files '*.trig') --manifest https://test.rdf.link/ontology/0.1.0
```


### Specialised manifest vocabularies

A manifest can use subproperties of the `mf:` and `sht:` properties, such as those of the [RDF Link validation ontology](https://ns.rdf.link/validation/), if the documents given state them with `rdfs:subPropertyOf`.


## Library

Give `run` the IRI of a manifest, a function that loads a document, and a function that validates. For instance, with [`n3`](https://www.npmjs.com/package/n3) and `shacl-engine`, for manifests on disk:

```js
import { readFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import { DataFactory, Parser, Store } from "n3"
import Validator from "shacl-engine/Validator.js"
import { validations } from "shacl-engine/sparql.js"
import { run } from "@rdf-link/shacl-test"

// shacl-engine builds its report with the factory, which must also create datasets.
const factory = { ...DataFactory, dataset: quads => new Store(quads) }

const runs = run(pathToFileURL("tests/manifest.ttl").href, {
    factory: DataFactory,
    load: async iri => new Store(new Parser({ baseIRI: iri }).parse(await readFile(new URL(iri), "utf8"))),
    validate: async (dataset, shapesGraph) =>
        (await new Validator(shapesGraph, { factory, validations }).validate({ dataset })).dataset,
})

for await (const { test, outcome, problems } of runs) {
    console.log(test.label ?? test.value, outcome, problems)
}
```

| Option | Purpose |
| --- | --- |
| `load` | Loads a manifest, data graph or shapes graph from its IRI, as a dataset with its triples in the default graph. Called once for each IRI. |
| `validate` | Validates a data graph against a shapes graph. Returns a dataset that holds the validation report, or throws to report a failure. |
| `factory` | The RDF/JS data factory used to read the datasets. |

`run` walks the manifest and those it includes (`mf:include`), and yields each test, as a [`ManifestEntry`](https://github.com/rdf-link/object#shacl-test-manifest), with its outcome.


## Outcomes

Outcomes are IRIs, as used in [EARL implementation reports](https://w3c.github.io/data-shapes/data-shapes-test-suite/#implementation-reports). They are in the `EARL` and `SHT` constants of [`@rdf-link/vocabulary`](https://www.npmjs.com/package/@rdf-link/vocabulary).

| Outcome | Meaning |
| --- | --- |
| `earl:passed` | The report matches the expected one, or validation failed as expected (`sht:Failure`). |
| `sht:partial` | Only `sh:conforms` matches the expected report. |
| `earl:failed` | `sh:conforms` differs, or validation failed, or did not fail, unexpectedly. |
| `earl:cantTell` | The test could not be run, for instance because a graph could not be loaded. |
| `earl:untested` | The test is not a validation test: it is neither an `sht:Validate`, nor a test with no type that has both a data graph and a shapes graph. SHACL 1.2 test types such as `sht:Infer` are not run yet. |

### Comparing reports

A report matches the expected one, as `compareReports` checks, if it has the same `sh:conforms` and the same number of results, and each expected result matches a different actual one.

Results are compared on the properties that the expected result states, among `sh:focusNode`, `sh:resultPath`, `sh:value`, `sh:resultSeverity`, `sh:sourceConstraintComponent` and `sh:sourceShape`. A blank node matches any blank node, so differences inside complex paths or between blank node shapes are not detected.


## Development

```sh
npm install
npm test
```

The integration test runs the copy of the W3C SHACL 1.0 test suite published with `shacl-engine`, whose manifests leave out some SPARQL tests. The tests that `shacl-engine` is known not to pass are listed in [`test/integration/w3c.test.ts`](test/integration/w3c.test.ts).

To rebuild `dist` whenever a source file changes, for instance while the package is linked into another with `npm link`:

```sh
npm start
```


## License

This work is licensed under the [MIT license](LICENSE).

`SPDX-License-Identifier: MIT`
