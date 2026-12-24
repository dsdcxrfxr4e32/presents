// The presents button beside the address bar. A click opens the window on the right and says which page was in front.
// Opening it from this click, rather than letting Chrome do it, is what gives the button leave to read that one page.
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.storage.session.set({ [`press-${tab.windowId}`]: { tabId: tab.id, at: Date.now() } });
});
chrome.windows.onRemoved.addListener((id) => chrome.storage.session.remove(`press-${id}`));
