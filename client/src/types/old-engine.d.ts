/** True only in the loader for old browsers (scripts/client-build.mjs `oldLoader`); false, and gone from the output, in every other script. */
interface ImportMeta { readonly oldEngine: boolean }
