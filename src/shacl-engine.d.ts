// shacl-engine has no type declarations: these cover what the command line and the tests use.

declare module "shacl-engine/Validator.js" {
    import type { DatasetCore } from "@rdfjs/types"

    export default class Validator {
        constructor(shapesGraph: DatasetCore, options: { factory: object, validations?: Map<unknown, unknown> })
        validate(data: { dataset: DatasetCore }): Promise<{ dataset: DatasetCore }>
    }
}

declare module "shacl-engine/sparql.js" {
    export const validations: Map<unknown, unknown>
}
