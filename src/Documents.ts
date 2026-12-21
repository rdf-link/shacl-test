import { readFile } from "node:fs/promises"
import type { DatasetCore, NamedNode, Term } from "@rdfjs/types"
import { Manifest } from "@rdf-link/object/manifest"
import { MF, RDFS } from "@rdf-link/vocabulary"
import { DataFactory, Parser, Store } from "n3"

const { namedNode, quad } = DataFactory
const accept = "application/trig, text/turtle, application/n-quads;q=0.9, application/n-triples;q=0.9"
const testNamespaces = ["http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#", "http://www.w3.org/ns/shacl-test#"]

/**
 * RDF documents, from files or URLs, read as one store of named graphs.
 *
 * Triples outside a named graph, as in Turtle, are in the graph named by the IRI of their document.
 */
export class Documents {
    private readonly store = new Store()
    private readonly read = new Map<string, Promise<void>>()
    private readonly origins = new Set<string>()
    private readonly walked = new Set<string>()

    /**
     * Reads the documents given by the user, and allows documents next to them to be read when a test needs them.
     */
    async add(iris: Iterable<string>): Promise<void> {
        for (const iri of iris) {
            this.origins.add(origin(iri))
            await this.readOnce(iri)
        }
    }

    /**
     * The IRIs of the graphs that describe themselves as a manifest, with `mf:entries` or `mf:include`.
     */
    get manifests(): string[] {
        return this.store.getGraphs(null, null, null)
            .filter(graph => this.store.getQuads(graph as NamedNode, null, null, graph)
                .some(({ predicate }) => {
                    const properties = this.withSuperProperties(predicate)

                    return properties.has(MF.entries) || properties.has(MF.include)
                }))
            .map(graph => graph.value)
    }

    /**
     * Marks a graph as a manifest to run, so that its properties are read as the test manifest properties they specialise.
     */
    walk(iri: string): void {
        this.walked.add(iri)
    }

    /**
     * The triples of a graph.
     *
     * If no document read so far has the graph, its IRI is read as a document. This is only done for files if the user gave a file, and for URLs with the same origin as one the user gave: otherwise, a graph missing from local files could silently be replaced by a published version.
     */
    async load(iri: string): Promise<DatasetCore> {
        const graph = namedNode(iri)

        if (this.store.countQuads(null, null, null, graph) === 0 && this.origins.has(origin(iri))) {
            await this.readOnce(iri)
        }

        const quads = this.store.getQuads(null, null, null, graph)

        if (quads.length === 0) {
            throw new Error(`no graph <${iri}>`)
        }

        const dataset = new Store(quads.map(({ subject, predicate, object }) => quad(subject, predicate, object)))

        if (this.walked.has(iri)) {
            for (const { subject, predicate, object } of quads) {
                for (const property of this.withSuperProperties(predicate)) {
                    if (testNamespaces.some(namespace => property.startsWith(namespace))) {
                        dataset.addQuad(quad(subject, namedNode(property), object))
                    }
                }
            }

            for (const included of new Manifest(iri, dataset, DataFactory).includes) {
                this.walk(included.value)
            }
        }

        return dataset
    }

    /**
     * A property and all its superproperties (`rdfs:subPropertyOf`), as stated in any of the documents.
     */
    private withSuperProperties(property: Term, found = new Set<string>()): Set<string> {
        if (!found.has(property.value)) {
            found.add(property.value)

            for (const parent of this.store.getObjects(property as NamedNode, namedNode(RDFS.subPropertyOf), null)) {
                this.withSuperProperties(parent, found)
            }
        }

        return found
    }

    private readOnce(iri: string): Promise<void> {
        let reading = this.read.get(iri)

        if (reading === undefined) {
            reading = this.readDocument(iri)
            this.read.set(iri, reading)
        }

        return reading
    }

    private async readDocument(iri: string): Promise<void> {
        const text = await fetchText(iri)

        try {
            // Without a format, the parser reads Turtle, TriG, N-Triples and N-Quads.
            for (const { subject, predicate, object, graph } of new Parser({ baseIRI: iri }).parse(text)) {
                this.store.addQuad(quad(subject, predicate, object, graph.termType === "DefaultGraph" ? namedNode(iri) : graph))
            }
        } catch (error) {
            throw new Error(`cannot parse <${iri}>: ${(error as Error).message}`, { cause: error })
        }
    }
}

async function fetchText(iri: string): Promise<string> {
    if (iri.startsWith("file:")) {
        return readFile(new URL(iri), "utf8")
    }

    const response = await fetch(iri, { headers: { accept } })

    if (!response.ok) {
        throw new Error(`cannot read <${iri}>: ${response.status} ${response.statusText}`)
    }

    return response.text()
}

function origin(iri: string): string {
    if (!URL.canParse(iri)) {
        return ""
    }

    const { protocol, host } = new URL(iri)

    return protocol === "file:" ? protocol : `${protocol}//${host}`
}
