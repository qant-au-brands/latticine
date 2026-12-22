// Run before every test file. It does something only for the tests that have a page: the
// charting library asks the page about its pixel ratio as it is loaded, which the test page
// cannot answer by itself.
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false}) as MediaQueryList;
}
