// Run before every test file. It does something only for the tests that have a page: the
// charting library asks the page about its pixel ratio as it is loaded, which the test page
// cannot answer by itself.
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false}) as MediaQueryList;
}

// The test page has no way to open a dialog: opened and closed here by its attribute, which is
// what the page reads to tell whether a dialog is shown.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

// The test page lays nothing out, so it has no way to scroll to an element. A drop-down asks
// for the option in focus to be in view, which here is nothing to do.
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}
