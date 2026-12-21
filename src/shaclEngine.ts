import type { Quad } from "@rdfjs/types"
import { DataFactory, Store } from "n3"
import type { RunOptions } from "./run.js"

/**
 * Loads `shacl-engine`, an optional peer dependency, with its SPARQL plugin.
 */
export async function shaclEngine(): Promise<RunOptions["validate"]> {
    const { default: Validator } = await import("shacl-engine/Validator.js")
    const { validations } = await import("shacl-engine/sparql.js")

    // shacl-engine builds its report with the factory, which must also create datasets.
    const factory = { ...DataFactory, dataset: (quads?: Quad[]) => new Store(quads) }

    return async (dataset, shapesGraph) =>
        (await new Validator(shapesGraph, { factory, validations }).validate({ dataset })).dataset
}
