// The platform probe's stub worker (S32 Task 3): records every webRequest answer Chrome hands it and answers every external message with its sender. Test only, never shipped.
const seen = [];
globalThis.probeSeen = seen;

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    seen.push({
      url: details.url,
      status: details.statusCode,
      initiator: details.initiator ?? null,
      type: details.type,
      pacing: (details.responseHeaders ?? [])
        .filter((header) => header.name.toLowerCase().startsWith('x-rate-limit'))
        .map((header) => `${header.name.toLowerCase()}: ${header.value ?? ''}`),
    });
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders'],
);

// A second listener filtered as S32 R11's tap will be: does the event filter keep only the API path?
const filtered = [];
globalThis.probeFiltered = filtered;

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    filtered.push(details.url);
  },
  { urls: ['https://www.pathofexile.com/api/trade/*'] },
  ['responseHeaders'],
);

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  sendResponse({ origin: sender.origin ?? null, url: sender.url ?? null, message });
});
