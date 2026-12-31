// web-ifc loads its WebAssembly file with fetch() when there is a global fetch, and fetch()
// cannot read a file path. Node 26 has no option that leaves the global out (it rejects
// --no-experimental-fetch), so the parser imports this file before it imports web-ifc.
// Only the importer process loads the parser, and it calls the fetch of undici by name.
delete globalThis.fetch
