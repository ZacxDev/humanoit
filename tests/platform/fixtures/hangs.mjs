// Deliberately never finishes: run only by test-timeout.test.mjs (the name
// keeps it out of the 'tests/**/*.test.mjs' glob). A pending promise and a
// live timer, as a stuck await leaves: --test-timeout fails the test, and only
// --test-force-exit then ends the process.
import {test} from 'node:test'

test('never finishes',()=>new Promise(()=>setInterval(()=>{},1000)))
